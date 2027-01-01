# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Commands

```bash
npm run dev       # start dev server (localhost:3000)
npm run build     # production build
npm run lint      # ESLint
npm run test:db   # start the local test database (Docker), once
npm test          # tests; needs the test database
```

Tests (`tests/`, `node --test`) build a throwaway Postgres 17 database from `tests/db/supabase-stub.sql` + `supabase/schema.sql` + `supabase/migrations/`. They never use `.env`. Set `BASELINE=1` to run them without the migrations. GitHub Actions runs them on every pull request.

`npm run dev` uses the live database in `.env`. Do not try out writes there. Use `npm run local` instead: a full test copy on this computer (Docker) with made-up data, at http://localhost:3100. Sign-ins are in `scripts/local.mjs`; `npm run local -- reset` starts over; `npx supabase stop` shuts its database down.

## Environment Variables

Required in `.env.local`:

```sh
NEXT_PUBLIC_SUPABASE_URL=
NEXT_PUBLIC_SUPABASE_ANON_KEY=
SUPABASE_SERVICE_ROLE_KEY=
RESEND_API_KEY=
RESEND_FROM_EMAIL=          # e.g. "Kiln <noreply@yourdomain>" (verified Resend domain)
NEXT_PUBLIC_SITE_URL=       # optional; base URL for links in emails (defaults to the Vercel production domain)
BLOB_READ_WRITE_TOKEN=      # private Vercel Blob store for backups (set by connecting the store in Vercel)
CRON_SECRET=                # Vercel Cron sends it as a Bearer token to /api/cron/backup
```

## Architecture

**Next.js 15 App Router** with Supabase (PostgreSQL + Auth). No ORM — all DB access is via Supabase JS client.

### Routing

- All pages live under `app/(dashboard)/` (auth-protected route group)
- Proxy (`proxy.ts`, formerly `middleware.ts`) enforces:
  1. `/en` locale prefix on all non-API paths
  2. Auth redirect to `/en/login` for unauthenticated users
  3. Admin-only access to `/admin/*` routes via DB role check
- Auth routes: `app/(auth)/login`, `app/(auth)/signup`

### Supabase Clients

Two server-side clients in `lib/supabase/server.ts`:

- `createClient()` — uses anon key + session cookie (respects RLS)
- `createServiceClient()` — uses service role key (bypasses RLS, for admin ops)

Client-side: `lib/supabase/client.ts` → `createBrowserClient()`.

### API Routes Pattern

All routes follow this pattern:

1. Call `requireAdmin()` for write operations (returns `null` if not admin → 403); read routes call `requireUser()` (any signed-in role → else 401)
2. Use `createRequestClient(request)` for reads (RLS applies; forwards the mobile Bearer token), `createServiceClient()` for admin writes
3. Query `vw_ceramics_inventory` view for ceramic data (never the raw `ceramics` table for reads)

### Database

`supabase/schema.sql` is an exact copy of the live schema on 2026-12-31. Do not edit it. Every later change is a new file, `supabase/migrations/<timestamp>_name.sql`. A fresh install runs `schema.sql`, then the migrations in name order. Older files are in `supabase/migrations-archive/`, already part of `schema.sql`.

Key design decisions:

- **Stock is never a column** — `current_stock = SUM(stock_entries.quantity) - SUM(sales.quantity)`, computed in `vw_ceramics_inventory`
- `stock_entries.entry_type` ∈ `{Restock, Adjustment, Return}`; `direction` ∈ `{add, remove}`; `reason` required only for `Adjustment`
- `ceramic_types` encodes brand + size + finish + unit + price; ceramics reference a type
- `get_my_role()` SQL function avoids RLS recursion when checking roles
- `check_sale_stock` locks the ceramic row, so two sales of one product take turns and cannot oversell. Insert the sales of one order in `ceramic_id` order, or two orders can deadlock
- Products are archived (`ceramics.archived_at`), never deleted. Lists hide archived products unless `status=archived` or `status=all`. Users are deactivated (`user_profiles.deactivated_at`), never deleted; `getRole()` and `get_my_role()` return null for them
- Orders are written only through `create_order` / `update_order` / `approve_order` (all-or-nothing, service role only). They raise codes `KL001`–`KL007`, listed in the Phase 1 and `orders_match_reality` migrations
- Supabase returns at most 1,000 rows per request: load lists with `fetchRows()` (`lib/fetch-rows.ts`) and end the ordering with `id`
- An order has two independent facts. **Goods:** `orders.goods_left_at` is null while they wait in the shop; `mark_goods_left` sets it and inserts the `sales` rows, dated then. **Check:** `orders.status` is `pending` (not checked), `approved` (checked) or `rejected` (cancelled, only while waiting). Checking is not needed for a sale to count
- Goods that left are always recorded, even when stock is too low: the product then gets `ceramics.recount_since`, cleared by any `Adjustment` stock entry. Direct sales (`POST /api/sales`, New Sale page, admin only) are still refused when short
- `available_stock` = `current_stock` minus waiting orders
- `order_items.price_at_sale` is the agreed price, `catalog_price` the catalog price at that moment. More than `settings.low_price_percent` below is flagged, never blocked
- Change items of an order through `correct_order`, which keeps its sale in step. After the goods left or the order was checked, the API asks for a reason (audit log `order.correct`)
- Quantities are stored in m² only. `lib/tiles.ts` converts pieces and boxes (tile area from the size text, `ceramics.pieces_per_box`); kiln-mobile has a copy
- `returns`/`return_items` are partial, per-line-item returns against an order whose goods left, recorded on web by an admin or manager, or requested by a seller (`return_requests`) and approved there; a `Return` stock entry restores stock without touching the original `sales` row

