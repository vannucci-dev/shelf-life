# Shelf Life

Track what's in your fridge, freezer, pantry and spice rack. Add items from a photo or a barcode, get reminded before things expire, and get recipe ideas that use them up.

> **Status:** early development. Manual inventory works offline (milestone M1 of [tasks.md](specs/pantry-tracker/tasks.md)). Signing in (optional) syncs the inventory between your devices (M2).

## Planned features

- **Inventory**: items across Fridge, Freezer, Pantry and Spice rack, with quantities, opened dates and notes.
- **Photo capture**: snap one or more products and the name, location and printed expiry date are filled in for you to confirm.
- **Barcode scanning**: scan to fill in product details from Open Food Facts. Products you've scanned before work offline.
- **Expiry tracking**: Fresh, Expiring soon and Expired statuses, a "Use soon" view, and shelf-life estimates for items with no printed date.
- **Daily digest**: one push notification a day listing what's about to expire, with a recipe idea.
- **Recipes**: suggestions built from what you have, with items close to expiry used first.
- **Offline-first**: browse, search and edit with no connection, and sync when you're back online.

## Planned stack

- React + TypeScript + Vite, installable as a PWA
- IndexedDB (Dexie) for local-first storage
- Supabase for auth, Postgres, edge functions and cron
- Claude API for photo extraction and recipe suggestions
- Open Food Facts for barcode lookup

## Development

Requires Node 22 (see `.nvmrc`).

```sh
npm install
npm run dev          # dev server at http://localhost:5173
npm run dev:phone    # same over HTTPS on your network, to try the camera on a phone
npm run lint         # ESLint
npm run typecheck    # TypeScript
npm test             # unit tests (Vitest)
npm run build        # production build with service worker, in dist/
npm run preview      # serve dist/ at http://localhost:4173
npm run e2e          # Playwright, desktop and mobile viewports, against the production build
```

The service worker only exists in the production build, so test installing and offline mode with `npm run build && npm run preview`. Browsers only allow installing over HTTPS or on localhost; to try installing on a phone, use the hosted app (see Hosting).

The barcode scanner needs the camera, which browsers only allow over HTTPS or on localhost. On a laptop `npm run dev` is enough. On a phone on the same Wi-Fi, run `npm run dev:phone` and open the `Network:` address it prints; the certificate is self-signed, so accept the warning once.

App icons are generated from `public/favicon.svg` with `npm run icons`.

## Backend (Supabase)

Everything server-side lives in [`supabase/`](supabase/):

| Path | What it is |
|------|------------|
| `migrations/` | SQL schema: tables, row-level security, the private `thumbnails` bucket |
| `tests/database/` | pgTAP tests for RLS, last-write-wins and account-deletion cascades (`supabase test db`, run in CI) |
| `functions/delete-account/` | Edge function that deletes the caller's stored files, then their account (Req 8.3) |
| `functions/extract/` | Edge function that reads products, or just a printed date, from a photo with Claude vision, with a per-user rate limit (Req 2, ADR-0003). Its accuracy is checked with [`eval/`](eval/README.md) |
| `templates/` | Sign-in emails with both a magic link and a 6-digit code |

The app runs without a backend: with no Supabase settings, Settings says sign-in isn't set up and everything stays on the device. To turn sign-in on locally, copy `.env.example` to `.env.local` and fill in the publishable key from the Supabase dashboard (Project Settings > API Keys). Never put the secret / service-role key or the database password in a `VITE_` variable; those are bundled into the app.

Migrations and edge functions deploy to the hosted project from GitHub Actions ([`supabase-deploy.yml`](.github/workflows/supabase-deploy.yml)) when they change on `main`, once the repository has `SUPABASE_ACCESS_TOKEN` and `SUPABASE_DB_PASSWORD` secrets. To work against a local stack instead (needs Docker): `npx supabase@3.5.0 start`, then `npx supabase@3.5.0 test db`.

The `extract` function needs an `ANTHROPIC_API_KEY` secret in the hosted project (Edge Functions > Secrets, or `npx supabase@3.5.0 secrets set ANTHROPIC_API_KEY=...`). Optional secrets: `EXTRACT_MODEL` to use another Claude model, and `EXTRACT_LIMIT_PER_HOUR` / `EXTRACT_LIMIT_PER_DAY` (default 30 and 100 photos per user). Without the key it answers 503 and the app falls back to manual entry.

Hosted project settings that live in the dashboard rather than in code:

- **Authentication > URL Configuration**: the site URL and allowed redirect URLs. Set from code by [`supabase-auth-urls.yml`](.github/workflows/supabase-auth-urls.yml), which points the site URL at the hosted app and adds it to the allow-list next to the existing entries.
- **Authentication > Emails** (needs custom SMTP, e.g. Resend, under Authentication > SMTP Settings): the *Magic link* and *Confirm signup* templates, copied from `supabase/templates/`, so emails carry a 6-digit code as well as the link. Then build with `VITE_AUTH_EMAIL_CODE=true` and the app shows a box for the code. The code matters on iPhone: an app added to the home screen doesn't share Safari's storage, so tapping the link signs in Safari, not the app. Until then the app asks people to open the link, and the default email works everywhere except the home-screen app on iPhone. Supabase's built-in sender is also rate limited (a few emails an hour), so set up SMTP before deploying (task 20).

## Hosting (Vercel)

The app is hosted on Vercel, which builds every push to `main` (production) and every pull request (a preview URL). Build settings, single-page-app routing and service-worker cache headers are in [`vercel.json`](vercel.json). The Vercel project needs two environment variables, the same as `.env.local`: `VITE_SUPABASE_URL` and `VITE_SUPABASE_PUBLISHABLE_KEY`. They are public values that end up in the browser bundle; nothing secret goes in Vercel.

If the production domain changes, update `PRODUCTION_URL` in [`supabase-auth-urls.yml`](.github/workflows/supabase-auth-urls.yml); merging that updates Supabase Auth. Sign-in links only work on the production domain, not on preview URLs.

### Install on your phone

- **iPhone**: open the production URL in Safari, tap Share, then *Add to Home Screen*.
- **Android**: open it in Chrome and tap *Install app* (or the menu > *Add to Home screen*).

On iPhone the home-screen app doesn't share Safari's storage, so a magic link opened from Mail signs in Safari, not the installed app. Until the 6-digit code email is set up (custom SMTP, task 20), test sign-in and sync in Safari itself.

## Specs

This project uses a lightweight spec-driven workflow:

| File | Purpose |
|------|---------|
| [`specs/pantry-tracker/requirements.md`](specs/pantry-tracker/requirements.md) | User stories with EARS-style acceptance criteria |
| [`specs/pantry-tracker/design.md`](specs/pantry-tracker/design.md) | Architecture, data model and key flows |
| [`specs/pantry-tracker/tasks.md`](specs/pantry-tracker/tasks.md) | Ordered implementation tasks by milestone |
| [`docs/adr/`](docs/adr/) | Architecture Decision Records for the big choices |
