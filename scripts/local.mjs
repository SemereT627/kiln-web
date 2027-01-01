// Runs Kiln against a test copy on this computer: `npm run local`.
// Made-up data only; the live project is never contacted.
//
//   npm run local            start it (first run creates the data)
//   npm run local -- reset   throw the test data away and start again (also after a failed first run)
//
// Sign in with any address below and PASSWORD. The admin sets up two-step
// sign-in on first use, like in the real app.
import { execFileSync, spawn } from "node:child_process";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { createClient } from "@supabase/supabase-js";
import pg from "pg";

const PASSWORD = "kiln-local-test";
const PEOPLE = [
  ["admin@kiln.test", "Test Admin", "admin"],
  ["admin2@kiln.test", "Second Admin", "admin"],
  ["seller@kiln.test", "Test Seller", "seller"],
  ["seller2@kiln.test", "Second Seller", "seller"],
  ["viewer@kiln.test", "Test Viewer", "viewer"],
];
const PORT = 3100;
// The app only needs these parts of Supabase.
const SKIP = "realtime,studio,imgproxy,mailpit,postgres-meta,edge-runtime,logflare,vector,supavisor";

const root = join(import.meta.dirname, "..");
const read = (path) => readFileSync(join(root, path), "utf8");
const supabaseCli = (args, stdio = "inherit") =>
  execFileSync(join(root, "node_modules/.bin/supabase"), args, { cwd: root, stdio, encoding: "utf8" });

if (process.argv[2] === "reset") supabaseCli(["stop", "--no-backup"]);
supabaseCli(["start", "-x", SKIP], ["ignore", "ignore", "inherit"]);
const status = JSON.parse(supabaseCli(["status", "-o", "json"], ["ignore", "pipe", "ignore"]));
for (const url of [status.API_URL, status.DB_URL]) {
  if (!["127.0.0.1", "localhost"].includes(new URL(url).hostname)) {
    throw new Error(`Refusing to run: ${new URL(url).hostname} is not this computer`);
  }
}

const db = new pg.Client({ connectionString: status.DB_URL });
await db.connect();
const { rows } = await db.query("SELECT to_regclass('public.ceramics') AS ready");
if (!rows[0].ready) {
  await db.query(read("supabase/schema.sql"));
  for (const file of readdirSync(join(root, "supabase/migrations")).sort()) {
    await db.query(read(`supabase/migrations/${file}`));
  }
  await seed();
}
await db.end();

console.log(`\nTest copy: http://localhost:${PORT}  (sign-ins are listed in scripts/local.mjs)\n`);
spawn(join(root, "node_modules/.bin/next"), ["dev", "--hostname", "localhost", "--port", String(PORT)], {
  cwd: root,
  stdio: "inherit",
  env: {
    ...process.env,
    NEXT_PUBLIC_SUPABASE_URL: status.API_URL,
    NEXT_PUBLIC_SUPABASE_ANON_KEY: status.ANON_KEY,
    SUPABASE_SERVICE_ROLE_KEY: status.SERVICE_ROLE_KEY,
    NEXT_PUBLIC_SITE_URL: `http://localhost:${PORT}`,
    // Empty, so the values in .env are not used: no real email, no live backups.
    RESEND_API_KEY: "",
    BLOB_READ_WRITE_TOKEN: "",
    VERCEL_OIDC_TOKEN: "",
    CRON_SECRET: "",
    MSYNC_URL: "",
    MSYNC_API_KEY: "",
  },
});

async function seed() {
  const supabase = createClient(status.API_URL, status.SERVICE_ROLE_KEY, {
    auth: { persistSession: false },
  });
  const ids = {};
  for (const [email, full_name, role] of PEOPLE) {
    const { data, error } = await supabase.auth.admin.createUser({
      email,
      password: PASSWORD,
      email_confirm: true,
      user_metadata: { full_name },
    });
    if (error) throw error;
    ids[email] = data.user.id;
    await db.query("UPDATE user_profiles SET role = $2 WHERE id = $1", [data.user.id, role]);
  }

  await db.query(`
    INSERT INTO brands (name) VALUES ('Test Brand A'), ('Test Brand B');
    INSERT INTO finishes (name) VALUES ('Test Matt'), ('Test Polished');
    INSERT INTO ceramic_types (brand_id, finish_id, size, price_per_unit)
      SELECT b.id, f.id, s.size, s.price
      FROM brands b, finishes f, (VALUES ('60x60', 850), ('30x60', 640)) s(size, price)
      WHERE f.name LIKE 'Test %';
    INSERT INTO ceramics (product_code, name, type_id)
      SELECT 'T-' || lpad(n::text, 3, '0'), 'Test tile ' || n,
        (SELECT id FROM ceramic_types ORDER BY id OFFSET n % 8 LIMIT 1)
      FROM generate_series(1, 24) n;
    INSERT INTO stock_entries (ceramic_id, quantity, entry_type)
      SELECT id, 100, 'Restock' FROM ceramics;
  `);
  const { rows: tiles } = await db.query("SELECT id FROM ceramics ORDER BY product_code LIMIT 6");
  const order = async (seller, tile, quantity, method) =>
    (
      await db.query("SELECT order_id FROM create_order($1, $2, NULL, NULL, gen_random_uuid(), $3)", [
        ids[seller],
        method,
        JSON.stringify([{ ceramicId: tiles[tile].id, quantity }]),
      ])
    ).rows[0].order_id;
  // Two approved sales, and four orders still waiting.
  for (const [seller, tile] of [["seller@kiln.test", 0], ["seller2@kiln.test", 1]]) {
    await db.query("SELECT approve_order($1, $2)", [
      await order(seller, tile, 12, "cash"),
      ids["admin@kiln.test"],
    ]);
  }
  await order("seller@kiln.test", 2, 10, "cash");
  await order("seller@kiln.test", 3, 20, "credit");
  await order("seller2@kiln.test", 4, 30, "cash");
  await order("seller2@kiln.test", 5, 150, "cash"); // more than there is
}
