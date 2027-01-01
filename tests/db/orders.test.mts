import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import type { Client } from "pg";
import { addProduct, addUser, createOrder, one, stockOf, testDatabase } from "./helpers.mts";

const { session } = testDatabase();
const code = (expected: string) => (e: { code?: string }) => e.code === expected;
const order = (db: Client, id: string) => one(db, "SELECT * FROM orders WHERE id = $1", [id]);
const itemsOf = async (db: Client, id: string) =>
  (await db.query("SELECT * FROM order_items WHERE order_id = $1 ORDER BY quantity", [id])).rows;
const approve = (db: Client, id: string, admin: string, overrides: unknown = null) =>
  db.query("SELECT * FROM approve_order($1, $2, $3)", [id, admin, overrides && JSON.stringify(overrides)]);

test("an order with one bad item saves nothing", async () => {
  const db = await session();
  const seller = await addUser(db, "seller");
  const good = await addProduct(db, 10);
  const clientId = randomUUID();
  for (const bad of [randomUUID(), await addProduct(db, 10, null)]) {
    await assert.rejects(
      createOrder(db, seller, [{ ceramicId: good, quantity: 1 }, { ceramicId: bad, quantity: 1 }], { clientId }),
      code("KL001"),
    );
  }
  assert.equal(await one(db, "SELECT 1 FROM orders WHERE client_id = $1", [clientId]), undefined);
});

test("sending the same order twice keeps one", async () => {
  const [a, b] = [await session(), await session()];
  const seller = await addUser(a, "seller");
  const items = [{ ceramicId: await addProduct(a, 10), quantity: 2 }];
  const clientId = randomUUID();
  const [x, y] = await Promise.all([
    createOrder(a, seller, items, { clientId }),
    createOrder(b, seller, items, { clientId }),
  ]);
  assert.equal(x.order_id, y.order_id);
  assert.deepEqual([x.created, y.created].sort(), [false, true]);
  assert.equal((await itemsOf(a, x.order_id)).length, 1);

  const other = await addUser(a, "seller");
  await assert.rejects(createOrder(a, other, items, { clientId }), code("KL003"));
});

test("orders take the catalog price, and credit starts unpaid", async () => {
  const db = await session();
  const seller = await addUser(db, "seller");
  const items = [{ ceramicId: await addProduct(db, 10, 700), quantity: 2 }];
  const { order_id } = await createOrder(db, seller, items, { method: "credit" });
  assert.equal((await order(db, order_id)).payment_status, "unpaid");
  assert.equal(Number((await itemsOf(db, order_id))[0].price_at_sale), 700);
});

test("a failed edit changes nothing", async () => {
  const db = await session();
  const seller = await addUser(db, "seller");
  const { order_id } = await createOrder(db, seller, [{ ceramicId: await addProduct(db, 10), quantity: 2 }]);
  const [item] = await itemsOf(db, order_id);
  await assert.rejects(
    db.query("SELECT update_order($1, $2, $3)", [
      order_id,
      { notes: "changed" },
      JSON.stringify([{ id: item.id, quantity: 5 }, { id: randomUUID(), quantity: 1 }]),
    ]),
    code("KL004"),
  );
  assert.equal((await order(db, order_id)).notes, null);
  assert.equal(Number((await itemsOf(db, order_id))[0].quantity), 2);
});

test("switching an order to credit makes it unpaid", async () => {
  const db = await session();
  const seller = await addUser(db, "seller");
  const { order_id } = await createOrder(db, seller, [{ ceramicId: await addProduct(db, 10), quantity: 2 }]);
  await db.query("SELECT update_order($1, $2, NULL)", [order_id, { paymentMethod: "credit" }]);
  assert.equal((await order(db, order_id)).payment_status, "unpaid");
  await db.query("SELECT update_order($1, $2, NULL)", [order_id, { notes: "only a note" }]);
  assert.equal((await order(db, order_id)).payment_method, "credit");
  assert.equal((await order(db, order_id)).payment_status, "unpaid");
});

