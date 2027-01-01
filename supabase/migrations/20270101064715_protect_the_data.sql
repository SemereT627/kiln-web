-- Phase 1 of docs/roadmap.md. Works with the web version deployed before it,
-- so apply this first, then deploy.
BEGIN;

-- 1. Old overload from before price overrides. Two versions of one function
-- make a two-argument call ambiguous.
DROP FUNCTION public.approve_order(uuid, uuid);

-- 2. Two sales of the same product now take turns. Without the lock both read
-- the same stock and both pass, leaving stock below zero.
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
    RAISE EXCEPTION 'Sale quantity (%) exceeds current stock (%)', NEW.quantity, COALESCE(available, 0);
  END IF;
  RETURN NEW;
END;
$$;

-- 3. Products are archived, never deleted. The foreign keys back that up:
-- a product with history can no longer take its sales and stock with it.
ALTER TABLE ceramics ADD COLUMN archived_at TIMESTAMPTZ;

ALTER TABLE sales
  DROP CONSTRAINT sales_ceramic_id_fkey,
  ADD CONSTRAINT sales_ceramic_id_fkey FOREIGN KEY (ceramic_id) REFERENCES ceramics(id) ON DELETE RESTRICT;
ALTER TABLE stock_entries
  DROP CONSTRAINT stock_entries_ceramic_id_fkey,
  ADD CONSTRAINT stock_entries_ceramic_id_fkey FOREIGN KEY (ceramic_id) REFERENCES ceramics(id) ON DELETE RESTRICT;

-- security_invoker = false is deliberate (see 0014): sellers may see totals
-- but not the rows behind them.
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
  c.archived_at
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
  ) sales_total ON c.id = sales_total.ceramic_id;

CREATE OR REPLACE FUNCTION public.get_ceramics_summary(
  p_search text DEFAULT NULL,
  p_brand_id uuid DEFAULT NULL,
  p_finish_name text DEFAULT NULL,
  p_size text DEFAULT NULL,
  p_status text DEFAULT NULL
)
RETURNS TABLE(type_id uuid, brand_name text, size text, finish_name text, measurement_unit text, price_per_unit numeric, initial_stock numeric, sold_stock numeric, current_stock numeric, product_count bigint)
LANGUAGE sql
STABLE
SET search_path TO 'public'
AS $$
  SELECT
    v.type_id,
    v.brand_name,
    v.size,
    v.finish_name,
    v.measurement_unit,
    v.price_per_unit,
    COALESCE(SUM(v.initial_stock), 0) AS initial_stock,
    COALESCE(SUM(v.sold_stock), 0)    AS sold_stock,
    COALESCE(SUM(v.current_stock), 0) AS current_stock,
    COUNT(*)                          AS product_count
  FROM vw_ceramics_inventory v
  WHERE
    (p_search IS NULL OR p_search = '' OR v.name ILIKE '%' || p_search || '%' OR v.product_code ILIKE '%' || p_search || '%')
    AND (p_brand_id IS NULL OR v.brand_id = p_brand_id)
    AND (p_finish_name IS NULL OR v.finish_name = p_finish_name)
    AND (p_size IS NULL OR v.size = p_size)
    AND (p_status IS NOT DISTINCT FROM 'all' OR (v.archived_at IS NOT NULL) = (p_status IS NOT DISTINCT FROM 'archived'))
    AND (
      p_status IS NULL
      OR p_status IN ('archived', 'all')
      OR (p_status = 'in'  AND v.current_stock > 5)
      OR (p_status = 'low' AND v.current_stock > 0 AND v.current_stock <= 5)
      OR (p_status = 'out' AND v.current_stock <= 0)
    )
  GROUP BY v.type_id, v.brand_name, v.size, v.finish_name, v.measurement_unit, v.price_per_unit;
$$;

-- 4. People who leave are deactivated, never deleted, so their name stays on
-- what they sold. A deactivated user has no role, which every admin/seller
-- policy and API check already treats as "no access".
ALTER TABLE user_profiles ADD COLUMN deactivated_at TIMESTAMPTZ;

CREATE OR REPLACE FUNCTION public.get_my_role()
RETURNS text
LANGUAGE sql
STABLE SECURITY DEFINER
SET search_path TO 'public'
AS $$
  SELECT role FROM public.user_profiles WHERE id = auth.uid() AND deactivated_at IS NULL;
$$;

-- 5. Orders are written all-or-nothing.
-- Error codes the API turns into messages:
--   KL001 product unknown or without a price
--   KL002 order is not pending any more
--   KL003 this client_id belongs to someone else's order
--   KL004 order has no such item

