import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { syncOrders } from "../../lib/sync-orders.ts";

const order = (over = {}) => ({
  clientId: randomUUID(),
  paymentMethod: "cash",
  items: [{ ceramicId: randomUUID(), quantity: 2 }],
  ...over,
});
const saved = (created = true) => async () => ({ data: { order_id: "server-id", created }, error: null });
const failing = (code?: string) => async () => ({ data: null, error: { code, message: "boom" } });
const ignore = async () => {};

test.before(() => {
  console.error = () => {};
});

test("our own errors are left out, so the phone keeps the order and retries", async () => {
  assert.deepEqual(await syncOrders([order()], failing("57014"), ignore), []);
  assert.deepEqual(await syncOrders([order()], failing(), ignore), []);
  const throwing = async () => {
    throw new Error("fetch failed");
  };
  assert.deepEqual(await syncOrders([order()], throwing, ignore), []);
});

test("an order the seller must fix is rejected with the reason", async () => {
  const [result] = await syncOrders([order()], failing("KL001"), ignore);
  assert.deepEqual([result.status, "reason" in result && result.reason], ["rejected", "invalid_ceramic"]);
});

test("a malformed order is rejected and does not stop the others", async () => {
  const bad = [
    null,
    order({ items: [] }),
    order({ items: [{ ceramicId: randomUUID(), quantity: 0 }] }),
    order({ paymentMethod: "bank_transfer", bankAccount: " " }),
  ];
  const results = await syncOrders([...bad, order()], saved(), ignore);
  assert.deepEqual(results.map((r) => r.status), ["rejected", "rejected", "rejected", "rejected", "synced"]);
});

test("a repeated order is synced but logged only the first time", async () => {
  let logged = 0;
  const log = async () => {
    logged++;
  };
  const again = order();
  assert.equal((await syncOrders([again], saved(true), log))[0].status, "synced");
  assert.equal((await syncOrders([again], saved(false), log))[0].status, "synced");
  assert.equal(logged, 1);
});