### Shared UI Components

Three components in `components/` used across all pages — always prefer these over inline equivalents:

| Component | File | Purpose |
| --- | --- | --- |
| `ProductImage` | `components/product-image.tsx` | Next.js Image wrapper with shimmer-on-load and error fallback. Replaces raw `<img>` or `next/image` + manual skeleton. |
| `StockBadge` | `components/stock-badge.tsx` | Semantic stock status badge (`In Stock` / `Low Stock` / `Out of Stock`) from a numeric stock value. Has `size="sm"` prop for table rows. |
| `ConfirmDialog` | `components/confirm-dialog.tsx` | `AlertDialog`-based confirmation. Replaces all `confirm()` calls. Accepts `destructive` prop for red confirm button. |

**Never use `confirm()` / `alert()` / raw `<img>` for product images.** These are all replaced.

### Look

Approved mockup: `docs/mockups/new-look.html`. Colours are tokens in `app/globals.css`, light and dark: `bg-ink` (near-black) for the one main button, `primary` (blue) for links and selected things. Figtree everywhere, Noto Sans Ethiopic for Amharic.

- `components/page-layout.tsx`: page frame, title and filters on top, table below; `columns` for pages with a side column. `FilterBar` holds filters
- `components/page-header.tsx`: title, description, `actions`
- `components/nav-config.ts`: sidebar links; `adminOnly` hides one from everyone but admins, `reviewerOnly` from sellers and viewers
- `components/dashboard/chart-card.tsx`: `DashCard` for Overview cards
- `components/marketing/public-frame.tsx`: the same frame for signed-out pages (front page, and sign-in pages through `auth-shell.tsx`)

shadcn components available: see `components/ui/`. Includes `select.tsx` and `alert-dialog.tsx` in addition to the base set.

### Data Flow (Ceramics)

```text
vw_ceramics_inventory  ←  ceramics + ceramic_types + brands + finishes + stock_entries + sales
        ↓
GET /api/ceramics  →  formatted JSON (camelCase, _id alias for id)
        ↓
React Query cache  →  UI components
```

Frontend uses **TanStack React Query** for all data fetching/mutation. No Redux store is actively used despite the dependency.

### Backups

`lib/backup.ts`: Vercel Cron (`vercel.json`, daily 00:00 UTC) hits `/api/cron/backup`, which writes every public table as one gzipped JSON to a private Vercel Blob store (`backups/`, kept 30 days) and copies new product images once (`images/`). Admin page `/admin/backups`: back up now, download, and "Restore deleted" — inserts rows missing by id, never overwrites existing rows (undoes deletions, not edits). Auth accounts (`auth.users`) aren't backed up. Add new tables to `BACKUP_TABLES` in parent-before-child order.

### Ethiopian Calendar

`lib/ethiopian-calendar.ts` + `ethiopian-date` package handle ET↔Gregorian conversion. Used in `POST /api/sales/import` for batch imports with ET dates.

### Auth & Roles

- Four roles: `admin` (full access), `manager` (checks orders, returns and payment status; no catalog, reports, users or direct sales), `seller` (record sales/orders + view catalog/stock — mobile app + web), `viewer` (read-only)
- RLS grants admin ALL and SELECT to `authenticated` only (no anon reads; migration 0011) — `INSERT`/`UPDATE`/`DELETE` require `get_my_role() = 'admin'`. Seller writes (orders, return requests) don't go through RLS: they hit API routes gated by `requireSeller()` that use `createServiceClient()` (service role, bypasses RLS)
- `requireReviewer()` (admin or manager, always `aal2`) guards order checks. Nobody checks their own order; an admin can override with `ownOrder: true`, which is logged
- `requireAdmin()` / `requireReviewer()` / `requireSeller()` in `lib/auth.ts` resolve the user from either the session cookie (web) or an `Authorization: Bearer` token (mobile app, no cookies)
- `user_profiles` row auto-created on signup via `handle_new_user()` trigger
- No self-signup: `/signup` is "Request access" → `access_requests` row (public `POST /api/access-requests`). Admin approves/rejects on the Users page; approval creates the user via `auth.admin.generateLink` and emails an invite through Resend (`lib/email.ts`). The link hits `GET /api/auth/confirm` (`verifyOtp`) → `/set-password`. Supabase's own "Allow new users to sign up" should be OFF
- Session inactivity timeout handled in `hooks/use-session-timeout.ts`
- Two-step sign-in (TOTP) is required for every web dashboard session: `proxy.ts` redirects sessions below `aal2` to `/mfa` (enrol or verify; `/set-password` is exempt). API helpers require `aal2` for cookie (web) requests and for all admin actions; mobile Bearer requests from non-admins are accepted at `aal1` (no mobile MFA yet). Migration 0012 adds RESTRICTIVE RLS so writes need `aal2`. Recovery: admins use "Reset 2FA" on the Users page; the admin's own reset is `node --env-file=.env scripts/reset-mfa.mjs <email>`
