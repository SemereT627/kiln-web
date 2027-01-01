-- ============================================================
-- Kiln — database baseline: an exact copy of the live schema on 2026-12-31.
-- Do not edit. Later changes are the dated files in migrations/.
-- Fresh project: run this file, then every file in migrations/ in name order.
-- ============================================================
-- 1. Brands
CREATE TABLE brands (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL UNIQUE,
  created_at TIMESTAMPTZ DEFAULT now()
);
-- 2. Finishes
CREATE TABLE finishes (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL UNIQUE,
  created_at TIMESTAMPTZ DEFAULT now()
);
-- 3. Ceramic Types  (brand + size + finish + unit + price)
CREATE TABLE ceramic_types (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  brand_id UUID REFERENCES brands(id) ON DELETE CASCADE,
  size TEXT NOT NULL,
  finish_id UUID REFERENCES finishes(id) ON DELETE CASCADE,
  measurement_unit TEXT NOT NULL DEFAULT 'm²' CHECK (measurement_unit IN ('m²', 'm', 'pcs')),
  price_per_unit NUMERIC,
  created_at TIMESTAMPTZ DEFAULT now(),
  UNIQUE (brand_id, size, finish_id)
);
-- 4. Ceramics
CREATE TABLE ceramics (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  product_code TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  type_id UUID REFERENCES ceramic_types(id),
  image_url TEXT,
  created_at TIMESTAMPTZ DEFAULT now(),
  updated_at TIMESTAMPTZ DEFAULT now()
);
-- 5. Stock Entries
-- Restock: new inventory arriving (direction is always 'add', no reason).
-- Adjustment: manual correction, either direction, always with a reason.
CREATE TABLE stock_entries (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  ceramic_id UUID REFERENCES ceramics(id) ON DELETE CASCADE,
  quantity NUMERIC NOT NULL CONSTRAINT stock_entries_quantity_positive CHECK (quantity > 0),
  entry_type TEXT CHECK (
    entry_type IN ('Restock', 'Adjustment', 'Return')
  ),
  direction TEXT NOT NULL DEFAULT 'add' CHECK (direction IN ('add', 'remove')),
  reason TEXT CHECK (
    reason IN ('damaged', 'lost', 'miscount', 'other')
  ),
  supplier TEXT,
  notes TEXT,
  created_at TIMESTAMPTZ DEFAULT now(),
  CONSTRAINT stock_entries_type_shape CHECK (
    (
      entry_type = 'Restock'
      AND direction = 'add'
      AND reason IS NULL
    )
    OR (
      entry_type = 'Return'
      AND direction = 'add'
      AND reason IS NULL
    )
    OR (
      entry_type = 'Adjustment'
      AND reason IS NOT NULL
    )
  )
);
-- 6. Sales
-- sold_at is the actual moment of sale (client-supplied for offline mobile
-- sales synced later); created_at stays as the row-write/audit timestamp.
-- client_id is the mobile app's idempotency key — NULL for web-originated sales.
CREATE TABLE sales (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  ceramic_id UUID REFERENCES ceramics(id) ON DELETE CASCADE,
  quantity NUMERIC NOT NULL CONSTRAINT sales_quantity_positive CHECK (quantity > 0),
  price_at_sale NUMERIC NOT NULL,
  sold_by UUID,
  -- FK to user_profiles(id) added below, once that table exists
  sold_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  client_id UUID UNIQUE,
  created_at TIMESTAMPTZ DEFAULT now()
);
-- 7. Inventory View
-- security_invoker: runs as the querying user (respecting their RLS), not
-- the view's creator — the correct default for any view over RLS'd tables.
CREATE VIEW vw_ceramics_inventory WITH (security_invoker = true) AS
SELECT c.*,
  ct.brand_id AS brand_id,
  COALESCE(s_total.total_stock, 0) AS initial_stock,
  COALESCE(sales_total.total_sold, 0) AS sold_stock,
  (
    COALESCE(s_total.total_stock, 0) - COALESCE(sales_total.total_sold, 0)
  ) AS current_stock,
  b.name AS brand_name,
  ct.size,
  ct.measurement_unit,
  ct.price_per_unit,
  f.name AS finish_name
FROM ceramics c
  LEFT JOIN ceramic_types ct ON c.type_id = ct.id
  LEFT JOIN brands b ON ct.brand_id = b.id
  LEFT JOIN finishes f ON ct.finish_id = f.id
  LEFT JOIN (
    SELECT ceramic_id,
      SUM(
        CASE
          WHEN entry_type = 'Restock' THEN quantity
          WHEN entry_type = 'Return' THEN quantity
          WHEN entry_type = 'Adjustment'
          AND direction = 'add' THEN quantity
          WHEN entry_type = 'Adjustment'
          AND direction = 'remove' THEN - quantity
          ELSE 0
        END
      ) AS total_stock
    FROM stock_entries
    GROUP BY ceramic_id
  ) s_total ON c.id = s_total.ceramic_id
  LEFT JOIN (
    SELECT ceramic_id,
      SUM(quantity) AS total_sold
    FROM sales
    GROUP BY ceramic_id
  ) sales_total ON c.id = sales_total.ceramic_id;
