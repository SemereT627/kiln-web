import assert from "node:assert/strict";
import { test } from "node:test";
import type { Client } from "pg";
import { addProduct, addUser, createOrder, one, sell, stockOf, testDatabase } from "./helpers.mts";

const { session } = testDatabase();
const code = (expected: string) => (e: { code?: string }) => e.code === expected;
const order = (db: Client, id: string) => one(db, "SELECT * FROM orders WHERE id = $1", [id]);
const item = (db: Client, id: string) => one(db, "SELECT * FROM order_items WHERE order_id = $1", [id]);
const saleOf = (db: Client, id: string) =>
  one(db, "SELECT s.* FROM sales s JOIN order_items i ON i.sale_id = s.id WHERE i.order_id = $1", [id]);
const product = (db: Client, id: string) => one(db, "SELECT * FROM vw_ceramics_inventory WHERE id = $1", [id]);
const left = (db: Client, id: string, at: string | null = null) =>
  db.query("SELECT mark_goods_left($1, $2)", [id, at]);
const check = (db: Client, id: string, by: string, { overrides = null as unknown, goodsLeft = false, own = false } = {}) =>
  db.query("SELECT * FROM approve_order($1, $2, $3, $4, $5)", [id, by, overrides && JSON.stringify(overrides), goodsLeft, own]);
const correct = (db: Client, id: string, items: unknown) =>
  db.query("SELECT correct_order($1, $2)", [id, JSON.stringify(items)]);

test("a waiting order holds stock, and the sale comes when goods leave", async () => {
  const db = await session();
  const [admin, seller] = [await addUser(db, "admin"), await addUser(db, "seller")];
  const p = await addProduct(db, 10);
  const { order_id } = await createOrder(db, seller, [{ ceramicId: p, quantity: 4 }]);
  assert.deepEqual(
    [Number((await product(db, p)).current_stock), Number((await product(db, p)).available_stock)],
    [10, 6],
  );
  // Checking is about the record, not the goods.
  await check(db, order_id, admin);
  assert.equal((await order(db, order_id)).status, "approved");
  assert.equal(await saleOf(db, order_id), undefined);
  assert.equal(Number((await product(db, p)).available_stock), 6);

  await left(db, order_id);
  assert.equal(await stockOf(db, p), 6);
  assert.equal(Number((await product(db, p)).available_stock), 6);
  await assert.rejects(left(db, order_id), code("KL005"));
  assert.equal(await stockOf(db, p), 6);
});

test("goods that already left are sold on the day they left, before any check", async () => {
  const db = await session();
  const [admin, seller] = [await addUser(db, "admin"), await addUser(db, "seller")];
  const p = await addProduct(db, 10);
  const day = "2026-12-20T09:00:00.000Z";
  const { order_id } = await createOrder(db, seller, [{ ceramicId: p, quantity: 4 }], { leftAt: day });
  assert.equal((await order(db, order_id)).status, "pending");
  assert.equal(await stockOf(db, p), 6);
  await check(db, order_id, admin);
  const sale = await saleOf(db, order_id);
  assert.equal(sale.sold_at.toISOString(), day);
  assert.equal(sale.sold_by, seller);
  assert.equal(await stockOf(db, p), 6);
});

test("a phone clock that runs ahead cannot date a sale in the future", async () => {
  const db = await session();
  const seller = await addUser(db, "seller");
  const { order_id } = await createOrder(db, seller, [{ ceramicId: await addProduct(db, 10), quantity: 1 }], {
    leftAt: "2099-01-01T00:00:00Z",
  });
  assert.ok((await saleOf(db, order_id)).sold_at <= new Date());
});

test("goods that left are recorded even when Kiln shows too little, and the product is flagged", async () => {
  const db = await session();
  const seller = await addUser(db, "seller");
  const p = await addProduct(db, 1);
  await createOrder(db, seller, [{ ceramicId: p, quantity: 3 }], { leftAt: "2026-12-20T09:00:00Z" });
  assert.equal(await stockOf(db, p), -2);
  assert.ok((await product(db, p)).recount_since);
  // A direct sale is still refused.
  await assert.rejects(sell(db, p, 1), /exceeds current stock/);
  await db.query(
    "INSERT INTO stock_entries (ceramic_id, quantity, entry_type, direction, reason) VALUES ($1, 5, 'Adjustment', 'add', 'miscount')",
    [p],
  );
  assert.equal((await product(db, p)).recount_since, null);
});

test("the agreed price is kept beside the catalog price", async () => {
  const db = await session();
  const seller = await addUser(db, "seller");
  const p = await addProduct(db, 10, 850);
  const agreed = await createOrder(db, seller, [{ ceramicId: p, quantity: 1, agreedPrice: 800 }]);
  const plain = await createOrder(db, seller, [{ ceramicId: p, quantity: 1 }]);
  const prices = async (id: string) => {
    const i = await item(db, id);
    return [Number(i.price_at_sale), Number(i.catalog_price)];
  };
  assert.deepEqual(await prices(agreed.order_id), [800, 850]);
  assert.deepEqual(await prices(plain.order_id), [850, 850]);
  await assert.rejects(createOrder(db, seller, [{ ceramicId: p, quantity: 1, agreedPrice: 0 }]), code("KL001"));
});

test("an agreed price makes a product without a catalog price sellable", async () => {
  const db = await session();
  const seller = await addUser(db, "seller");
  const p = await addProduct(db, 10, null);
  const { order_id } = await createOrder(db, seller, [{ ceramicId: p, quantity: 1, agreedPrice: 500 }]);
  assert.equal(Number((await item(db, order_id)).price_at_sale), 500);
  assert.equal((await item(db, order_id)).catalog_price, null);
});

