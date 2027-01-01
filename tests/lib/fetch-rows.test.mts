import assert from "node:assert/strict";
import { test } from "node:test";
import { createClient } from "@supabase/supabase-js";
import { fetchRows } from "../../lib/fetch-rows.ts";

/** A Supabase client whose server has `total` rows and, like the real one, returns at most 1,000. */
function clientWith(total: number) {
  const requests: string[] = [];
  const client = createClient("http://localhost", "key", {
    global: {
      fetch: async (input) => {
        const url = new URL(String(input));
        requests.push(url.search);
        const offset = Number(url.searchParams.get("offset") ?? 0);
        const limit = Math.min(Number(url.searchParams.get("limit") ?? 1000), 1000);
        const rows = Array.from({ length: Math.max(0, Math.min(limit, total - offset)) }, (_, i) => ({
          id: offset + i,
        }));
        return new Response(JSON.stringify(rows), {
          status: 200,
          headers: { "content-type": "application/json", "content-range": `0-0/${total}` },
        });
      },
    },
  });
  return { requests, query: () => client.from("sales").select("id", { count: "exact" }).order("id") };
}

for (const total of [0, 999, 1000, 2500]) {
  test(`limit -1 returns all ${total} rows, each once`, async () => {
    const { rows, count } = await fetchRows<{ id: number }>(clientWith(total).query());
    assert.deepEqual(rows.map((r) => r.id), Array.from({ length: total }, (_, i) => i));
    assert.equal(count, total);
  });
}

test("a normal page makes one request and reports the full count", async () => {
  const { requests, query } = clientWith(2500);
  const { rows, count } = await fetchRows<{ id: number }>(query(), 3, 20);
  assert.deepEqual([rows[0].id, rows.length, count, requests.length], [40, 20, 2500, 1]);
});