-- Prices come from the catalog. Sending the same client_id again returns the
-- order saved the first time (created = false).
CREATE FUNCTION public.create_order(
  p_seller_id UUID,
  p_payment_method TEXT,
  p_bank_account TEXT,
  p_notes TEXT,
  p_client_id UUID,
  p_items JSONB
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
    WHERE COALESCE(v.price_per_unit, 0) <= 0
  ) THEN
    RAISE EXCEPTION 'Order has a product that is unknown or has no price' USING ERRCODE = 'KL001';
  END IF;

  INSERT INTO order_items (order_id, ceramic_id, quantity, price_at_sale)
  SELECT v_order_id, v.id, (i->>'quantity')::NUMERIC, v.price_per_unit
  FROM jsonb_array_elements(p_items) i
    JOIN vw_ceramics_inventory v ON v.id = (i->>'ceramicId')::UUID;

  RETURN QUERY SELECT v_order_id, TRUE;
END;
$$;

-- p_changes holds only the fields being changed: paymentMethod, bankAccount, notes.
CREATE FUNCTION public.update_order(p_order_id UUID, p_changes JSONB, p_items JSONB)
RETURNS VOID
LANGUAGE plpgsql
SET search_path TO 'public'
AS $$
DECLARE
  v_order orders%ROWTYPE;
  v_method TEXT;
  v_item JSONB;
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

  FOR v_item IN SELECT * FROM jsonb_array_elements(COALESCE(p_items, '[]'::JSONB)) LOOP
    UPDATE order_items
    SET quantity = (v_item->>'quantity')::NUMERIC
    WHERE id = (v_item->>'id')::UUID AND order_id = p_order_id;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Order item % is not in this order', v_item->>'id' USING ERRCODE = 'KL004';
    END IF;
  END LOOP;
END;
$$;

-- Same as before, except: items are locked in one fixed order, so two
-- approvals sharing products can't deadlock, and "not pending" has a code.
CREATE OR REPLACE FUNCTION public.approve_order(p_order_id uuid, p_admin_id uuid, p_overrides jsonb DEFAULT NULL)
RETURNS TABLE(sale_id uuid)
LANGUAGE plpgsql
SET search_path TO 'public'
AS $$
DECLARE
  item        RECORD;
  new_sale_id UUID;
  v_seller    UUID;
  v_override  JSONB;
  v_price     NUMERIC;
  v_quantity  NUMERIC;
BEGIN
  SELECT seller_id INTO v_seller
  FROM orders
  WHERE id = p_order_id AND status = 'pending'
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Order % is not pending', p_order_id USING ERRCODE = 'KL002';
  END IF;

  FOR item IN SELECT * FROM order_items WHERE order_id = p_order_id ORDER BY ceramic_id, id LOOP
    v_price    := item.price_at_sale;
    v_quantity := item.quantity;
    v_override := NULL;

    IF p_overrides IS NOT NULL THEN
      SELECT o INTO v_override
      FROM jsonb_array_elements(p_overrides) o
      WHERE (o->>'orderItemId')::UUID = item.id;

      IF v_override IS NOT NULL THEN
        IF v_override ? 'priceAtSale' THEN
          v_price := (v_override->>'priceAtSale')::NUMERIC;
        END IF;
        IF v_override ? 'quantity' THEN
          v_quantity := (v_override->>'quantity')::NUMERIC;
        END IF;
      END IF;
    END IF;

    IF v_price <= 0 THEN
      RAISE EXCEPTION 'Price at sale must be greater than 0 (order item %)', item.id;
    END IF;
    IF v_quantity <= 0 THEN
      RAISE EXCEPTION 'Quantity must be greater than 0 (order item %)', item.id;
    END IF;

    IF v_price <> item.price_at_sale OR v_quantity <> item.quantity THEN
      UPDATE order_items SET price_at_sale = v_price, quantity = v_quantity WHERE id = item.id;
    END IF;

    INSERT INTO sales (ceramic_id, quantity, price_at_sale, sold_by, sold_at)
    VALUES (item.ceramic_id, v_quantity, v_price, v_seller, now())
    RETURNING id INTO new_sale_id;

    UPDATE order_items SET sale_id = new_sale_id WHERE id = item.id;

    sale_id := new_sale_id;
    RETURN NEXT;
  END LOOP;

  UPDATE orders
  SET status = 'approved', reviewed_by = p_admin_id, reviewed_at = now()
  WHERE id = p_order_id;
END;
$$;

-- 6. Only the server calls these; signed-in users never do directly.
REVOKE EXECUTE ON FUNCTION
  public.create_order(uuid, text, text, text, uuid, jsonb),
  public.update_order(uuid, jsonb, jsonb),
  public.approve_order(uuid, uuid, jsonb),
  public.record_return(uuid, uuid, jsonb, text),
  public.approve_return_request(uuid, uuid, jsonb)
FROM PUBLIC, anon, authenticated;

NOTIFY pgrst, 'reload schema';

COMMIT;