-- Aggregates vw_ceramics_inventory (grouped by ceramic_type) for the
-- ceramics-list summary card, applying the same filters GET /api/ceramics
-- applies per-row — the aggregation happens in Postgres so it's correct at
-- any catalog size, not capped by a row-fetch limit in the API route.
CREATE OR REPLACE FUNCTION public.get_ceramics_summary(p_search text DEFAULT NULL::text, p_brand_id uuid DEFAULT NULL::uuid, p_finish_name text DEFAULT NULL::text, p_size text DEFAULT NULL::text, p_status text DEFAULT NULL::text)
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
    AND (
      p_status IS NULL
      OR (p_status = 'in'  AND v.current_stock > 5)
      OR (p_status = 'low' AND v.current_stock > 0 AND v.current_stock <= 5)
      OR (p_status = 'out' AND v.current_stock <= 0)
    )
  GROUP BY v.type_id, v.brand_name, v.size, v.finish_name, v.measurement_unit, v.price_per_unit;
$$;
-- Paginated day-level summary for the Sales Log page — groups sales by
-- calendar day in Addis Ababa local time (the business's only timezone),
-- so the Sales Log page never has to fetch every sale ever recorded just to
-- render its day list. Returns total_days (for pagination) and grand_*
-- totals across the WHOLE filtered range (not just the current page) as
-- repeated columns, via a cross join, so the header stat cards stay
-- accurate without a second round trip.
-- ceramic_types is LEFT JOINed (not INNER) because ceramics.type_id can be NULL.
CREATE OR REPLACE FUNCTION public.get_sales_day_summary(p_date_from timestamp with time zone DEFAULT NULL::timestamp with time zone, p_date_to timestamp with time zone DEFAULT NULL::timestamp with time zone, p_page integer DEFAULT 1, p_limit integer DEFAULT 10)
 RETURNS TABLE(sale_date date, transaction_count bigint, total_sqm numeric, total_linear numeric, gross_total numeric, total_days bigint, grand_transaction_count bigint, grand_total_sqm numeric, grand_total_linear numeric)
 LANGUAGE sql
 STABLE
 SET search_path TO 'public'
AS $$
WITH days AS (
  SELECT
    (s.sold_at AT TIME ZONE 'Africa/Addis_Ababa')::date AS sale_date,
    COUNT(*) AS transaction_count,
    COALESCE(
      SUM(s.quantity) FILTER (
        WHERE COALESCE(ct.measurement_unit, 'm²') = 'm²'
      ),
      0
    ) AS total_sqm,
    COALESCE(
      SUM(s.quantity) FILTER (WHERE ct.measurement_unit = 'm'),
      0
    ) AS total_linear,
    SUM(s.quantity * s.price_at_sale) FILTER (
      WHERE s.price_at_sale IS NOT NULL
    ) AS gross_total
  FROM sales s
    JOIN ceramics c ON c.id = s.ceramic_id
    LEFT JOIN ceramic_types ct ON ct.id = c.type_id
  WHERE (
      p_date_from IS NULL
      OR s.sold_at >= p_date_from
    )
    AND (
      p_date_to IS NULL
      OR s.sold_at <= p_date_to
    )
  GROUP BY 1
),
totals AS (
  SELECT
    COUNT(*) AS total_days,
    COALESCE(SUM(transaction_count), 0) AS grand_transaction_count,
    COALESCE(SUM(total_sqm), 0) AS grand_total_sqm,
    COALESCE(SUM(total_linear), 0) AS grand_total_linear
  FROM days
)
SELECT d.sale_date,
  d.transaction_count,
  d.total_sqm,
  d.total_linear,
  d.gross_total,
  t.total_days,
  t.grand_transaction_count,
  t.grand_total_sqm,
  t.grand_total_linear
FROM days d
  CROSS JOIN totals t
ORDER BY d.sale_date DESC
LIMIT p_limit OFFSET GREATEST(p_page - 1, 0) * p_limit;
$$;
-- Block oversell: a Sale can never exceed current_stock.
CREATE OR REPLACE FUNCTION public.check_sale_stock()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $$
DECLARE
  available NUMERIC;
BEGIN
  SELECT current_stock INTO available FROM vw_ceramics_inventory WHERE id = NEW.ceramic_id;
  IF NEW.quantity > COALESCE(available, 0) THEN
    RAISE EXCEPTION 'Sale quantity (%) exceeds current stock (%)', NEW.quantity, COALESCE(available, 0);
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER trg_check_sale_stock BEFORE
INSERT ON sales FOR EACH ROW EXECUTE PROCEDURE check_sale_stock();
-- 8. User Profiles
-- Roles: admin (full access), seller (record sales + view catalog/stock —
-- for the mobile sales-rep app), viewer (read-only).
CREATE TABLE user_profiles (
  id UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  full_name TEXT,
  role TEXT NOT NULL DEFAULT 'viewer' CHECK (role IN ('admin', 'seller', 'viewer')),
  locale TEXT NOT NULL DEFAULT 'en-US',
  created_at TIMESTAMPTZ DEFAULT now()
);
ALTER TABLE sales
ADD CONSTRAINT sales_sold_by_fkey FOREIGN KEY (sold_by) REFERENCES user_profiles(id);
-- Auto-create profile on signup
CREATE OR REPLACE FUNCTION public.handle_new_user()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $$
BEGIN
  INSERT INTO public.user_profiles (id, full_name)
  VALUES (NEW.id, NEW.raw_user_meta_data->>'full_name');
  RETURN NEW;
END;
$$;
CREATE TRIGGER on_auth_user_created
AFTER
INSERT ON auth.users FOR EACH ROW EXECUTE PROCEDURE handle_new_user();
-- 9. Orders — seller-submitted, admin-approved workflow.
-- An order sits 'pending' (no stock/sales impact) until an admin approves
-- (creates one `sales` row per item, deducting stock) or rejects it.
CREATE TABLE orders (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  seller_id UUID NOT NULL REFERENCES user_profiles(id),
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected')),
  payment_method TEXT NOT NULL CHECK (
    payment_method IN ('cash', 'bank_transfer', 'credit')
  ),
  bank_account TEXT,
  payment_status TEXT NOT NULL DEFAULT 'paid' CHECK (payment_status IN ('paid', 'unpaid')),
  notes TEXT,
  client_id UUID UNIQUE,
  reviewed_by UUID REFERENCES user_profiles(id),
  reviewed_at TIMESTAMPTZ,
  rejection_reason TEXT,
  paid_by UUID REFERENCES user_profiles(id),
  paid_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (
    payment_method <> 'bank_transfer'
    OR bank_account IS NOT NULL
  )
);
CREATE TABLE order_items (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id UUID NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  ceramic_id UUID NOT NULL REFERENCES ceramics(id),
  quantity NUMERIC NOT NULL CHECK (quantity > 0),
  price_at_sale NUMERIC NOT NULL,
  sale_id UUID REFERENCES sales(id)
);
-- Returns — partial, per-line-item returns against an already-approved
-- order. Admin-recorded directly on web (no seller-request/approval cycle).
-- A stock_entries 'Return' row restores stock without touching the
-- original sales row, so the sale history stays accurate.
CREATE TABLE returns (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id UUID NOT NULL REFERENCES orders(id),
  created_by UUID NOT NULL REFERENCES user_profiles(id),
  notes TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE return_items (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  return_id UUID NOT NULL REFERENCES returns(id) ON DELETE CASCADE,
  order_item_id UUID NOT NULL REFERENCES order_items(id),
  quantity NUMERIC NOT NULL CHECK (quantity > 0),
  stock_entry_id UUID REFERENCES stock_entries(id)
);
CREATE INDEX idx_orders_status_created_at ON orders (status, created_at DESC);
CREATE INDEX idx_orders_seller_id ON orders (seller_id);
CREATE INDEX idx_order_items_order_id ON order_items (order_id);
CREATE INDEX idx_returns_order_id ON returns (order_id);
CREATE INDEX idx_return_items_return_id ON return_items (return_id);
CREATE INDEX idx_return_items_order_item_id ON return_items (order_item_id);
CREATE OR REPLACE FUNCTION public.touch_order_updated_at()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $$
BEGIN
  NEW.updated_at := now();
  RETURN NEW;
END;
$$;
CREATE TRIGGER trg_orders_touch_updated_at BEFORE
UPDATE ON orders FOR EACH ROW EXECUTE PROCEDURE touch_order_updated_at();
-- Atomically approve an order: insert one `sales` row per order item and
-- flip the order to 'approved'. If any item oversells, trg_check_sale_stock
-- raises and the whole approval rolls back (no partial approval).
--
-- p_overrides lets the admin settle a negotiated price and/or correct a
-- seller-submitted quantity at approval time, instead of what the seller
-- submitted — [{ "orderItemId": "...", "priceAtSale": 123.45, "quantity": 1.5 }].
-- Both fields are optional per item; omitted fields keep the seller's value.
-- Applied inside this same transaction so there's no window for a
-- concurrent reject/approve to race the update, and the existing
-- trg_check_sale_stock trigger validates the (possibly overridden) quantity
-- against current stock when the sales row is inserted.
CREATE OR REPLACE FUNCTION public.approve_order(p_order_id uuid, p_admin_id uuid, p_overrides jsonb DEFAULT NULL::jsonb)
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
    RAISE EXCEPTION 'Order % is not pending', p_order_id;
  END IF;

  FOR item IN SELECT * FROM order_items WHERE order_id = p_order_id LOOP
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
-- Block over-returning: a line item can never have more returned against it
-- (across all return events) than was originally ordered.
CREATE OR REPLACE FUNCTION public.check_return_quantity()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $$
DECLARE
  ordered   NUMERIC;
  returned  NUMERIC;
BEGIN
  SELECT quantity INTO ordered FROM order_items WHERE id = NEW.order_item_id;
  SELECT COALESCE(SUM(quantity), 0) INTO returned
  FROM return_items WHERE order_item_id = NEW.order_item_id;

  IF NEW.quantity > (ordered - returned) THEN
    RAISE EXCEPTION 'Return quantity (%) exceeds remaining returnable quantity (%)',
      NEW.quantity, (ordered - returned);
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER trg_check_return_quantity BEFORE
INSERT ON return_items FOR EACH ROW EXECUTE PROCEDURE check_return_quantity();
-- Atomically record a return: for each {order_item_id, quantity}, add a
-- 'Return' stock_entries row (stock goes back up) and a return_items row
-- (trg_check_return_quantity caps it). Only approved orders are eligible —
-- a return only makes sense once a sale actually happened.
CREATE OR REPLACE FUNCTION public.record_return(p_order_id uuid, p_admin_id uuid, p_items jsonb, p_notes text)
 RETURNS uuid
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $$
DECLARE
  v_status        TEXT;
  v_return_id     UUID;
  v_item          JSONB;
  v_order_item_id UUID;
  v_quantity      NUMERIC;
  v_ceramic_id    UUID;
  v_stock_entry_id UUID;
BEGIN
  SELECT status INTO v_status FROM orders WHERE id = p_order_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Order % not found', p_order_id;
  END IF;
  IF v_status <> 'approved' THEN
    RAISE EXCEPTION 'Only approved orders can have returns recorded';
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
-- Return Requests — seller-submitted (mobile), admin-approved workflow,
-- mirroring orders/order_items. A request sits 'pending' until an admin
-- approves (which calls record_return to create the real returns row,
-- with optional per-item quantity overrides) or rejects (reason required).
CREATE TABLE return_requests (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id UUID NOT NULL REFERENCES orders(id),
  seller_id UUID NOT NULL REFERENCES user_profiles(id),
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected')),
  notes TEXT,
  rejection_reason TEXT,
  reviewed_by UUID REFERENCES user_profiles(id),
  reviewed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE return_request_items (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  return_request_id UUID NOT NULL REFERENCES return_requests(id) ON DELETE CASCADE,
  order_item_id UUID NOT NULL REFERENCES order_items(id),
  quantity NUMERIC NOT NULL CHECK (quantity > 0)
);
CREATE INDEX idx_return_requests_order_id ON return_requests (order_id);
CREATE INDEX idx_return_requests_status_created_at ON return_requests (status, created_at DESC);
CREATE INDEX idx_return_requests_seller_id ON return_requests (seller_id);
CREATE INDEX idx_return_request_items_return_request_id ON return_request_items (return_request_id);
CREATE INDEX idx_return_request_items_order_item_id ON return_request_items (order_item_id);
CREATE TRIGGER trg_return_requests_touch_updated_at BEFORE
UPDATE ON return_requests FOR EACH ROW EXECUTE PROCEDURE touch_order_updated_at();
-- Block over-requesting: a line item can never have more requested (across
-- all still-pending requests) plus already-returned than was ordered.
CREATE OR REPLACE FUNCTION public.check_return_request_quantity()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $$
DECLARE
  ordered          NUMERIC;
  already_returned NUMERIC;
  already_pending  NUMERIC;
BEGIN
  SELECT quantity INTO ordered FROM order_items WHERE id = NEW.order_item_id;

  SELECT COALESCE(SUM(quantity), 0) INTO already_returned
  FROM return_items WHERE order_item_id = NEW.order_item_id;

  SELECT COALESCE(SUM(rri.quantity), 0) INTO already_pending
  FROM return_request_items rri
  JOIN return_requests rr ON rr.id = rri.return_request_id
  WHERE rri.order_item_id = NEW.order_item_id
    AND rr.status = 'pending'
    AND rri.id <> NEW.id;

  IF NEW.quantity > (ordered - already_returned - already_pending) THEN
    RAISE EXCEPTION 'Return request quantity (%) exceeds remaining returnable quantity (%)',
      NEW.quantity, (ordered - already_returned - already_pending);
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER trg_check_return_request_quantity BEFORE
INSERT ON return_request_items FOR EACH ROW EXECUTE PROCEDURE check_return_request_quantity();
-- Approve a return request: applies optional per-item quantity overrides,
-- then defers to record_return for the actual effect (Return stock entries +
-- return_items, capped by the existing trg_check_return_quantity trigger —
-- authoritative at this final step in case sibling requests changed the
-- remaining-returnable amount since this request was submitted).
CREATE OR REPLACE FUNCTION public.approve_return_request(p_request_id uuid, p_admin_id uuid, p_overrides jsonb DEFAULT NULL::jsonb)
 RETURNS uuid
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $$
DECLARE
  v_order_id   UUID;
  v_status     TEXT;
  v_notes      TEXT;
  item         RECORD;
  v_override   JSONB;
  v_quantity   NUMERIC;
  v_items      JSONB := '[]'::JSONB;
  v_return_id  UUID;
BEGIN
  SELECT order_id, status, notes INTO v_order_id, v_status, v_notes
  FROM return_requests WHERE id = p_request_id FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Return request % not found', p_request_id;
  END IF;
  IF v_status <> 'pending' THEN
    RAISE EXCEPTION 'Return request % is not pending', p_request_id;
  END IF;

  FOR item IN SELECT * FROM return_request_items WHERE return_request_id = p_request_id LOOP
    v_quantity := item.quantity;
    v_override := NULL;

    IF p_overrides IS NOT NULL THEN
      SELECT o INTO v_override
      FROM jsonb_array_elements(p_overrides) o
      WHERE (o->>'returnRequestItemId')::UUID = item.id;

      IF v_override IS NOT NULL AND v_override ? 'quantity' THEN
        v_quantity := (v_override->>'quantity')::NUMERIC;
      END IF;
    END IF;

    IF v_quantity <= 0 THEN
      RAISE EXCEPTION 'Quantity must be greater than 0 (return request item %)', item.id;
    END IF;

    v_items := v_items || jsonb_build_object('orderItemId', item.order_item_id, 'quantity', v_quantity);
  END LOOP;

  v_return_id := record_return(v_order_id, p_admin_id, v_items, v_notes);

  UPDATE return_requests
  SET status = 'approved', reviewed_by = p_admin_id, reviewed_at = now()
  WHERE id = p_request_id;

  RETURN v_return_id;
END;
$$;
-- Helper to read current user's role without RLS recursion
CREATE OR REPLACE FUNCTION public.get_my_role()
 RETURNS text
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $$
  SELECT role FROM public.user_profiles WHERE id = auth.uid();
$$;
-- Audit log: who changed what, with before/after values. No write policies:
-- all writes go through the service-role client in route handlers.
CREATE TABLE audit_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  actor_id UUID REFERENCES user_profiles(id),
  actor_name TEXT,
  action TEXT NOT NULL,
  target_table TEXT NOT NULL,
  target_id TEXT,
  before JSONB,
  after JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX idx_audit_logs_created_at ON audit_logs (created_at DESC);
-- ============================================================
-- RLS
-- ============================================================
ALTER TABLE finishes ENABLE ROW LEVEL SECURITY;
ALTER TABLE brands ENABLE ROW LEVEL SECURITY;
ALTER TABLE ceramic_types ENABLE ROW LEVEL SECURITY;
ALTER TABLE ceramics ENABLE ROW LEVEL SECURITY;
ALTER TABLE stock_entries ENABLE ROW LEVEL SECURITY;
ALTER TABLE sales ENABLE ROW LEVEL SECURITY;
ALTER TABLE user_profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE orders ENABLE ROW LEVEL SECURITY;
ALTER TABLE order_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE returns ENABLE ROW LEVEL SECURITY;
ALTER TABLE return_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE return_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE return_request_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE audit_logs ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Admins can read audit logs" ON audit_logs FOR SELECT USING (get_my_role() = 'admin');
-- Finishes
CREATE POLICY "Authenticated Read Finishes" ON finishes FOR
SELECT TO authenticated USING (true);
CREATE POLICY "Admin All Finishes" ON finishes FOR ALL USING (get_my_role() = 'admin');
-- Brands
CREATE POLICY "Authenticated Read Brands" ON brands FOR
SELECT TO authenticated USING (true);
CREATE POLICY "Admin All Brands" ON brands FOR ALL USING (get_my_role() = 'admin');
-- Ceramic Types
CREATE POLICY "Authenticated Read Types" ON ceramic_types FOR
SELECT TO authenticated USING (true);
CREATE POLICY "Admin All Types" ON ceramic_types FOR ALL USING (get_my_role() = 'admin');
-- Ceramics
CREATE POLICY "Authenticated Read Ceramics" ON ceramics FOR
SELECT TO authenticated USING (true);
CREATE POLICY "Admin All Ceramics" ON ceramics FOR ALL USING (get_my_role() = 'admin');
-- Stock Entries
CREATE POLICY "Authenticated Read Stock" ON stock_entries FOR
SELECT TO authenticated USING (true);
CREATE POLICY "Admin All StockEntries" ON stock_entries FOR ALL USING (get_my_role() = 'admin');
-- Sales
CREATE POLICY "Authenticated Read Sales" ON sales FOR
SELECT TO authenticated USING (true);
CREATE POLICY "Admin All Sales" ON sales FOR ALL USING (get_my_role() = 'admin');
-- User profiles
CREATE POLICY "Users can read own profile" ON user_profiles FOR
SELECT USING (auth.uid() = id);
CREATE POLICY "Admins can read all profiles" ON user_profiles FOR
SELECT USING (get_my_role() = 'admin');
CREATE POLICY "Admins can update roles" ON user_profiles FOR
UPDATE USING (get_my_role() = 'admin');
CREATE POLICY "Users can update own profile" ON user_profiles FOR
UPDATE USING (auth.uid() = id) WITH CHECK (role = get_my_role());
-- Orders — writes go through the service-role client in route handlers
-- (seller create, admin approve/reject), same convention as Sales.
CREATE POLICY "Sellers can read own orders" ON orders FOR
SELECT USING (seller_id = auth.uid());
CREATE POLICY "Admin all orders" ON orders FOR ALL USING (get_my_role() = 'admin');
CREATE POLICY "Sellers can read own order items" ON order_items FOR
SELECT USING (
    EXISTS (
      SELECT 1
      FROM orders
      WHERE orders.id = order_items.order_id
        AND orders.seller_id = auth.uid()
    )
  );
CREATE POLICY "Admin all order items" ON order_items FOR ALL USING (get_my_role() = 'admin');
-- Returns — same convention as sales/stock_entries: public read, admin all.
CREATE POLICY "Authenticated Read Returns" ON returns FOR
SELECT TO authenticated USING (true);
CREATE POLICY "Admin All Returns" ON returns FOR ALL USING (get_my_role() = 'admin');
CREATE POLICY "Authenticated Read Return Items" ON return_items FOR
SELECT TO authenticated USING (true);
CREATE POLICY "Admin All Return Items" ON return_items FOR ALL USING (get_my_role() = 'admin');
-- Return Requests — same convention as Orders: writes go through the
-- service-role client in route handlers (seller create, admin approve/reject).
CREATE POLICY "Sellers can read own return requests" ON return_requests FOR
SELECT USING (seller_id = auth.uid());
CREATE POLICY "Admin all return requests" ON return_requests FOR ALL USING (get_my_role() = 'admin');
CREATE POLICY "Sellers can read own return request items" ON return_request_items FOR
SELECT USING (
    EXISTS (
      SELECT 1
      FROM return_requests
      WHERE return_requests.id = return_request_items.return_request_id
        AND return_requests.seller_id = auth.uid()
    )
  );
CREATE POLICY "Admin all return request items" ON return_request_items FOR ALL USING (get_my_role() = 'admin');
-- Realtime — lets the admin dashboard subscribe to postgres_changes on orders.
ALTER PUBLICATION supabase_realtime
ADD TABLE orders;
ALTER PUBLICATION supabase_realtime
ADD TABLE return_requests;
-- Access requests — "Request access" submissions, approved by an admin
-- (see migrations/0010-access-requests.sql).
CREATE TABLE access_requests (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  full_name TEXT NOT NULL,
  email TEXT NOT NULL,
  message TEXT,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected')),
  role TEXT CHECK (role IN ('seller', 'viewer')),
  reviewed_by UUID REFERENCES user_profiles(id) ON DELETE SET NULL,
  reviewed_at TIMESTAMPTZ,
  user_id UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- One open request per address — repeat submissions are absorbed by the API.
CREATE UNIQUE INDEX access_requests_one_pending_per_email
  ON access_requests (lower(email))
  WHERE status = 'pending';

CREATE INDEX access_requests_status_created_idx
  ON access_requests (status, created_at DESC);

-- Writes go through route handlers with the service-role client (public
-- submit, admin approve/reject), same convention as orders.
ALTER TABLE access_requests ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Admin all access requests" ON access_requests FOR ALL USING (get_my_role() = 'admin');

-- ============================================================
-- Seed data
-- ============================================================
INSERT INTO finishes (name)
VALUES ('Normal'),
  ('Polished'),
  ('Decorative') ON CONFLICT DO NOTHING;

-- Two-step sign-in (migration 0012): every write by a signed-in user needs an
-- aal2 session (authenticator code verified). RESTRICTIVE, so ANDed with the
-- admin write policies above. Service-role API writes bypass RLS.
CREATE POLICY "Writes need two-step sign-in (insert)" ON finishes AS RESTRICTIVE FOR INSERT
TO authenticated WITH CHECK ((auth.jwt() ->> 'aal') = 'aal2');
CREATE POLICY "Writes need two-step sign-in (update)" ON finishes AS RESTRICTIVE FOR UPDATE
TO authenticated USING ((auth.jwt() ->> 'aal') = 'aal2');
CREATE POLICY "Writes need two-step sign-in (delete)" ON finishes AS RESTRICTIVE FOR DELETE
TO authenticated USING ((auth.jwt() ->> 'aal') = 'aal2');

CREATE POLICY "Writes need two-step sign-in (insert)" ON brands AS RESTRICTIVE FOR INSERT
TO authenticated WITH CHECK ((auth.jwt() ->> 'aal') = 'aal2');
CREATE POLICY "Writes need two-step sign-in (update)" ON brands AS RESTRICTIVE FOR UPDATE
TO authenticated USING ((auth.jwt() ->> 'aal') = 'aal2');
CREATE POLICY "Writes need two-step sign-in (delete)" ON brands AS RESTRICTIVE FOR DELETE
TO authenticated USING ((auth.jwt() ->> 'aal') = 'aal2');

CREATE POLICY "Writes need two-step sign-in (insert)" ON ceramic_types AS RESTRICTIVE FOR INSERT
TO authenticated WITH CHECK ((auth.jwt() ->> 'aal') = 'aal2');
CREATE POLICY "Writes need two-step sign-in (update)" ON ceramic_types AS RESTRICTIVE FOR UPDATE
TO authenticated USING ((auth.jwt() ->> 'aal') = 'aal2');
CREATE POLICY "Writes need two-step sign-in (delete)" ON ceramic_types AS RESTRICTIVE FOR DELETE
TO authenticated USING ((auth.jwt() ->> 'aal') = 'aal2');

CREATE POLICY "Writes need two-step sign-in (insert)" ON ceramics AS RESTRICTIVE FOR INSERT
TO authenticated WITH CHECK ((auth.jwt() ->> 'aal') = 'aal2');
CREATE POLICY "Writes need two-step sign-in (update)" ON ceramics AS RESTRICTIVE FOR UPDATE
TO authenticated USING ((auth.jwt() ->> 'aal') = 'aal2');
CREATE POLICY "Writes need two-step sign-in (delete)" ON ceramics AS RESTRICTIVE FOR DELETE
TO authenticated USING ((auth.jwt() ->> 'aal') = 'aal2');

CREATE POLICY "Writes need two-step sign-in (insert)" ON stock_entries AS RESTRICTIVE FOR INSERT
TO authenticated WITH CHECK ((auth.jwt() ->> 'aal') = 'aal2');
CREATE POLICY "Writes need two-step sign-in (update)" ON stock_entries AS RESTRICTIVE FOR UPDATE
TO authenticated USING ((auth.jwt() ->> 'aal') = 'aal2');
CREATE POLICY "Writes need two-step sign-in (delete)" ON stock_entries AS RESTRICTIVE FOR DELETE
TO authenticated USING ((auth.jwt() ->> 'aal') = 'aal2');

CREATE POLICY "Writes need two-step sign-in (insert)" ON sales AS RESTRICTIVE FOR INSERT
TO authenticated WITH CHECK ((auth.jwt() ->> 'aal') = 'aal2');
CREATE POLICY "Writes need two-step sign-in (update)" ON sales AS RESTRICTIVE FOR UPDATE
TO authenticated USING ((auth.jwt() ->> 'aal') = 'aal2');
CREATE POLICY "Writes need two-step sign-in (delete)" ON sales AS RESTRICTIVE FOR DELETE
TO authenticated USING ((auth.jwt() ->> 'aal') = 'aal2');

CREATE POLICY "Writes need two-step sign-in (insert)" ON user_profiles AS RESTRICTIVE FOR INSERT
TO authenticated WITH CHECK ((auth.jwt() ->> 'aal') = 'aal2');
CREATE POLICY "Writes need two-step sign-in (update)" ON user_profiles AS RESTRICTIVE FOR UPDATE
TO authenticated USING ((auth.jwt() ->> 'aal') = 'aal2');
CREATE POLICY "Writes need two-step sign-in (delete)" ON user_profiles AS RESTRICTIVE FOR DELETE
TO authenticated USING ((auth.jwt() ->> 'aal') = 'aal2');

CREATE POLICY "Writes need two-step sign-in (insert)" ON orders AS RESTRICTIVE FOR INSERT
TO authenticated WITH CHECK ((auth.jwt() ->> 'aal') = 'aal2');
CREATE POLICY "Writes need two-step sign-in (update)" ON orders AS RESTRICTIVE FOR UPDATE
TO authenticated USING ((auth.jwt() ->> 'aal') = 'aal2');
CREATE POLICY "Writes need two-step sign-in (delete)" ON orders AS RESTRICTIVE FOR DELETE
TO authenticated USING ((auth.jwt() ->> 'aal') = 'aal2');

CREATE POLICY "Writes need two-step sign-in (insert)" ON order_items AS RESTRICTIVE FOR INSERT
TO authenticated WITH CHECK ((auth.jwt() ->> 'aal') = 'aal2');
CREATE POLICY "Writes need two-step sign-in (update)" ON order_items AS RESTRICTIVE FOR UPDATE
TO authenticated USING ((auth.jwt() ->> 'aal') = 'aal2');
CREATE POLICY "Writes need two-step sign-in (delete)" ON order_items AS RESTRICTIVE FOR DELETE
TO authenticated USING ((auth.jwt() ->> 'aal') = 'aal2');

CREATE POLICY "Writes need two-step sign-in (insert)" ON returns AS RESTRICTIVE FOR INSERT
TO authenticated WITH CHECK ((auth.jwt() ->> 'aal') = 'aal2');
CREATE POLICY "Writes need two-step sign-in (update)" ON returns AS RESTRICTIVE FOR UPDATE
TO authenticated USING ((auth.jwt() ->> 'aal') = 'aal2');
CREATE POLICY "Writes need two-step sign-in (delete)" ON returns AS RESTRICTIVE FOR DELETE
TO authenticated USING ((auth.jwt() ->> 'aal') = 'aal2');

CREATE POLICY "Writes need two-step sign-in (insert)" ON return_items AS RESTRICTIVE FOR INSERT
TO authenticated WITH CHECK ((auth.jwt() ->> 'aal') = 'aal2');
CREATE POLICY "Writes need two-step sign-in (update)" ON return_items AS RESTRICTIVE FOR UPDATE
TO authenticated USING ((auth.jwt() ->> 'aal') = 'aal2');
CREATE POLICY "Writes need two-step sign-in (delete)" ON return_items AS RESTRICTIVE FOR DELETE
TO authenticated USING ((auth.jwt() ->> 'aal') = 'aal2');

CREATE POLICY "Writes need two-step sign-in (insert)" ON return_requests AS RESTRICTIVE FOR INSERT
TO authenticated WITH CHECK ((auth.jwt() ->> 'aal') = 'aal2');
CREATE POLICY "Writes need two-step sign-in (update)" ON return_requests AS RESTRICTIVE FOR UPDATE
TO authenticated USING ((auth.jwt() ->> 'aal') = 'aal2');
CREATE POLICY "Writes need two-step sign-in (delete)" ON return_requests AS RESTRICTIVE FOR DELETE
TO authenticated USING ((auth.jwt() ->> 'aal') = 'aal2');

CREATE POLICY "Writes need two-step sign-in (insert)" ON return_request_items AS RESTRICTIVE FOR INSERT
TO authenticated WITH CHECK ((auth.jwt() ->> 'aal') = 'aal2');
CREATE POLICY "Writes need two-step sign-in (update)" ON return_request_items AS RESTRICTIVE FOR UPDATE
TO authenticated USING ((auth.jwt() ->> 'aal') = 'aal2');
CREATE POLICY "Writes need two-step sign-in (delete)" ON return_request_items AS RESTRICTIVE FOR DELETE
TO authenticated USING ((auth.jwt() ->> 'aal') = 'aal2');

-- ===== 0013-security-hardening.sql =====

ALTER TABLE sales ADD CONSTRAINT sales_price_at_sale_positive CHECK (price_at_sale > 0);
ALTER TABLE order_items ADD CONSTRAINT order_items_price_at_sale_positive CHECK (price_at_sale > 0);

CREATE POLICY "Reads need two-step sign-in" ON access_requests AS RESTRICTIVE FOR SELECT
TO authenticated USING ((auth.jwt() ->> 'aal') = 'aal2');
CREATE POLICY "Reads need two-step sign-in" ON audit_logs AS RESTRICTIVE FOR SELECT
TO authenticated USING ((auth.jwt() ->> 'aal') = 'aal2');
CREATE POLICY "Other profiles need two-step sign-in" ON user_profiles AS RESTRICTIVE FOR SELECT
TO authenticated USING (id = auth.uid() OR (auth.jwt() ->> 'aal') = 'aal2');

ALTER POLICY "Users can update own profile" ON user_profiles
  WITH CHECK (id = auth.uid() AND role = get_my_role());

ALTER FUNCTION get_sales_day_summary(timestamptz, timestamptz, integer, integer)
  SET search_path = public;


-- ===== 0014-seller-read-scope.sql =====

ALTER VIEW vw_ceramics_inventory SET (security_invoker = false);
REVOKE ALL ON vw_ceramics_inventory FROM anon, authenticated;
GRANT SELECT ON vw_ceramics_inventory TO authenticated;

DROP POLICY "Authenticated Read Sales" ON sales;
CREATE POLICY "Read sales: viewers, or own sales" ON sales FOR SELECT TO authenticated
USING (
  (SELECT get_my_role()) = 'viewer'
  OR sold_by = (SELECT auth.uid())
  OR EXISTS (
    SELECT 1 FROM order_items oi JOIN orders o ON o.id = oi.order_id
    WHERE oi.sale_id = sales.id AND o.seller_id = (SELECT auth.uid())
  )
);

DROP POLICY "Authenticated Read Stock" ON stock_entries;
CREATE POLICY "Read stock entries: viewers" ON stock_entries FOR SELECT TO authenticated
USING ((SELECT get_my_role()) = 'viewer');

DROP POLICY "Authenticated Read Returns" ON returns;
CREATE POLICY "Read returns: viewers, or own orders" ON returns FOR SELECT TO authenticated
USING (
  (SELECT get_my_role()) = 'viewer'
  OR EXISTS (SELECT 1 FROM orders o WHERE o.id = returns.order_id AND o.seller_id = (SELECT auth.uid()))
);

DROP POLICY "Authenticated Read Return Items" ON return_items;
CREATE POLICY "Read return items: viewers, or own orders" ON return_items FOR SELECT TO authenticated
USING (
  (SELECT get_my_role()) = 'viewer'
  OR EXISTS (
    SELECT 1 FROM returns r JOIN orders o ON o.id = r.order_id
    WHERE r.id = return_items.return_id AND o.seller_id = (SELECT auth.uid())
  )
);

-- ===== Objects found in the live database but in no earlier file =====

-- Left over from before price overrides existed; dropped by the first migration.
CREATE OR REPLACE FUNCTION public.approve_order(p_order_id uuid, p_admin_id uuid)
 RETURNS TABLE(sale_id uuid)
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
DECLARE
  item       RECORD;
  new_sale_id UUID;
  v_seller   UUID;
BEGIN
  SELECT seller_id INTO v_seller
  FROM orders
  WHERE id = p_order_id AND status = 'pending'
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Order % is not pending', p_order_id;
  END IF;

  FOR item IN SELECT * FROM order_items WHERE order_id = p_order_id LOOP
    INSERT INTO sales (ceramic_id, quantity, price_at_sale, sold_by, sold_at)
    VALUES (item.ceramic_id, item.quantity, item.price_at_sale, v_seller, now())
    RETURNING id INTO new_sale_id;

    UPDATE order_items SET sale_id = new_sale_id WHERE id = item.id;

    sale_id := new_sale_id;
    RETURN NEXT;
  END LOOP;

  UPDATE orders
  SET status = 'approved', reviewed_by = p_admin_id, reviewed_at = now()
  WHERE id = p_order_id;
END;
$function$;

REVOKE EXECUTE ON FUNCTION public.handle_new_user() FROM PUBLIC, anon, authenticated;

-- Product photos: anyone can view, only admins can change.
INSERT INTO storage.buckets (id, name, public) VALUES ('ceramic-images', 'ceramic-images', true);
CREATE POLICY "Public Access" ON storage.objects FOR SELECT USING (bucket_id = 'ceramic-images');
CREATE POLICY "Admins can upload images" ON storage.objects FOR INSERT WITH CHECK (
  bucket_id = 'ceramic-images'
  AND (SELECT role FROM user_profiles WHERE id = auth.uid()) = 'admin'
);
CREATE POLICY "Admins can update or delete images" ON storage.objects FOR ALL USING (
  bucket_id = 'ceramic-images'
  AND (SELECT role FROM user_profiles WHERE id = auth.uid()) = 'admin'
);
