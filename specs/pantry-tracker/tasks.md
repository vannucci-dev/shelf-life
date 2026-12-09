# Tasks: Pantry Tracker

> Status: **Draft v0.2** (2026-12-07). Implements [design.md](design.md) v0.2 and [requirements.md](requirements.md) v0.3. v0.2 adds Google sign-in (task 19), shared households (20 to 23) and a UX review with fixes (24 and 25) before the accessibility pass; the old tasks 19 and 20 are now 26 and 27.

Tasks are listed in build order. Each one should be a single small PR that leaves the app working. `_Req: n.m_` points to acceptance criteria. Tick the boxes as tasks merge.

Milestones:
- **M1, Manual inventory, offline** (tasks 1 to 7): usable day to day without any AI.
- **M2, Sync and accounts** (8 to 9)
- **M3, Fast capture** (10 to 13): barcode and photo.
- **M4, Reminders and recipes** (14 to 17)
- **M5, Safety net** (18): E2E suite before the household changes.
- **M6, Shared households** (19 to 23): Google sign-in, then households.
- **M7, Review, polish and ship** (24 to 27)

---

## M1: Manual inventory, offline

- [x] **1. Project scaffold**
  - Vite + React + TypeScript, ESLint, Prettier, Vitest and Playwright set up, with a mobile viewport project for Playwright.
  - `vite-plugin-pwa` with a manifest (name "Shelf Life", icons, `display: standalone`) and a service worker that precaches the app shell.
  - GitHub Actions CI: lint, typecheck, unit tests, build.
  - Done when the app installs to the home screen and loads offline with an empty shell.
  - _Req: 7.2 · ADR-0001_

- [x] **2. Domain model and expiry logic (pure TS, unit-tested)**
  - The `Item`, `Location`, `ExpiryKind` and `Settings` types from design §3.
  - `effectiveExpiry(item, rules)`, `expiryStatus(item, today, soonDays)`, and a date helper for day-first UK/EU dates.
  - Seed `ShelfLifeRule` data as JSON, about 40 categories × locations, including fresh produce, dairy, meat, leftovers, opened jars and spices.
  - _Req: 3.1, 3.3, 3.5, 4.1_

- [x] **3. Local store**
  - A Dexie schema for items, settings, products, overrides and outbox, with `updated_at` / `deleted_at` on every write.
  - A repository layer (`items.create/update/move/finish`) that is the only path to the DB.
  - _Req: 1.1–1.6, 7.1 · ADR-0002_

- [x] **4. Inventory screens**
  - Tabs per location, item rows with expiry badges, and an add/edit form.
  - Move between locations, a quantity stepper, and the "used up?" prompt at zero.
  - A "Used / Thrown away" action that records the reason.
  - _Req: 1.1–1.6, 3.4_

- [x] **5. Use soon view**
  - Cross-location list of expiring and expired items, sorted by effective expiry ascending.
  - Estimated dates are labelled everywhere ("~ 4 Dec").
  - _Req: 3.2, 4.2, 4.3_

- [x] **6. Search, filter and sort**
  - MiniSearch index kept in sync with Dexie: partial and case-insensitive matching, filters by location and status, and sorting by name, expiry or date added.
  - Duplicate entries are grouped, with each one showing its own quantity and date.
  - _Req: 6.1–6.3_

- [x] **7. Settings and export**
  - Expiring-soon days, a dietary preferences placeholder, and a keep-photos toggle.
  - CSV and JSON export generated client-side.
  - _Req: 3.1, 7.4, 8.2_

## M2: Sync and accounts

- [x] **8. Supabase project and schema**
  - SQL migrations for `items`, `products`, `user_product_overrides`, `saved_recipes`, `settings` and `push_subscriptions`.
  - Row-level security on `owner_id = auth.uid()`. `products` is read-only to clients.
  - Auth with email magic link.
  - Account deletion that cascades through every table and storage.
  - _Req: 7.1, 8.3_

- [x] **9. Sync engine**
  - Push the outbox, then pull with `updated_at > cursor`. Last write wins per record, and soft deletes propagate.
  - Triggers: app start, window focus, coming back online, and a 60 s interval while active.
  - Tests: two simulated devices, an offline edit that syncs later, and a conflict where the newest write wins.
  - _Req: 7.2, 7.3 · ADR-0002_

## M3: Fast capture

- [x] **10. Barcode scanner**
  - A camera view using `BarcodeDetector`, with a `zxing-wasm` fallback (lazy-loaded).
  - Continuous scanning into a batch tray, with a haptic or beep on each detection.
  - _Req: 9.6_

- [x] **11. Barcode lookup**
  - Edge function `GET /barcode/:code`. It checks the `products` cache, then calls Open Food Facts with a generic User-Agent and caches the result.
  - The client looks codes up in this order: Dexie, then the user's override, then the server.
  - When a code matches an existing item, offer "+1 quantity" or "new entry with its own date".
  - When a code isn't found, offer a photo of the front label or manual entry, and save the answer as an override.
  - _Req: 9.1–9.5 · ADR-0004_