test("approval deducts stock once and applies corrections", async () => {
  const [a, b] = [await session(), await session()];
  const [admin, seller] = [await addUser(a, "admin"), await addUser(a, "seller")];
  const product = await addProduct(a, 10);
  const { order_id } = await createOrder(a, seller, [{ ceramicId: product, quantity: 4 }]);
  const [item] = await itemsOf(a, order_id);
  const overrides = [{ orderItemId: item.id, quantity: 3, priceAtSale: 800 }];

  const results = await Promise.allSettled([approve(a, order_id, admin, overrides), approve(b, order_id, admin)]);
  assert.equal(results.filter((r) => r.status === "fulfilled").length, 1);
  assert.equal((await order(a, order_id)).status, "approved");
  assert.ok([6, 7].includes(await stockOf(a, product)));
  await assert.rejects(a.query("SELECT update_order($1, $2, NULL)", [order_id, { notes: "late" }]), code("KL002"));
});

test("approving more than there is changes nothing", async () => {
  const db = await session();
  const [admin, seller] = [await addUser(db, "admin"), await addUser(db, "seller")];
  const [plenty, few] = [await addProduct(db, 10), await addProduct(db, 1)];
  const { order_id } = await createOrder(db, seller, [
    { ceramicId: plenty, quantity: 5 },
    { ceramicId: few, quantity: 2 },
  ]);
  await assert.rejects(approve(db, order_id, admin), /exceeds current stock/);
  assert.equal((await order(db, order_id)).status, "pending");
  assert.equal(await stockOf(db, plenty), 10);
});

test("approvals that share products do not block each other forever", async () => {
  const [a, b] = [await session(), await session()];
  const [admin, seller] = [await addUser(a, "admin"), await addUser(a, "seller")];
  const [p, q] = [await addProduct(a, 1000), await addProduct(a, 1000)];
  for (let i = 0; i < 20; i++) {
    const x = await createOrder(a, seller, [{ ceramicId: p, quantity: 1 }, { ceramicId: q, quantity: 1 }]);
    const y = await createOrder(a, seller, [{ ceramicId: q, quantity: 1 }, { ceramicId: p, quantity: 1 }]);
    await Promise.all([approve(a, x.order_id, admin), approve(b, y.order_id, admin)]);
  }
  assert.equal(await stockOf(a, p), 960);
});

test("a return gives stock back, but never more than was sold", async () => {
  const db = await session();
  const [admin, seller] = [await addUser(db, "admin"), await addUser(db, "seller")];
  const product = await addProduct(db, 10);
  const { order_id } = await createOrder(db, seller, [{ ceramicId: product, quantity: 4 }]);
  const [item] = await itemsOf(db, order_id);
  const giveBack = (quantity: number) =>
    db.query("SELECT record_return($1, $2, $3, NULL)", [
      order_id,
      admin,
      JSON.stringify([{ orderItemId: item.id, quantity }]),
    ]);
  await assert.rejects(giveBack(1), /Only approved orders/);
  await approve(db, order_id, admin);
  await giveBack(3);
  assert.equal(await stockOf(db, product), 9);
  await assert.rejects(giveBack(2), /exceeds remaining/);
  assert.equal(await stockOf(db, product), 9);
});

test("signed-in users cannot call the order functions directly", async () => {
  const db = await session();
  const { rows } = await db.query(`
    SELECT p.proname, r.rolname FROM pg_proc p, pg_roles r
    WHERE p.pronamespace = 'public'::regnamespace
      AND p.proname IN ('create_order','update_order','approve_order','record_return','approve_return_request')
      AND r.rolname IN ('anon','authenticated') AND has_function_privilege(r.oid, p.oid, 'EXECUTE')`);
  assert.deepEqual(rows, []);
  const { ok } = await one(db, "SELECT has_function_privilege('service_role', 'create_order(uuid,text,text,text,uuid,jsonb)', 'EXECUTE') AS ok");
  assert.ok(ok);
});
