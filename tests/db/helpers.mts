import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { after, before } from "node:test";
import { Client } from "pg";

const URL_BASE =
  process.env.TEST_DATABASE_URL ?? "postgresql://postgres@127.0.0.1:54329/postgres";
const ROOT = join(import.meta.dirname, "../..");
const read = (path: string) => readFileSync(join(ROOT, path), "utf8");

// These tests create and drop databases. Never let them near a real project.
if (!["127.0.0.1", "localhost"].includes(new URL(URL_BASE).hostname)) {
  throw new Error("TEST_DATABASE_URL must point at this computer");
}

const connect = async (database: string) => {
  const url = new URL(URL_BASE);
  url.pathname = `/${database}`;
  const client = new Client({ connectionString: url.href });
  await client.connect();
  return client;
};

/** Gives a test file its own empty Kiln database, built the way a fresh install is. */
export function testDatabase() {
  const name = `kiln_test_${process.pid}`;
  const open: Client[] = [];
  let admin: Client;

  before(async () => {
    admin = await connect("postgres");
    await admin.query(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`);
    await admin.query(`CREATE DATABASE ${name}`);
    const db = await connect(name);
    await db.query(read("tests/db/supabase-stub.sql"));
    await db.query(read("supabase/schema.sql"));
    // BASELINE=1 leaves the migrations out, to see a test fail on the old schema.
    if (!process.env.BASELINE) {
      for (const file of readdirSync(join(ROOT, "supabase/migrations")).sort()) {
        await db.query(read(`supabase/migrations/${file}`));
      }
    }
    await db.end();
  });

  after(async () => {
    await Promise.all(open.map((c) => c.end()));
    await admin.query(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`);
    await admin.end();
  });

  return {
    /** A new connection; two of them act like two people at once. */
    async session() {
      const client = await connect(name);
      open.push(client);
      return client;
    },
  };
}

export const one = async (db: Client, sql: string, params: unknown[] = []) =>
  (await db.query(sql, params)).rows[0];

export async function addUser(db: Client, role: "admin" | "manager" | "seller" | "viewer") {
  const { id } = await one(
    db,
    `INSERT INTO auth.users (raw_user_meta_data) VALUES ('{"full_name":"Test"}') RETURNING id`,
  );
  await db.query("UPDATE user_profiles SET role = $2 WHERE id = $1", [id, role]);
  return id as string;
}

let n = 0;
/** A product with `stock` m² in stock, or without a price when `price` is null. */
export async function addProduct(db: Client, stock: number, price: number | null = 850) {
  n += 1;
  const { id: brand } = await one(db, "INSERT INTO brands (name) VALUES ($1) RETURNING id", [`Brand ${n}`]);
  const { id: type } = await one(
    db,
    "INSERT INTO ceramic_types (brand_id, size, price_per_unit) VALUES ($1, '60x60', $2) RETURNING id",
    [brand, price],
  );
  const { id } = await one(
    db,
    "INSERT INTO ceramics (product_code, name, type_id) VALUES ($1, $1, $2) RETURNING id",
    [`P${n}`, type],
  );
  if (stock > 0) {
    await db.query(
      "INSERT INTO stock_entries (ceramic_id, quantity, entry_type) VALUES ($1, $2, 'Restock')",
      [id, stock],
    );
  }
  return id as string;
}

export const sell = (db: Client, product: string, quantity: number, seller: string | null = null) =>
  db.query(
    "INSERT INTO sales (ceramic_id, quantity, price_at_sale, sold_by) VALUES ($1, $2, 850, $3)",
    [product, quantity, seller],
  );

export const stockOf = async (db: Client, product: string) =>
  Number(
    (await one(db, "SELECT current_stock FROM vw_ceramics_inventory WHERE id = $1", [product]))
      .current_stock,
  );

export async function createOrder(
  db: Client,
  seller: string,
  items: { ceramicId: string; quantity: number; agreedPrice?: number }[],
  {
    method = "cash",
    clientId = null as string | null,
    bank = null as string | null,
    leftAt = null as string | null,
  } = {},
) {
  return (await one(db, "SELECT * FROM create_order($1, $2, $3, NULL, $4, $5, $6)", [
    seller,
    method,
    bank,
    clientId,
    JSON.stringify(items),
    leftAt,
  ])) as { order_id: string; created: boolean };
}