- [x] **12. Photo extraction endpoint**
  - Edge function `POST /extract`, which calls Claude vision. The model ID is set as a config value and the API key is stored as a secret.
  - The prompt returns strict JSON (design §4.1). There is also a date-only mode for the barcode flow.
  - Server-side zod validation, a 10 s timeout and a per-user rate limit.
  - An eval script that runs against `eval/photos/*.jpg` with expected JSON and reports name and date accuracy. Start with about 30 real photos.
  - _Req: 2.1, 2.3, 2.4, 2.8, 8.1 · ADR-0003_

- [x] **13. Photo capture UI**
  - Take or pick a photo, resize it to about 1568 px, then show a draft review screen with low-confidence fields highlighted. An estimated expiry is applied when none is found, and the suggested location can be changed.
  - Confirm all drafts at once. On failure, fall back to the manual form with the photo still visible.
  - The photo is discarded after extraction unless keep-photos is on. An optional 200 px thumbnail can be kept.
  - _Req: 2.1–2.7, 8.1, 8.2_

## M4: Reminders and recipes

- [x] **14. Web Push setup**
  - VAPID keys, a subscription stored in `push_subscriptions`, and a permission prompt shown at a sensible moment (after the first item is added, not on first launch).
  - iOS: show "Add to Home Screen" guidance when push isn't available.
  - _Req: 5.2_

- [x] **15. Daily digest**
  - A cron job every 15 minutes picks users whose `digest_time` falls in that window and sends one push listing items that are expiring soon or expired. Nothing is sent when the list is empty.
  - Tapping the notification deep-links to `/use-soon`.
  - _Req: 5.1–5.3_

- [x] **16. Recipe suggestions**
  - Edge function `POST /recipes`. It sends a compact inventory to Claude with web search and fetch on trusted recipe sites, keeps only recipes whose page it really found, and re-ranks them: expiring items used, then fewest missing ingredients, then cooking time. Staples count as always available.
  - The result is cached per inventory snapshot and filter set.
  - UI: recipe cards showing the source site and link, have / missing / expiring ingredients, filters (time, diet, only what I have), and save to favourites.
  - _Req: 10.1–10.5, 10.7, 10.9 · ADR-0006_

- [x] **17. "Cooked it" and digest recipe**
  - "Cooked it" opens a checklist of the ingredients used, with suggested quantity decreases, applied through the repository layer.
  - The digest includes one cached recipe idea that uses the expiring items.
  - _Req: 10.6, 10.8_

## M5: Safety net

- [x] **18. E2E suite**
  - Playwright on a mobile viewport covering manual add, barcode scan with a mocked camera, offline edit then sync, photo capture with a mocked `/extract`, and recipe "cooked it".
  - Signed-in flows run against a second build pointed at a fake Supabase (`e2e/backend/fakeBackend.ts`), so Claude, Open Food Facts and push are never called.

## M6: Shared households

- [x] **19. Sign in with Google**
  - Other people can't get a sign-in email yet (OQ-9), and Lorenzo wants to stay on free tiers with no custom domain, so add Google sign-in through Supabase Auth. Apple is left out (it needs a paid Apple Developer account).
  - One-off setup by Lorenzo, with step-by-step instructions in the PR: a Google Cloud OAuth client (web) whose redirect URI is the Supabase callback, and the client id and secret saved as GitHub secrets. `supabase-auth-config.yml` turns the Google provider on with them.
  - A "Continue with Google" button above the email form, using the redirect flow with PKCE (no popup). The email code stays for Lorenzo.
  - Tested on the installed iPhone home-screen app as well as Safari and Android Chrome, since OAuth redirects in iOS standalone apps are the known weak spot.
  - _Req: 12.1–12.4_

- [x] **20. Households schema and migration**
  - Migration for `households`, `household_members` (unique `user_id`) and `household_invites`, plus `household_id` on `items`, `user_product_overrides`, `saved_recipes` and `recipe_suggestions`.
  - A trigger that gives every new user a household of their own, and a backfill that does the same for existing users and moves their rows into it. New photos go to `thumbnails/<household>/…`; existing files stay put, and a member can read any file an item in their household points to, so no live files are moved.
  - RLS on shared tables through `private.my_household()`; `owner_id` on shared tables becomes nullable "added by" with `on delete set null`; deleting a household cascades.
  - The server fills in `household_id` on insert and keeps it and "added by" fixed on client updates, so devices don't send a household yet and nothing visible changes. Overrides merge on `(household_id, barcode)`. Account deletion removes files only when the user was the household's last member.
  - Tests: a member reads and writes their household's rows and nobody else's (`supabase/tests/database/households.test.sql`); the backfill leaves each existing user with the same rows (`supabase/upgrade-tests/`, plain Postgres in CI).
  - _Req: 11.1, 11.8, 8.3 · ADR-0007_

