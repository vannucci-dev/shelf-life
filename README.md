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

The E2E suite builds the app twice: once with no backend, and once against a fake Supabase that the specs in `e2e/backend/` answer in the browser (sign-in, sync, and the barcode, extract and recipes functions). No real service is called, so it needs no keys or Docker.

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
| `functions/recipes/` | Edge function that finds real recipes on trusted cooking sites for what's in the inventory, with Claude's web search, verifies every link, ranks expiring items first and caches the answer (Req 10, ADR-0006) |
| `templates/` | Sign-in emails with both a magic link and a 6-digit code |

The app runs without a backend: with no Supabase settings, Settings says sign-in isn't set up and everything stays on the device. To turn sign-in on locally, copy `.env.example` to `.env.local` and fill in the publishable key from the Supabase dashboard (Project Settings > API Keys). Never put the secret / service-role key or the database password in a `VITE_` variable; those are bundled into the app.

Migrations and edge functions deploy to the hosted project from GitHub Actions ([`supabase-deploy.yml`](.github/workflows/supabase-deploy.yml)) when they change on `main`, once the repository has `SUPABASE_ACCESS_TOKEN` and `SUPABASE_DB_PASSWORD` secrets. To work against a local stack instead (needs Docker): `npx supabase@3.5.0 start`, then `npx supabase@3.5.0 test db`.

The `extract` function needs an `ANTHROPIC_API_KEY` secret in the hosted project (Edge Functions > Secrets, or `npx supabase@3.5.0 secrets set ANTHROPIC_API_KEY=...`). Optional secrets: `EXTRACT_MODEL` to use another Claude model, and `EXTRACT_LIMIT_PER_HOUR` / `EXTRACT_LIMIT_PER_DAY` (default 30 and 100 photos per user). Without the key it answers 503 and the app falls back to manual entry.

The `recipes` function uses the same `ANTHROPIC_API_KEY`. Optional secrets: `RECIPES_MODEL`, and `RECIPES_LIMIT_PER_HOUR` / `RECIPES_LIMIT_PER_DAY` (default 6 and 20 searches per user; cached answers don't count). The list of recipe sites it may search is `RECIPE_SITES` in `supabase/functions/recipes/recipes.ts`.

Hosted project settings that live in the dashboard rather than in code:

- **Authentication > URL Configuration, SMTP and Emails**: set from code by [`supabase-auth-config.yml`](.github/workflows/supabase-auth-config.yml). It points the site URL at the hosted app (keeping existing allow-list entries), sends email through Resend (`RESEND_API_KEY` repository secret), and uploads the templates in `supabase/templates/`, so sign-in emails carry a 6-digit code as well as the link. `.env.production` turns on the app's box for the code (`VITE_AUTH_EMAIL_CODE=true`). The code matters on iPhone: an app added to the home screen doesn't share Safari's storage, so tapping the link signs in Safari, not the app. Resend's test sender (`onboarding@resend.dev`) only delivers to the Resend account's own address; verify a domain in Resend and change `EMAIL_FROM` to email anyone else.
- **Authentication > Sign In / Providers > Google**: switched on by the same workflow once the repository has `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET` secrets, from a Google Cloud OAuth client of type "Web application" whose authorised redirect URI is `https://hyttjdbxxbqkyisazmgr.supabase.co/auth/v1/callback`. Run the workflow by hand after changing them. Settings shows "Continue with Google" only while the provider is on. Sign-in is a same-window redirect with PKCE (no popup), so it finishes inside the installed home-screen app; the return address must be on the allow list, so on a Vercel preview URL Google sign-in comes back to production instead.

## Hosting (Vercel)

The app is hosted on Vercel, which builds every push to `main` (production) and every pull request (a preview URL). Build settings, single-page-app routing and service-worker cache headers are in [`vercel.json`](vercel.json). The Vercel project needs two environment variables, the same as `.env.local`: `VITE_SUPABASE_URL` and `VITE_SUPABASE_PUBLISHABLE_KEY`. They are public values that end up in the browser bundle; nothing secret goes in Vercel.

If the production domain changes, update `PRODUCTION_URL` in [`supabase-auth-config.yml`](.github/workflows/supabase-auth-config.yml); merging that updates Supabase Auth. Sign-in links only work on the production domain, not on preview URLs.

### Install on your phone

- **iPhone**: open the production URL in Safari, tap Share, then *Add to Home Screen*.
- **Android**: open it in Chrome and tap *Install app* (or the menu > *Add to Home screen*).

On iPhone the home-screen app doesn't share Safari's storage, so a link opened from Mail signs in Safari, not the installed app. To sign in to the installed app, type the 6-digit code from the same email.

## Specs

This project uses a lightweight spec-driven workflow:

| File | Purpose |
|------|---------|
| [`specs/pantry-tracker/requirements.md`](specs/pantry-tracker/requirements.md) | User stories with EARS-style acceptance criteria |
| [`specs/pantry-tracker/design.md`](specs/pantry-tracker/design.md) | Architecture, data model and key flows |
| [`specs/pantry-tracker/tasks.md`](specs/pantry-tracker/tasks.md) | Ordered implementation tasks by milestone |
| [`docs/adr/`](docs/adr/) | Architecture Decision Records for the big choices |
