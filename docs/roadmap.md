# Kiln roadmap

**Status:** approved 2027-01-01, together with the look (fonts may still change). Phase 1 is written and tested on the `phase-1/protect-the-data` branches of both repositories. It is not live yet: see "Going live" under Phase 1.

Covers `kiln-web` and `kiln-mobile`. Based on a code review, read-only checks of the live database, and the product discussion of 31 December 2026.

## What Kiln is for

One family tile shop. Sellers record orders on the phone; the office checks them, tracks stock and tracks money. It is in daily use, so every change must keep existing records and older phone versions working.

Other shops may want it one day. Until that is real, the only preparation is keeping shop-specific values (name, bank accounts, limits) in settings. The first few shops would get their own copy and database.

## Decisions

| Topic | Decision |
|---|---|
| Goods leaving before approval | Normal and allowed. Approval is a check, not permission. |
| Stock | Drops when goods leave. Orders whose goods have not left hold stock. |
| Price | Seller enters the agreed price. Low prices are flagged, never blocked. |
| Credit | Customer list with a running account per shop. Customer required for credit orders. |
| Payments | Any amount, oldest order first unless one is chosen. Pay-by date optional. |
| Bank money | "Not confirmed" until someone checks the account. No SMS reading (mSync stays out). |
| Roles | New Manager role between seller and admin. |
| Counting | Weekly mini-count of about 10 products, plus the quarterly full count. |
| Cost and profit | Cost per m² entered at delivery. Admin only. No guessing of past costs. |
| Returns | No time limit. Refund, exchange, or reduce debt. Condition recorded. |
| Quantity entry | m² first, with a switch to pieces or boxes. Stored in m². |
| Look | Approved 2027-01-01; fonts may still change. See "New look" and `mockups/new-look.html`. |

## The core change

Today one `status` field (pending, approved, rejected) carries three different facts, and `payment_status` is set to "paid" at submission. These become independent:

- **Goods:** waiting, left, or cancelled. "Left" has a date and creates the sale.
- **Check:** unchecked or checked, by whom and when.
- **Money:** worked out from confirmed payments and refunds, not typed in.

What follows from that:

- Available stock = in stock minus waiting orders.
- The sale is dated when goods left, not when the order was checked.
- If goods have left and Kiln shows too little stock, Kiln records the sale and flags the product for a recount.
- "Reject" exists only for waiting orders. For goods that left, the actions are "Correct" and "Goods came back".

## Phase 1: Protect the data

Fixes to what exists. No change to how anyone works.

1. Rebuild `schema.sql` from the live database so a fresh install works, and use tracked migrations from then on. Remove the leftover two-argument `approve_order`.
2. Set up a separate test database, so nothing is tried on live data first.
3. Lock stock per product during a sale, so two simultaneous sales cannot oversell.
4. Stop product deletion from erasing sales. Archive products instead.
5. Deactivate users instead of deleting them. Today's delete strips a seller's name from their sales and then fails.
6. Make order creation, editing and rejection all-or-nothing, and safe when two people act at once.
7. Phone: keep sellers signed in and able to save orders while offline, even after the login token expires.
8. Phone: retry temporary server errors instead of marking the order failed. Let sellers edit and resend a failed order.
9. Block sellers from `/api/sales`. Remove `/api/sales/sync`, `mongoose` and `gsap`.
10. Load long lists in pages. The API may cap results at 1,000 rows, which would silently cut the phone's order history.
11. Use Addis Ababa days in the orders date filter, like the rest of the app.
12. Automated tests for stock, approval, returns and sync, run on every change. Error monitoring.

**Done when:** each problem reproduced in the review has a test that fails on the old code and passes on the new.

**Still open:** error monitoring (item 12) needs a service chosen. `npm run local` starts a test copy of the whole app with made-up data; `npm run dev` still uses live data.

**Going live, in this order:** back up; apply `supabase/migrations/20270101000000_protect_the_data.sql`; deploy the web; then publish the phone update. The new web version locks everyone out if it is deployed before the migration, because it reads a column the migration adds. The current web version and phone app keep working after the migration.