- [x] **21. Per-field merge sync**
  - `field_updated_at` on every synced table, stamped by the repository layer for the fields each write changes.
  - The `merge_fields` trigger replaces `keep_newest_write`: newest value per field, `deleted_at` included, record-level fallback for rows without a map.
  - The engine re-applies pending outbox fields after a pull.
  - Tests with two simulated members: different fields both kept, same field keeps the later one, delete against an older edit, an offline member reconnecting.
  - _Req: 11.9, 11.10, 7.3 · ADR-0007_

- [x] **22. Invite, join and manage a household**
  - Needs task 19, so the people invited can sign in.
  - RPCs `create_invite`, `revoke_invite`, `preview_invite`, `join_household(code, bring_items)`, `leave_household`, `remove_member`, `rename_household`, `get_household` and `my_membership`, with owner checks, ownership hand-over and a limit of 10 failed code lookups an hour (migration `20261212100000_household_invites.sql`). The old unique `(owner_id, barcode)` on overrides is dropped.
  - Settings → Household: name (rename for the owner), member list, invite (share sheet, copy fallback), open invites with revoke, leave, remove (owner only), and "Join another household" with a code.
  - A `/join/<code>` route with sign-in first (Google returns to the invite), a confirm screen and the "bring my items" choice. Items come along only from a household of one; someone leaving a shared household leaves its items with it.
  - The device checks its household at every sync; when it changed it clears the old household's rows and unsent changes and pulls the new one. A removed member sees "You were removed from <household>".
  - Tests: `supabase/tests/database/household_invites.test.sql`, `src/sync/householdSwitch.test.ts`, `src/household/household.test.tsx`, and `e2e/backend/household.spec.ts` (invite and revoke; join with "bring my items", then leave).
  - _Req: 11.2–11.7, 11.11, 11.12_

- [x] **23. Household-aware server features**
  - Daily digest: each member with notifications on gets the household's items at their own time, using their own expiring-soon window.
  - Recipe cache keyed by household (diet in the key); the digest recipe idea reads the household's cache.
  - `delete-account`: leave rules first, then delete the household and its files only if the user was its last member.
  - Barcode corrections shared through the household.
  - _Req: 5.1, 8.3, 10.8, 11.5, 11.8_

- [x] **23a. Who added each item, and display names**
  - Items keep who added them on the device (`created_by`, from the server's `owner_id`; absent on an item this device created and hasn't synced yet, which means "you"). It isn't merged or pushed: the server keeps `owner_id` fixed.
  - "Added by <name>" on rows for items other members added, and "Added by you / <name>" in the edit sheet, only in a household of two or more. Member names are cached on the device so this works offline.
  - `set_display_name(name)` and `private.display_names` (migration `20261215100000_display_names.sql`); `member_name()` prefers the chosen name over the Google name or email prefix. Set in Settings → Household ("Your name").
  - The same-day duplicate warning from the mockups was dropped (2026-12-09).
  - _Req: 11.13, 11.14_

## M7: Review, polish and ship

- [ ] **24. UX review**
  - Walk every screen and flow of the live app on a phone-sized screen with realistic sample data, in light and dark, including the household screens: first launch, inventory, add/edit, barcode, photo, use soon, search, recipes, cooked it, settings, sign-in, invite and join.
  - Write a findings report (screenshots, the problem, why it matters, a suggested fix, severity) and agree with Lorenzo which fixes go into task 25.
  - No code changes in this task.

- [ ] **25. UX fixes**
  - The fixes chosen from the task 24 report, as one or more small PRs.
  - _Scope set by task 24_

- [ ] **26. Accessibility and performance pass**
  - Labels, contrast, focus order and dynamic type.
  - Lighthouse PWA and performance scores of at least 90, and a lazy-loaded scanner and capture code.

- [ ] **27. Deploy** (hosting on Vercel, auth URLs, Resend SMTP and code emails done early; smoke test left)
  - Host the frontend (e.g. Vercel or Netlify) and deploy the Supabase functions from CI.
  - A production smoke test, plus a short "how to install on your phone" section in the README.
  - Custom SMTP (e.g. Resend) for Supabase Auth, the email templates from `supabase/templates/`, and `VITE_AUTH_EMAIL_CODE=true`, so sign-in works in the iPhone home-screen app and isn't capped by the built-in sender's rate limit.
  - Production site URL and redirect URL in Supabase Auth.

---

## Later (not v1)
Sign in with Apple, a verified email domain, several households per person, quantity deltas for concurrent edits, receipt capture, custom locations, recipe import from URL, a shopping list from recipe gaps, and a Capacitor wrapper.
