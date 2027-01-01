import assert from "node:assert/strict";
import { test } from "node:test";
import { addProduct, addUser, one, sell, stockOf, testDatabase } from "./helpers.mts";

const { session } = testDatabase();

test("two sales at the same moment cannot sell more than there is", async () => {
  const [a, b] = [await session(), await session()];
  const product = await addProduct(a, 100);

  await a.query("BEGIN");
  await sell(a, product, 80);
  // The second sale starts before the first is saved, so it has to wait.
  const second = sell(b, product, 80).then(() => "sold", (e: Error) => e.message);
  await new Promise((r) => setTimeout(r, 300));
  await a.query("COMMIT");

  assert.match(await second, /exceeds current stock \(20\)/);
  assert.equal(await stockOf(a, product), 20);
});

test("sales of different products do not wait for each other", async () => {
  const [a, b] = [await session(), await session()];
  const [first, second] = [await addProduct(a, 10), await addProduct(a, 10)];
  await b.query("SET lock_timeout = '1s'");
  await a.query("BEGIN");
  await sell(a, first, 5);
  await sell(b, second, 5);
  await a.query("COMMIT");
  assert.equal(await stockOf(a, second), 5);
});

test("a product with sales cannot be deleted, and its sales stay", async () => {
  const db = await session();
  const product = await addProduct(db, 10);
  await sell(db, product, 4);
  await assert.rejects(db.query("DELETE FROM ceramics WHERE id = $1", [product]));
  const { count } = await one(db, "SELECT count(*)::int FROM sales WHERE ceramic_id = $1", [product]);
  assert.equal(count, 1);
});

test("archived products leave the summary but keep their stock and sales", async () => {
  const db = await session();
  const product = await addProduct(db, 10);
  await sell(db, product, 4);
  const { product_code: code } = await one(db, "SELECT product_code FROM ceramics WHERE id = $1", [product]);
  await db.query("UPDATE ceramics SET archived_at = now() WHERE id = $1", [product]);

  const summary = (status: string | null) =>
    db.query("SELECT * FROM get_ceramics_summary(p_search => $1, p_status => $2)", [code, status]);
  assert.equal((await summary(null)).rowCount, 0);
  assert.equal((await summary("in")).rowCount, 0);
  assert.equal((await summary("archived")).rowCount, 1);
  assert.equal(await stockOf(db, product), 6);
});

test("a deactivated user has no role, and keeps their sales", async () => {
  const db = await session();
  const seller = await addUser(db, "seller");
  const product = await addProduct(db, 10);
  await sell(db, product, 4, seller);

  const role = async () => {
    await db.query("SELECT set_config('request.jwt.claims', $1, false)", [JSON.stringify({ sub: seller })]);
    return (await one(db, "SELECT get_my_role() AS role")).role;
  };
  assert.equal(await role(), "seller");
  await db.query("UPDATE user_profiles SET deactivated_at = now() WHERE id = $1", [seller]);
  assert.equal(await role(), null);
  const { sold_by } = await one(db, "SELECT sold_by FROM sales WHERE ceramic_id = $1", [product]);
  assert.equal(sold_by, seller);
});
