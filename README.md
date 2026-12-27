# PlateTap

Multi-restaurant QR table-ordering web app (SaaS). Diners scan a table QR code to browse the menu, place orders, track live kitchen status, and choose how to pay with no app download or guest login.

Live demo: [platetap.vercel.app](https://platetap.vercel.app)

## Features

- **Guest ordering (`/t/[token]`, `/order`)** — Random table QR tokens (hashed in Postgres), staff acceptance before the first order reaches the kitchen, category/veg/search filters, cart with server-calculated GST, live order tracking (`Received` → `Preparing` → `Ready` → `Served`; cancel only before `Preparing`), and payment selection (`Pay by QR`, `At counter`, `At table`).
- **Kitchen board (`/kitchen`)** — Pending table acceptance queue, live orders grouped by table with sound alerts, and one-tap atomic forward-only status changes.
- **Manager dashboard (`/manager`)** — Google Sheet read-only menu sync with Redis cache and bad-row reporting by row number (keeps the last good menu on failure and holds menus smaller than half the previous count), printable table QR sheets with rotate/disable controls, GST/UPI/payment QR settings, staff accounts, payment confirmation, close table, and daily/monthly sales in IST.
- **Super admin (`/admin`)** — Multi-restaurant management, plans (one-time or monthly), active/paused toggle, sheet links, temporary manager credentials with forced first-login password change, and sheet export. TOTP 2FA (`/mfa`) is enforced for `super_admin`.
- **Security** — Row-level security (default deny) on every table by `restaurant_id`, server-side role/session checks, hashed table and session tokens with 4-hour idle expiry, idempotency keys on order placement, rate limits and login lockouts, CSRF protection, strict security headers (HSTS, CSP, `nosniff`, `DENY`), audit logging, soft-delete protection on orders, and automated secret/RLS build checks.

## Tech Stack

- **Framework:** Next.js App Router, TypeScript, Tailwind CSS
- **Database, Auth & Realtime:** Supabase (Postgres + RLS + Auth + Realtime)
- **Menu Cache:** Upstash Redis (REST API, per-restaurant keys with TTL, DB fallback)
- **Menu Source & Export:** Google Sheets API (read-only sync)
- **Hosting:** Vercel

## Key Configuration

- `config/brand.ts` — Brand name, tagline, accent color, support email
- `config/contact.ts` — WhatsApp number and contact email for the landing page CTA

## Google Sheet Menu Format

Expected header row (`Sheet1!A:H`):

```text
category, name, description, price, veg, image_url, available, sort_order
```

## Local Setup

1. Install dependencies:
   ```bash
   npm install
   ```
2. Copy `.env.example` to `.env.local` and fill in your credentials:
   - `NEXT_PUBLIC_SUPABASE_URL`
   - `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`
   - `NEXT_PUBLIC_APP_URL`
   - `SUPABASE_SERVICE_ROLE_KEY` (server only)
   - `SESSION_HMAC_SECRET` (server only, >= 32 random bytes)
   - `UPSTASH_REDIS_REST_URL` and `UPSTASH_REDIS_REST_TOKEN` (server only)
   - `GOOGLE_SHEETS_API_KEY` or `GOOGLE_SERVICE_ACCOUNT_EMAIL` + `GOOGLE_PRIVATE_KEY` (server only)
3. Apply SQL migrations in `supabase/migrations/` (`0001` through `0006`) in order in your Supabase Postgres database.
4. Run locally:
   ```bash
   npm run dev
   ```

## Scripts

- `npm run dev` — Start the development server
- `npm run check:rls` — Fail if any table migration lacks RLS policies
- `npm run check:secrets` — Check that the service key stays server-only and scan for leaked secrets
- `npm run build` — Run `check:rls`, `check:secrets`, and `next build`
- `npm run start` — Serve the production build

---

Created by SHENRONIX
