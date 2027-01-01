-- Phase 2 of docs/roadmap.md. Works with the web version deployed before it,
-- so apply this first, then deploy.
--
-- An order now carries two separate facts:
--   goods: goods_left_at is null while waiting, set once they left (that
--          creates the sales). A rejected order is cancelled.
--   check: status 'pending' = not checked yet, 'approved' = checked.
BEGIN;

-- 1. New columns.
ALTER TABLE orders ADD COLUMN goods_left_at TIMESTAMPTZ;
ALTER TABLE order_items ADD COLUMN catalog_price NUMERIC; -- null: before this change, or no catalog price
ALTER TABLE ceramics
  ADD COLUMN recount_since TIMESTAMPTZ,
  ADD COLUMN pieces_per_box INTEGER CHECK (pieces_per_box > 0);

-- Until now approval and leaving were the same moment.
ALTER TABLE orders DISABLE TRIGGER trg_orders_touch_updated_at;
UPDATE orders o
SET goods_left_at = COALESCE(
  (SELECT MIN(s.sold_at) FROM order_items i JOIN sales s ON s.id = i.sale_id WHERE i.order_id = o.id),
  o.reviewed_at,
  o.created_at
)
WHERE o.status = 'approved';
ALTER TABLE orders ENABLE TRIGGER trg_orders_touch_updated_at;

ALTER TABLE orders ADD CONSTRAINT orders_rejected_is_waiting
  CHECK (status <> 'rejected' OR goods_left_at IS NULL);

CREATE INDEX idx_orders_goods_left_at ON orders (goods_left_at);