test("correcting an order that left changes its sale and its stock", async () => {
  const db = await session();
  const seller = await addUser(db, "seller");
  const p = await addProduct(db, 10);
  const { order_id } = await createOrder(db, seller, [{ ceramicId: p, quantity: 4 }], { leftAt: "2026-12-20T09:00:00Z" });
  const { id } = await item(db, order_id);
  await correct(db, order_id, [{ id, quantity: 5, priceAtSale: 790 }]);
  const sale = await saleOf(db, order_id);
  assert.deepEqual([Number(sale.quantity), Number(sale.price_at_sale)], [5, 790]);
  assert.equal(await stockOf(db, p), 5);
  await correct(db, order_id, [{ id, quantity: 12 }]);
  assert.ok((await product(db, p)).recount_since);
  await assert.rejects(correct(db, order_id, [{ id, quantity: 0 }]));
});

test("a correction cannot go below what already came back", async () => {
  const db = await session();
  const [admin, seller] = [await addUser(db, "admin"), await addUser(db, "seller")];
  const p = await addProduct(db, 10);
  const { order_id } = await createOrder(db, seller, [{ ceramicId: p, quantity: 4 }], { leftAt: "2026-12-20T09:00:00Z" });
  const { id } = await item(db, order_id);
  // Goods can come back before anyone checked the order.
  await db.query("SELECT record_return($1, $2, $3, NULL)", [order_id, admin, JSON.stringify([{ orderItemId: id, quantity: 3 }])]);
  await assert.rejects(correct(db, order_id, [{ id, quantity: 2 }]), code("KL006"));
  assert.equal(await stockOf(db, p), 9);
});

test("an order whose goods left cannot be rejected", async () => {
  const db = await session();
  const seller = await addUser(db, "seller");
  const items = [{ ceramicId: await addProduct(db, 10), quantity: 1 }];
  const gone = await createOrder(db, seller, items, { leftAt: "2026-12-20T09:00:00Z" });
  const waiting = await createOrder(db, seller, items);
  const reject = (id: string) => db.query("UPDATE orders SET status = 'rejected' WHERE id = $1", [id]);
  await assert.rejects(reject(gone.order_id), /orders_rejected_is_waiting/);
  await reject(waiting.order_id);
  await assert.rejects(left(db, waiting.order_id), code("KL002"));
});

test("nobody checks their own order, unless an admin insists", async () => {
  const db = await session();
  const [admin, manager] = [await addUser(db, "admin"), await addUser(db, "manager")];
  const items = [{ ceramicId: await addProduct(db, 10), quantity: 1 }];
  const mine = await createOrder(db, manager, items);
  await assert.rejects(check(db, mine.order_id, manager), code("KL007"));
  await assert.rejects(check(db, mine.order_id, manager, { own: true }), code("KL007"));
  await check(db, mine.order_id, admin);
  const admins = await createOrder(db, admin, items);
  await assert.rejects(check(db, admins.order_id, admin), code("KL007"));
  await check(db, admins.order_id, admin, { own: true });
});

test("the website deployed before this change still works", async () => {
  const db = await session();
  const [admin, seller] = [await addUser(db, "admin"), await addUser(db, "seller")];
  const p = await addProduct(db, 10);
  const { order_id } = await one(
    db,
    `SELECT * FROM create_order(p_seller_id => $1, p_payment_method => 'cash', p_bank_account => NULL,
       p_notes => NULL, p_client_id => NULL, p_items => $2)`,
    [seller, JSON.stringify([{ ceramicId: p, quantity: 4 }])],
  );
  const { id } = await item(db, order_id);
  // Its approve button means "checked, and sold now".
  await db.query("SELECT * FROM approve_order(p_order_id => $1, p_admin_id => $2, p_overrides => $3)", [
    order_id,
    admin,
    JSON.stringify([{ orderItemId: id, quantity: 3, priceAtSale: 800 }]),
  ]);
  const sale = await saleOf(db, order_id);
  assert.deepEqual([Number(sale.quantity), Number(sale.price_at_sale)], [3, 800]);
  assert.ok((await order(db, order_id)).goods_left_at);
});

test("leaving and checking at the same moment sells once", async () => {
  const [a, b] = [await session(), await session()];
  const [admin, seller] = [await addUser(a, "admin"), await addUser(a, "seller")];
  const p = await addProduct(a, 10);
  const { order_id } = await createOrder(a, seller, [{ ceramicId: p, quantity: 4 }]);
  await Promise.allSettled([left(a, order_id), check(b, order_id, admin, { goodsLeft: true })]);
  assert.equal(await stockOf(a, p), 6);
});

test("editing an unchecked order that left changes its sale too", async () => {
  const db = await session();
  const seller = await addUser(db, "seller");
  const p = await addProduct(db, 10);
  const { order_id } = await createOrder(db, seller, [{ ceramicId: p, quantity: 4 }], { leftAt: "2026-12-20T09:00:00Z" });
  const { id } = await item(db, order_id);
  await db.query("SELECT update_order($1, $2, $3)", [order_id, { notes: "Abebe shop" }, JSON.stringify([{ id, quantity: 2 }])]);
  assert.equal(await stockOf(db, p), 8);
  const { found } = await one(db, "SELECT search_text(o) ILIKE '%abebe%' AS found FROM orders o WHERE id = $1", [order_id]);
  assert.ok(found);
});