## New look

The user chose one reference and asked for that exact interface: <https://www.pinterest.com/pin/1090715603528979232/>. Kiln version with sample data: `mockups/new-look.html`. Approved 2027-01-01; fonts may still change.

- **Frame:** soft grey to lavender background, with a top bar (shop, period, sync status, account), a grouped sidebar and one light work area.
- **Overview, top to bottom:** page title and actions, "Waiting for you" cards, a strip of four numbers, then the sales chart beside the latest orders.
- **Parts:** white pill buttons with one black main button, small coloured icon squares, blue number pills, status dots, grey table headers. Blue for links and selection.
- **Font:** Inter everywhere. The Lexend trial ends.
- **Kiln's own touches:** the existing logo, and tiles drawn to scale next to their name.
- **Removed:** terracotta buttons, navy icon circles, dashed lines, half gauge, top menu, and the narrow left column on each page.

Order of work, so no screen is redesigned twice:

1. After Phase 1: colours, font, sidebar, top bar and shared parts, light and dark, web and phone. Every existing page picks these up.
2. Each later phase gives the screens it rebuilds their final layout: orders and the phone's Sell screen in Phase 2, shops and payments in Phase 3, and so on.

**Done when:** every page uses the new shared parts in light and dark, in English and Amharic, on a phone and a computer.

## Phase 2: Orders that match reality

1. "Goods already left" or "Not yet" on each order, with a date.
2. Agreed price per item. Catalog and agreed price are both stored. Flag above 5% below catalog (adjustable).
3. m², pieces or boxes, with tile area taken from the size and pieces per box set per product. Suggest the nearest whole tile.
4. Order search by shop, product and date.
5. "Left but not checked" list, oldest first. Corrections need a short reason.
6. Manager role, with two-step sign-in. Nobody checks their own order; an admin can override, and it is logged.

**Done when:** a normal sale needs no price correction by the office, and reports show it on the day goods left.

Older phone versions keep working: with no agreed price sent, the catalog price is used; with no goods answer, the order is treated as waiting.

## Phase 3: Customers and money

1. Customer list, with offline add on the phone, phone-number duplicate warning, and merge.
2. Shop's bank accounts as a pick list.
3. Payments with amount, date, method, account, and optional screenshot or reference.
4. "Money to confirm" list with "Copy list" for asking on Telegram or by phone. Older than 2 days moves to the top.
5. Running account per shop: orders, payments, returns, balance and age of debt.
6. Move existing data over: link past credit orders to shops, starting with unpaid ones. Past bank orders stay paid, labelled as from before confirmation existed.

**Done when:** "who owes us, how much, since when" is answered on one screen.

## Phase 4: Returns and stock accuracy

1. Returns record condition (good or broken) and money (refund, exchange, or off the debt), at the price actually paid.
2. Exchange as one action, showing the difference to collect or refund.
3. Void or correct a direct sale. Today there is no way to.
4. "Broken" button. Sellers report, manager or admin confirms.
5. Weekly mini-count and pausable quarterly count, with differences in m² and birr.
6. Stop corrections from taking stock below zero without a warning.

**Done when:** a quarterly count ends with every difference explained by a reason.

## Phase 5: Cost and reports

1. Deliveries: quantity first, cost added by an admin. Transport split by m². "Cost missing" list.
2. Average cost saved on each sale, so later deliveries never change past profit.
3. Revenue and profit subtract returns.
4. Profit by product and month, discounts by seller, low-stock and slow-moving products.

**Done when:** profit for a month can be explained sale by sale.

Cost must be unreadable to sellers and managers in the database itself, not only hidden on screen.

## Later, only if needed

- Complete Amharic on web and add it on the phone.
- Two-step sign-in on the phone.
- Several branches or warehouses.
- Separate copies for other shops.

## Not doing

- Customer receipts as a price safeguard.
- Reading bank SMS.
- Shared multi-shop software.

## Still open

- Who will be the Manager.
- Pieces per box for each product.
- Whether 5% is the right flag level, once real agreed prices exist.