-- Shop settings. low_price_percent: how far below the catalog price an agreed
-- price may go before it is flagged.
CREATE TABLE settings (
  id TEXT PRIMARY KEY,
  value JSONB NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
INSERT INTO settings (id, value) VALUES ('low_price_percent', '5');
ALTER TABLE settings ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Authenticated Read Settings" ON settings FOR SELECT TO authenticated USING (true);

-- 2. Manager role: checks orders, but is not an admin. Writes go through the
-- API; these policies only let the live updates and reads through.
ALTER TABLE user_profiles
  DROP CONSTRAINT user_profiles_role_check,
  ADD CONSTRAINT user_profiles_role_check CHECK (role IN ('admin', 'manager', 'seller', 'viewer'));

CREATE POLICY "Managers can read orders" ON orders FOR SELECT USING (get_my_role() = 'manager');
CREATE POLICY "Managers can read order items" ON order_items FOR SELECT USING (get_my_role() = 'manager');
CREATE POLICY "Managers can read return requests" ON return_requests FOR SELECT USING (get_my_role() = 'manager');
CREATE POLICY "Managers can read return request items" ON return_request_items FOR SELECT USING (get_my_role() = 'manager');
CREATE POLICY "Managers can read profiles" ON user_profiles FOR SELECT USING (get_my_role() = 'manager');

-- 3. Stock view: available = in stock minus orders still waiting to leave.
CREATE OR REPLACE VIEW vw_ceramics_inventory WITH (security_invoker = false) AS
SELECT c.id,
  c.product_code,
  c.name,
  c.type_id,
  c.image_url,
  c.created_at,
  c.updated_at,
  ct.brand_id,
  COALESCE(s_total.total_stock, 0) AS initial_stock,
  COALESCE(sales_total.total_sold, 0) AS sold_stock,
  COALESCE(s_total.total_stock, 0) - COALESCE(sales_total.total_sold, 0) AS current_stock,
  b.name AS brand_name,
  ct.size,
  ct.measurement_unit,
  ct.price_per_unit,
  f.name AS finish_name,
  c.archived_at,
  COALESCE(waiting.total_waiting, 0) AS waiting_stock,
  COALESCE(s_total.total_stock, 0) - COALESCE(sales_total.total_sold, 0) - COALESCE(waiting.total_waiting, 0) AS available_stock,
  c.recount_since,
  c.pieces_per_box
FROM ceramics c
  LEFT JOIN ceramic_types ct ON c.type_id = ct.id
  LEFT JOIN brands b ON ct.brand_id = b.id
  LEFT JOIN finishes f ON ct.finish_id = f.id
  LEFT JOIN (
    SELECT ceramic_id,
      SUM(
        CASE
          WHEN entry_type IN ('Restock', 'Return') THEN quantity
          WHEN entry_type = 'Adjustment' AND direction = 'add' THEN quantity
          WHEN entry_type = 'Adjustment' AND direction = 'remove' THEN -quantity
          ELSE 0
        END
      ) AS total_stock
    FROM stock_entries
    GROUP BY ceramic_id
  ) s_total ON c.id = s_total.ceramic_id
  LEFT JOIN (
    SELECT ceramic_id, SUM(quantity) AS total_sold
    FROM sales
    GROUP BY ceramic_id
  ) sales_total ON c.id = sales_total.ceramic_id
  LEFT JOIN (
    SELECT i.ceramic_id, SUM(i.quantity) AS total_waiting
    FROM order_items i
      JOIN orders o ON o.id = i.order_id
    WHERE o.goods_left_at IS NULL AND o.status <> 'rejected'
    GROUP BY i.ceramic_id
  ) waiting ON c.id = waiting.ceramic_id;

-- 4. Goods that left are a fact, so their sale is always recorded. If Kiln
-- shows too little, the product is flagged for a recount. Direct sales are
-- still refused. mark_goods_left sets kiln.goods_left for its own inserts.
CREATE OR REPLACE FUNCTION public.check_sale_stock()
RETURNS trigger
LANGUAGE plpgsql
SET search_path TO 'public'
AS $$
DECLARE
  available NUMERIC;
BEGIN
  PERFORM 1 FROM ceramics WHERE id = NEW.ceramic_id FOR NO KEY UPDATE;
  -- A separate statement, so it sees sales committed while waiting above.
  SELECT current_stock INTO available FROM vw_ceramics_inventory WHERE id = NEW.ceramic_id;
  IF NEW.quantity > COALESCE(available, 0) THEN
    IF current_setting('kiln.goods_left', true) = 'yes' THEN
      UPDATE ceramics SET recount_since = COALESCE(recount_since, now()) WHERE id = NEW.ceramic_id;
    ELSE
      RAISE EXCEPTION 'Sale quantity (%) exceeds current stock (%)', NEW.quantity, COALESCE(available, 0);
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

-- A stock correction is the recount.
CREATE FUNCTION public.clear_recount()
RETURNS trigger
LANGUAGE plpgsql
SET search_path TO 'public'
AS $$
BEGIN
  UPDATE ceramics SET recount_since = NULL WHERE id = NEW.ceramic_id AND recount_since IS NOT NULL;
  RETURN NEW;
END;
$$;
CREATE TRIGGER trg_clear_recount AFTER INSERT ON stock_entries
FOR EACH ROW WHEN (NEW.entry_type = 'Adjustment') EXECUTE PROCEDURE clear_recount();

-- 5. Order functions. Error codes, added to KL001-KL004 in the Phase 1 migration:
--   KL005 goods already left
--   KL006 quantity is below what already came back
--   KL007 checking your own order

-- Records that the goods left: one sale per item, dated p_left_at.
CREATE FUNCTION public.mark_goods_left(p_order_id UUID, p_left_at TIMESTAMPTZ DEFAULT NULL)
RETURNS VOID
LANGUAGE plpgsql
SET search_path TO 'public'
AS $$
DECLARE
  v_order orders%ROWTYPE;
  -- A phone clock can run ahead; a sale cannot be in the future.
  v_left_at TIMESTAMPTZ := LEAST(COALESCE(p_left_at, now()), now());
  v_item RECORD;
  v_sale UUID;
BEGIN
  SELECT * INTO v_order FROM orders WHERE id = p_order_id FOR UPDATE;
  IF NOT FOUND OR v_order.status = 'rejected' THEN
    RAISE EXCEPTION 'Order % is not open', p_order_id USING ERRCODE = 'KL002';
  END IF;
  IF v_order.goods_left_at IS NOT NULL THEN
    RAISE EXCEPTION 'Goods of order % already left', p_order_id USING ERRCODE = 'KL005';
  END IF;

  PERFORM set_config('kiln.goods_left', 'yes', true);
  -- One fixed order, so two orders sharing products can't deadlock.
  FOR v_item IN SELECT * FROM order_items WHERE order_id = p_order_id ORDER BY ceramic_id, id LOOP
    INSERT INTO sales (ceramic_id, quantity, price_at_sale, sold_by, sold_at)
    VALUES (v_item.ceramic_id, v_item.quantity, v_item.price_at_sale, v_order.seller_id, v_left_at)
    RETURNING id INTO v_sale;
    UPDATE order_items SET sale_id = v_sale WHERE id = v_item.id;
  END LOOP;
  PERFORM set_config('kiln.goods_left', '', true);

  UPDATE orders SET goods_left_at = v_left_at WHERE id = p_order_id;
END;
$$;

-- Changes quantity or price of items: [{id, quantity?, priceAtSale?}]. When
-- the goods left, their sales change too.
CREATE FUNCTION public.correct_order(p_order_id UUID, p_items JSONB)
RETURNS VOID
LANGUAGE plpgsql
SET search_path TO 'public'
AS $$
DECLARE
  v_order orders%ROWTYPE;
  v_row RECORD;
  v_returned NUMERIC;
  v_stock NUMERIC;
BEGIN
  SELECT * INTO v_order FROM orders WHERE id = p_order_id FOR UPDATE;
  IF NOT FOUND OR v_order.status = 'rejected' THEN
    RAISE EXCEPTION 'Order % is not open', p_order_id USING ERRCODE = 'KL002';
  END IF;
  IF EXISTS (
    SELECT 1 FROM jsonb_array_elements(p_items) c
    WHERE NOT EXISTS (SELECT 1 FROM order_items i WHERE i.id = (c->>'id')::UUID AND i.order_id = p_order_id)
  ) THEN
    RAISE EXCEPTION 'Order % has no such item', p_order_id USING ERRCODE = 'KL004';
  END IF;

  FOR v_row IN
    SELECT i.id, i.ceramic_id, i.sale_id,
      COALESCE((c->>'quantity')::NUMERIC, i.quantity) AS quantity,
      COALESCE((c->>'priceAtSale')::NUMERIC, i.price_at_sale) AS price
    FROM jsonb_array_elements(p_items) c
      JOIN order_items i ON i.id = (c->>'id')::UUID
    ORDER BY i.ceramic_id, i.id
  LOOP
    IF v_row.price <= 0 OR v_row.quantity <= 0 THEN
      RAISE EXCEPTION 'Price and quantity must be greater than 0 (order item %)', v_row.id;
    END IF;
    SELECT COALESCE(SUM(quantity), 0) INTO v_returned FROM return_items WHERE order_item_id = v_row.id;
    IF v_row.quantity < v_returned THEN
      RAISE EXCEPTION 'Quantity is below what already came back (%)', v_returned USING ERRCODE = 'KL006';
    END IF;

    UPDATE order_items SET quantity = v_row.quantity, price_at_sale = v_row.price WHERE id = v_row.id;

    IF v_row.sale_id IS NOT NULL THEN
      PERFORM 1 FROM ceramics WHERE id = v_row.ceramic_id FOR NO KEY UPDATE;
      UPDATE sales SET quantity = v_row.quantity, price_at_sale = v_row.price WHERE id = v_row.sale_id;
      SELECT current_stock INTO v_stock FROM vw_ceramics_inventory WHERE id = v_row.ceramic_id;
      IF v_stock < 0 THEN
        UPDATE ceramics SET recount_since = COALESCE(recount_since, now()) WHERE id = v_row.ceramic_id;
      END IF;
    END IF;
  END LOOP;
END;
$$;

-- Same as before, except items go through correct_order, so the sales of goods
-- that left always follow.
CREATE OR REPLACE FUNCTION public.update_order(p_order_id UUID, p_changes JSONB, p_items JSONB)
RETURNS VOID
LANGUAGE plpgsql
SET search_path TO 'public'
AS $$
DECLARE
  v_order orders%ROWTYPE;
  v_method TEXT;
BEGIN
  SELECT * INTO v_order FROM orders WHERE id = p_order_id FOR UPDATE;
  IF NOT FOUND OR v_order.status <> 'pending' THEN
    RAISE EXCEPTION 'Order % is not pending', p_order_id USING ERRCODE = 'KL002';
  END IF;

  v_method := COALESCE(p_changes->>'paymentMethod', v_order.payment_method);

  UPDATE orders
  SET payment_method = v_method,
    bank_account = CASE WHEN p_changes ? 'bankAccount' THEN p_changes->>'bankAccount' ELSE bank_account END,
    notes = CASE WHEN p_changes ? 'notes' THEN p_changes->>'notes' ELSE notes END,
    -- Switching to or from credit has to move the debt with it.
    payment_status = CASE
      WHEN v_method = v_order.payment_method THEN payment_status
      WHEN v_method = 'credit' THEN 'unpaid'
      ELSE 'paid'
    END
  WHERE id = p_order_id;

  IF jsonb_array_length(COALESCE(p_items, '[]'::JSONB)) > 0 THEN
    PERFORM correct_order(p_order_id, p_items);
  END IF;
END;
$$;

-- What the order search looks in: seller, notes, product names and codes.
-- The API filters on it like a column.
CREATE FUNCTION public.search_text(o orders)
RETURNS TEXT
LANGUAGE sql
STABLE
SET search_path TO 'public'
AS $$
  SELECT concat_ws(' ', p.full_name, o.notes, o.bank_account,
    (SELECT string_agg(c.name || ' ' || c.product_code, ' ')
     FROM order_items i JOIN ceramics c ON c.id = i.ceramic_id WHERE i.order_id = o.id))
  FROM user_profiles p WHERE p.id = o.seller_id;
$$;

-- Marks an order as checked. p_goods_left: the goods left as well, now. It
-- defaults to true because that is what approving meant before this change.
-- p_allow_own: an admin confirmed checking their own order.
DROP FUNCTION public.approve_order(uuid, uuid, jsonb);
CREATE FUNCTION public.approve_order(
  p_order_id UUID,
  p_admin_id UUID,
  p_overrides JSONB DEFAULT NULL,
  p_goods_left BOOLEAN DEFAULT TRUE,
  p_allow_own BOOLEAN DEFAULT FALSE
)
RETURNS TABLE(sale_id UUID)
LANGUAGE plpgsql
SET search_path TO 'public'
AS $$
DECLARE
  v_order orders%ROWTYPE;
BEGIN
  SELECT * INTO v_order FROM orders WHERE id = p_order_id FOR UPDATE;
  IF NOT FOUND OR v_order.status <> 'pending' THEN
    RAISE EXCEPTION 'Order % is not pending', p_order_id USING ERRCODE = 'KL002';
  END IF;
  IF v_order.seller_id = p_admin_id AND NOT (
    p_allow_own AND EXISTS (SELECT 1 FROM user_profiles WHERE id = p_admin_id AND role = 'admin')
  ) THEN
    RAISE EXCEPTION 'Order % is their own', p_order_id USING ERRCODE = 'KL007';
  END IF;

  IF p_overrides IS NOT NULL THEN
    PERFORM correct_order(
      p_order_id,
      (SELECT jsonb_agg(o || jsonb_build_object('id', o->>'orderItemId')) FROM jsonb_array_elements(p_overrides) o)
    );
  END IF;
  IF p_goods_left AND v_order.goods_left_at IS NULL THEN
    PERFORM mark_goods_left(p_order_id);
  END IF;

  UPDATE orders
  SET status = 'approved', reviewed_by = p_admin_id, reviewed_at = now()
  WHERE id = p_order_id;

  RETURN QUERY SELECT i.sale_id FROM order_items i WHERE i.order_id = p_order_id AND i.sale_id IS NOT NULL;
END;
$$;

-- Same as before, plus: items may carry agreedPrice, and p_goods_left_at
-- records goods that already left. Phones that send neither get the catalog
-- price and a waiting order.
DROP FUNCTION public.create_order(uuid, text, text, text, uuid, jsonb);
CREATE FUNCTION public.create_order(
  p_seller_id UUID,
  p_payment_method TEXT,
  p_bank_account TEXT,
  p_notes TEXT,
  p_client_id UUID,
  p_items JSONB,
  p_goods_left_at TIMESTAMPTZ DEFAULT NULL
)
RETURNS TABLE(order_id UUID, created BOOLEAN)
LANGUAGE plpgsql
SET search_path TO 'public'
AS $$
DECLARE
  v_order_id UUID;
  v_owner    UUID;
BEGIN
  IF p_items IS NULL OR jsonb_array_length(p_items) = 0 THEN
    RAISE EXCEPTION 'An order must have at least one item';
  END IF;

  INSERT INTO orders (seller_id, payment_method, bank_account, payment_status, notes, client_id)
  VALUES (
    p_seller_id,
    p_payment_method,
    CASE WHEN p_payment_method = 'bank_transfer' THEN p_bank_account END,
    CASE WHEN p_payment_method = 'credit' THEN 'unpaid' ELSE 'paid' END,
    p_notes,
    p_client_id
  )
  ON CONFLICT (client_id) DO NOTHING
  RETURNING id INTO v_order_id;

  IF v_order_id IS NULL THEN
    SELECT id, seller_id INTO v_order_id, v_owner FROM orders WHERE client_id = p_client_id;
    IF v_owner IS DISTINCT FROM p_seller_id THEN
      RAISE EXCEPTION 'client_id already used' USING ERRCODE = 'KL003';
    END IF;
    RETURN QUERY SELECT v_order_id, FALSE;
    RETURN;
  END IF;

  IF EXISTS (
    SELECT 1
    FROM jsonb_array_elements(p_items) i
      LEFT JOIN vw_ceramics_inventory v ON v.id = (i->>'ceramicId')::UUID
    WHERE v.id IS NULL OR COALESCE((i->>'agreedPrice')::NUMERIC, v.price_per_unit, 0) <= 0
  ) THEN
    RAISE EXCEPTION 'Order has a product that is unknown or has no price' USING ERRCODE = 'KL001';
  END IF;

  INSERT INTO order_items (order_id, ceramic_id, quantity, price_at_sale, catalog_price)
  SELECT v_order_id, v.id, (i->>'quantity')::NUMERIC,
    COALESCE((i->>'agreedPrice')::NUMERIC, v.price_per_unit), v.price_per_unit
  FROM jsonb_array_elements(p_items) i
    JOIN vw_ceramics_inventory v ON v.id = (i->>'ceramicId')::UUID;

  IF p_goods_left_at IS NOT NULL THEN
    PERFORM mark_goods_left(v_order_id, p_goods_left_at);
  END IF;

  RETURN QUERY SELECT v_order_id, TRUE;
END;
$$;

-- Goods can come back as soon as they left, checked or not. Only the status
-- test differs from before.
CREATE OR REPLACE FUNCTION public.record_return(p_order_id uuid, p_admin_id uuid, p_items jsonb, p_notes text)
RETURNS uuid
LANGUAGE plpgsql
SET search_path TO 'public'
AS $$
DECLARE
  v_left_at       TIMESTAMPTZ;
  v_return_id     UUID;
  v_item          JSONB;
  v_order_item_id UUID;
  v_quantity      NUMERIC;
  v_ceramic_id    UUID;
  v_stock_entry_id UUID;
BEGIN
  SELECT goods_left_at INTO v_left_at FROM orders WHERE id = p_order_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Order % not found', p_order_id;
  END IF;
  IF v_left_at IS NULL THEN
    RAISE EXCEPTION 'The goods of this order have not left, so nothing can come back';
  END IF;
  IF jsonb_array_length(p_items) = 0 THEN
    RAISE EXCEPTION 'A return must include at least one item';
  END IF;

  INSERT INTO returns (order_id, created_by, notes)
  VALUES (p_order_id, p_admin_id, p_notes)
  RETURNING id INTO v_return_id;

  FOR v_item IN SELECT * FROM jsonb_array_elements(p_items) LOOP
    v_order_item_id := (v_item->>'orderItemId')::UUID;
    v_quantity       := (v_item->>'quantity')::NUMERIC;

    SELECT ceramic_id INTO v_ceramic_id
    FROM order_items
    WHERE id = v_order_item_id AND order_id = p_order_id;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Order item % does not belong to order %', v_order_item_id, p_order_id;
    END IF;

    INSERT INTO stock_entries (ceramic_id, quantity, entry_type, direction)
    VALUES (v_ceramic_id, v_quantity, 'Return', 'add')
    RETURNING id INTO v_stock_entry_id;

    INSERT INTO return_items (return_id, order_item_id, quantity, stock_entry_id)
    VALUES (v_return_id, v_order_item_id, v_quantity, v_stock_entry_id);
  END LOOP;

  RETURN v_return_id;
END;
$$;

-- 6. Only the server calls these.
REVOKE EXECUTE ON FUNCTION
  public.create_order(uuid, text, text, text, uuid, jsonb, timestamptz),
  public.approve_order(uuid, uuid, jsonb, boolean, boolean),
  public.mark_goods_left(uuid, timestamptz),
  public.correct_order(uuid, jsonb),
  public.search_text(orders)
FROM PUBLIC, anon, authenticated;

NOTIFY pgrst, 'reload schema';

COMMIT;
