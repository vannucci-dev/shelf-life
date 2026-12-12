# Design: Pantry Tracker

> Status: **Draft v0.4** (2026-12-12). Implements [requirements.md](requirements.md) v0.5. v0.4 replaces the batch review with an item sheet after each scan and keeps batches with different dates apart (§4.2). v0.2 added shared households (§3, §4.5, §5, §7, [ADR-0007](../../docs/adr/0007-shared-households-and-per-field-merge.md)). v0.3 adds the UI redesign (§11, [ADR-0008](../../docs/adr/0008-redesign-from-mockups-light-only.md)), the best-before grace (§3), search-on-demand recipes (§4.3) and the simpler search (§6). Big decisions are recorded as ADRs in [`docs/adr/`](../../docs/adr/).

## 1. Overview

A mobile-first **Progressive Web App** (installable from the browser on iOS and Android) that keeps the inventory **locally first** in the browser and syncs it to a small hosted backend. Three features need a server: **photo extraction** and **recipe suggestions** use the Claude API, and **barcode lookups** use Open Food Facts. The server keeps the API key secret and sends the daily push digest. People who live together share one inventory as a **household**; someone who never shares is simply a household of one.

```
┌──────────────────────── Phone (PWA) ────────────────────────┐
│ UI (React)                                                   │
│  ├─ Home / Inventory / Add food / Recipes / Settings         │
│  ├─ Camera + barcode scanner (on-device)                     │
│  └─ Local store (IndexedDB via Dexie)  ◄── works offline     │
│         ▲  sync queue (outbox)                               │
└─────────┼────────────────────────────────────────────────────┘
          │ HTTPS
┌─────────▼──────────── Backend (Supabase) ───────────────────┐
│ Auth · Postgres (households, items, products, recipes) · RLS │
│ Edge functions:                                              │
│   /extract   → Claude vision  (photo → draft items)          │
│   /barcode   → Open Food Facts lookup + cache                │
│   /recipes   → Claude (inventory → ranked recipes)           │
│   cron daily → expiry digest → Web Push                      │
└──────────────────────────────────────────────────────────────┘
```

## 2. Tech stack

| Layer | Choice | Why |
|-------|--------|-----|
| Frontend | React + TypeScript + Vite, `vite-plugin-pwa` | One codebase, installable, service worker for offline. ([ADR-0001](../../docs/adr/0001-pwa-first.md)) |
| Local data | IndexedDB via Dexie | Fast offline reads/writes, simple querying. ([ADR-0002](../../docs/adr/0002-local-first-sync-with-supabase.md)) |
| Backend | Supabase (Postgres, Auth, Storage, Edge Functions, cron) | Hosted, cheap at personal scale, row-level security. Swappable later. |
| Photo extraction | Claude vision via `/extract` | Best accuracy on product names and printed dates. ([ADR-0003](../../docs/adr/0003-claude-vision-for-extraction.md)) |
| Barcode scan | `BarcodeDetector` API where available, `zxing-wasm` fallback | On-device, works offline. |
| Barcode lookup | Open Food Facts API, cached in our `products` table | Free, open, good EU/UK coverage. ([ADR-0004](../../docs/adr/0004-barcode-lookup-open-food-facts.md)) |
| Recipes | Claude via `/recipes` with web search and fetch on trusted recipe sites | Real published recipes with their source, matched to the inventory, honours the diet setting. ([ADR-0006](../../docs/adr/0006-recipes-from-real-sources.md)) |
| Notifications | Web Push (VAPID) | Supported on Android and on iOS 16.4+ for installed PWAs. |

## 3. Data model

All records have `id` (UUID, generated on device), `created_at`, `updated_at`, `deleted_at` (soft delete for sync), and `owner_id`. Shared records (items, barcode corrections, saved recipes, cached recipe suggestions) also have `household_id`, which decides who can see them; on those `owner_id` means "added by" and becomes null if that person deletes their account. Synced records carry `field_updated_at`, a map from field name to the device time it last changed, used for per-field merges (§5). Settings stay per user.

```ts
type Location = 'fridge' | 'freezer' | 'pantry' | 'spice_rack';
type ExpiryKind = 'use_by' | 'best_before' | 'estimated' | 'none';

interface Item {
  id: string;
  name: string;                 // "Semi-skimmed milk"
  product_id?: string;          // link to Product when from barcode
  category?: string;            // "dairy", "fresh_herbs", "spice", ...
  location: Location;
  quantity?: number;
  unit?: string;                // "L", "g", "pcs", "jar"
  expiry_date?: string;         // ISO date, printed or estimated
  expiry_kind: ExpiryKind;
  opened_at?: string;
  effective_expiry?: string;    // derived: min(expiry_date, opened_at + rule)
  thumbnail_path?: string;      // optional, small image only
  notes?: string;
  source: 'manual' | 'photo' | 'barcode';
  extraction_confidence?: Record<string, number>; // per field, 0..1
  status: 'active' | 'consumed' | 'discarded';
  finished_at?: string;
}

interface Product {             // barcode cache, shared across users
  barcode: string;              // EAN/UPC, primary key
  name: string; brand?: string;
  quantity_text?: string;       // "500 g"
  category?: string;
  source: 'open_food_facts' | 'user';
  fetched_at: string;
}

interface UserProductOverride { // user's own corrections for a barcode (Req 9.3)
  owner_id: string; barcode: string;
  name?: string; category?: string; default_location?: Location;
}

interface ShelfLifeRule {       // seed data, Req 3.3 and 4
  category: string; location: Location;
  days_unopened?: number; days_after_opening?: number;
}

interface SavedRecipe {
  id: string; title: string;
  ingredients: { name: string; quantity?: string }[];
  steps: string[]; minutes?: number; tags: string[];
  source: 'ai_generated' | 'url'; source_url?: string;
}

interface Household {           // Req 11
  id: string;
  name: string;                 // "Flat 3", defaults to "<first name>'s household"
}

interface HouseholdMember {     // unique on user_id: one household per person (Req 11.5)
  household_id: string;
  user_id: string;
  role: 'owner' | 'member';     // owner manages invites, removals and the name (Req 11.7)
  joined_at: string;            // the longest-standing member becomes owner if the owner leaves
  display_name?: string;        // shown in the member list; defaults to the email's local part
}

interface HouseholdInvite {     // Req 11.2
  code: string;                 // 6 chars, no look-alikes (0/O, 1/I); link is /join/<code>
  household_id: string;
  created_by: string;
  expires_at: string;           // 7 days after creation
  revoked_at?: string;
}

interface Settings {
  expiring_soon_days: number;   // default 3
  digest_time: string;          // "18:00", user's local time
  notifications_enabled: boolean;
  dietary: string[];            // "vegetarian", ...
  keep_photos: boolean;         // default false (Req 8.2)
}
```

**Expiry status** is computed on read, not stored: `expiring_soon` if `effective_expiry` is within `expiring_soon_days`, `fresh` if later, and for a date in the past:
- `past_best_before` (amber) when the date that decides `effective_expiry` is a printed best-before date (`expiry_kind = 'best_before'`, not an opened-item rule) and it passed 7 days ago or less;
- `expired` (red) otherwise: from the day after a use-by, estimated or opened-rule date, and from the 8th day after a best-before date.

The grace is a constant (`BEST_BEFORE_GRACE_DAYS = 7`) in `src/domain/expiry.ts`, shared by `expiryStatus`, `describeExpiry`, the Home split and the recipe request. The digest's `due_digests()` uses the same rule for its Expired group. Items with `expiry_kind = 'none'` have no status (Req 3.5).

## 4. Key flows

### 4.1 Photo capture (Req 2)
1. The user takes or picks a photo. The client resizes it to about 1568 px on the long edge as JPEG, to keep it fast and cheap.
2. `POST /extract` with the image. The function calls Claude vision with a prompt that asks for a **strict JSON** list:
   `[{ name, brand?, category, quantity?, unit?, expiry_date?, expiry_kind, suggested_location, confidence: {name, expiry_date} }]`
   The prompt handles common UK/EU date formats ("BB 03/25", "USE BY 12 DEC", day-first numerics). It returns `null` rather than guessing.
3. The client validates the JSON (zod). When `expiry_date` is missing, it applies a `ShelfLifeRule` estimate and sets `expiry_kind = 'estimated'`.
4. A draft review screen shows each item. Fields with confidence below 0.7 are highlighted. The user edits, then confirms all of them (Req 2.7).
5. The photo is discarded after extraction unless `keep_photos` is on. An optional thumbnail of about 200 px can be kept.

Failure or timeout (10 s budget) falls back to the manual form, with the photo still visible (Req 2.5).

### 4.2 Barcode scan (Req 9)
1. The scanner runs continuously on-device. Each new code opens the item sheet (`src/barcode/ScanItemSheet.tsx`) over the camera; codes seen while it is open are ignored, and the detection filter keeps the one just added from reopening while it stays in view (Req 9.6). "Add and scan next" saves the item and closes the sheet; "Skip this scan" drops it. Done or Close leaves with an "N items added" toast; nothing needs confirming because nothing is pending.
2. Lookup order: the local Dexie cache, then `UserProductOverride`, then `GET /barcode/:code`. The server checks the `products` table first, then calls Open Food Facts and caches the result.
3. If a code is not found, the app offers a photo of the front label (reusing `/extract`) or manual entry. The result is saved as a `UserProductOverride` (Req 9.3).
4. If a scanned code matches an active item, the sheet shows it ("You already have this milk, 1 L. In the Fridge, use by 12 Dec.") with **Add to it** (adds the scanned amount when the units agree, otherwise 1; keeps the earlier date) and **Keep separate** (a new batch with its own date). Until the user picks, the choice follows `sameBatch` in `src/barcode/reviewDraft.ts`: add to it when the dates are equal, both missing, or both estimates (two estimates only differ by the day they were scanned); keep separate when either date is printed and they differ. It updates as the user edits the date (Req 9.4). There is no same-day check.
5. Date: the sheet starts with the estimate for the product's category (Open Food Facts, the user's override, or `guessCategory` on the name) and location, labelled "Estimated: good until ~date". Editing the date turns it into a best-before date (Use by is one tap away); "No date", "Use estimate" and "Photo of the date" (a targeted `/extract` call that reads only the date) are offered too. Changing the name or place re-estimates until the user has set a date by hand. No Claude call is made for estimates.

### 4.3 Recipe suggestions (Req 10)
1. Opening Recipes never starts a search (Req 10.1). The client builds the compact inventory: name, category, quantity, location, days-to-expiry and whether it is expiring or opened, for active items that are not `expired` (§3; Past best before items are sent as expiring), plus the diet from settings. It asks for a **cache-only** answer (`POST /recipes` with `cache_only: true`, which reads `recipe_suggestions` by cache key and never calls Claude). A hit shows the ideas. A miss shows "Search with these": the ingredients, expiring first, each with a tick the user can clear, then "+ N more from your cupboards and spices", and a Search recipes button. Cleared items are left out of the request, so they change the cache key.
2. Pressing Search sends the full request. The search lives in an app-level store (`src/recipes/recipeSearch.ts`), not in the screen's state, so it keeps going while the user is elsewhere and the screen shows the skeleton loader and then the result when they come back (Req 10.11). If the app is closed mid-search, the edge function must still finish and write the cache, so the next visit is a hit (task 29 checks this). The server answers from its cache when the same inventory snapshot and filters were searched in the last 3 days. Otherwise it claims a rate-limit slot and asks Claude, with web search and web fetch limited to trusted recipe sites, for 5 published recipes. Claude reports each through a strict `submit_recipes` tool: title, URL, minutes, servings, ingredients matched to inventory items, and a one-line summary.
3. The server drops any recipe whose URL is not on an allowed site or did not come back from a search or fetch in that call. It derives `uses_items[]`, `missing[]`, `expiring_items[]` and `uses_expiring_count`, then ranks: expiring items used first, then fewest missing ingredients, then time. Staples (salt, pepper, oil, water) are always treated as available (Req 10.5).
4. Each card shows the source site and links to the page for the method (Req 10.9); ingredients show have / missing / staple and "use soon" (Req 10.3). Saving keeps the title, ingredients, time and link (Req 10.7).
5. "Cooked it" opens a checklist of `uses_items` with suggested quantity decreases (Req 10.6). The suggestion subtracts the recipe's amount when the units compare (g/kg, ml/L, spoons, or counts); otherwise the row starts unticked for the user to fill in. 0 left marks the item as used.

### 4.4 Daily digest (Req 5)
A cron job runs every 15 minutes and selects users whose `digest_time` falls in that window. It computes items in the expiring soon or expired state and, if there are any, sends one Web Push. The digest can include one recipe idea taken from the newest cached `/recipes` answer (Req 10.8): the cached recipe that uses the most of today's listed items, as an "Idea: title (site)" line. It is never generated for the digest; with no matching cached recipe the line is left out. Tapping the notification opens `/use-soon`, which since v0.3 shows Home (Req 5.3).

### 4.5 Households (Req 11)
1. **First sign-in**: a trigger on `auth.users` (and a one-off migration for existing users) creates a household named after the user, makes them its owner, and moves their rows into it. Someone who never shares never sees the word "household" outside Settings.
2. **Invite**: Settings → Household shows the name, the members (owner marked) and an "Invite someone" button, shown to the owner only. It calls `create_invite()`, which returns a code and the link `https://<app>/join/<code>`, and opens the phone's share sheet (`navigator.share`, with copy as the fallback). Open invites are listed with a revoke button.
3. **Join** (the joiner signs in first, usually with Google, §7): opening `/join/<code>` (or typing the code in Settings) asks a signed-out visitor to sign in first, then shows "Join <household> with <members>?" If the joiner has active items it adds "Bring my N items" (on by default) or "Leave them". Confirming calls `join_household(code, bring_items)`, which checks the code is valid and unexpired, moves the membership, re-homes the items, barcode corrections and saved recipes if asked (for a barcode both households corrected, the newer correction stays), and deletes the old household if it is now empty. Items can come along only from a household of one: someone leaving a shared household leaves its items with the others. Thumbnails are not moved; members can read any file an item in their household points to. The device syncs before joining, so its unsent items are on the server and can come along, and again right after (§5).
4. **Leave / remove**: `leave_household()` and `remove_member(user_id)` (owner only) move the person into a new household of their own with nothing in it. If the owner leaves, the longest-standing member becomes owner. A removed member's device learns on its next sync: `my_membership()` returns a different household and the name of the one they were removed from. The device clears the shared rows and then shows "You were removed from <household>". The last member can't leave (there is nothing to leave), and the owner can't remove themselves.
5. **What's per person**: settings (digest time, notifications, dietary, expiring-soon days, keep photos), push subscriptions and rate limits. Each member's digest lists the household's items at that member's time, using their own expiring-soon window. The recipe cache is keyed by household, so one person's search is reused by the others; dietary filters are part of the cache key, so different diets don't share an answer.

## 5. Offline and sync (Req 7)

- **Local-first**: the UI reads and writes only Dexie. Each write is also added to an `outbox`.
- **Sync loop**: whenever the app is online (on start, on focus, every 60 s, about a second after a local change, and when Supabase Realtime reports a write to a row the user can see), it pushes the outbox and then pulls rows with `synced_at > last_pulled_at`. `synced_at` is stamped by the server on every write; the device's own `updated_at` can't be the pull cursor, because a device that was offline pushes old `updated_at` values after other devices have already pulled past them.
- **Conflicts** (v0.1, tasks 1 to 18): last-write-wins per record using `updated_at`, enforced in Postgres: a trigger ignores an update whose `updated_at` is older than the stored row ([ADR-0002](../../docs/adr/0002-local-first-sync-with-supabase.md)).
- **Per-field merge** (v0.2, task 21, [ADR-0007](../../docs/adr/0007-shared-households-and-per-field-merge.md)): every local edit stamps the fields it changed in `field_updated_at`, and the outbox sends the row with that map. The `keep_newest_write` trigger becomes `merge_fields`: for each field, the value with the newer timestamp wins, `field_updated_at` keeps the newest stamp per field, and `updated_at` becomes the newest of them. `deleted_at` is merged like any other field. On pull, the device applies the server row and then re-applies its own fields still waiting in the outbox. Rows without a map fall back to the record-level rule. Same-field edits still keep the later one, so two concurrent quantity decreases count once (accepted for v1).
- **Merge details** (task 21, `src/db/fieldStamps.ts`, migration `…_per_field_merge.sql`): a field with no stamp counts as changed when the row was created; a row with no map at all (written before task 21) counts every field as changed at its `updated_at`, which is what the migration stamped on existing server rows without touching `synced_at`. Older app versions don't send the map, so PostgREST leaves the stored one: an update whose map is empty or unchanged falls back to last write wins per record and stamps the fields it changed. Equal stamps keep the stored value. A push where nothing wins is skipped, so `synced_at` doesn't move. Deletes are sticky against older and newer edits alike (only clearing `deleted_at` brings a row back); the other fields of a later edit still merge. `effective_expiry` is merged like any field, so a merge can combine one member's location with another's opened date; the device that pulls such a row recomputes it and, if the stored value is wrong and not newer than its inputs, pushes the fix on its next sync (stamped after the inputs, so devices on different rule versions don't keep fixing each other's value).
- **Household on the device**: local rows keep the placeholder owner `local` and carry no household. The server fills in `household_id` on insert (trigger `household_row_defaults`) and keeps it and `owner_id` ("added by") fixed on client updates, so the engine never sends a household id; it drops the server's `household_id` on pull. When the device's household changes (join, leave, removed), the engine clears the device's shared rows and pulls the new household, the same way it already handles signing in to a different account. A join with "bring my items" is done on the server, so the items come back in the next pull.
- **Sync details** (task 9, `src/sync/`): local rows keep the owner id `local`, and the engine swaps in the signed-in user's id on push and back on pull. Each pull starts a few seconds before the cursor, since a row's `synced_at` is stamped before its transaction commits; applying a row twice changes nothing. A row the server refuses as invalid is dropped from the outbox with a warning, so it can't block every later sync. Signing in to a different account than the one the device last synced with clears the device's rows first. Screens read Dexie through live queries, so pulled changes appear without a reload.
- **Photo details** (task 13, `src/photo/`): capture uses a file input (camera or library), which works in the installed iOS PWA. The photo is decoded through an `<img>` (EXIF rotation applied; Safari opens HEIC) and redrawn as a JPEG of at most 1568 px. Offline or failed reads fall back to the manual form with the photo on show; nothing is queued. Thumbnails are opt-in per save (200 px, `thumbnails/<household>/<id>-thumb.jpg` since task 20; files from before stay under `<user>/`, readable by any member whose household has an item pointing to them, so no files were moved); with `keep_photos` on the 1568 px photo is stored beside it. Uploads need sign-in and a connection, otherwise the items save without one.
- **Push details** (task 14, `src/push/`, `supabase/functions/push`, `supabase/functions/_shared/webPush.ts`): VAPID keys live only in Supabase secrets (`VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`); the deploy workflow creates them once if missing and never replaces them. The app fetches the public key from `GET /push`. Devices are saved through `save_push_subscription()`, which takes an endpoint over from a previous account on the same phone. Sending is our own RFC 8291 (aes128gcm) + RFC 8292 code on Web Crypto, because Safari rejects the older aesgcm encoding. The service worker's handlers live in `public/push-sw.js` (imported by Workbox); every push shows a notification, since iOS revokes subscriptions that don't. The offer appears on the inventory after the first item, signed in only; iPhone Safari gets Add to Home Screen guidance instead. Settings has the on/off switch, the time and a test button (`POST /push`).
- **Digest details** (task 15, `supabase/functions/digest`, migration `…_daily_digest.sql`): the `daily-digest` pg_cron job runs every 15 minutes and calls the function through pg_net with a random secret kept in `private.digest_config`; the function has JWT checks off and `due_digests()` checks the secret, so no key is copied anywhere. `due_digests()` picks users with notifications on and a device, whose `digest_time` passed less than an hour ago in their zone (yesterday's too, so 23:50 is caught after midnight), lists active items with an effective expiry up to `expiring_soon_days` ahead, and records the day in `private.digest_sends` so nobody gets two. Users with nothing to list are skipped and not recorded. The zone comes from the device: `save_push_subscription()` takes `p_time_zone`, stores it on the subscription and copies it to `settings.time_zone` without touching `updated_at`; the digest falls back to the newest device's zone, then UTC. The notification names up to five items grouped as Expired / Today / Tomorrow / Soon, with "+N more", and opens `/use-soon`.
- **Offline features**: browse, search, add, edit, and scanning known barcodes. Capture, new barcode lookups and recipes are queued or disabled, with a clear "needs connection" message.
- **Export**: CSV and JSON are generated client-side from Dexie (Req 7.4).

## 6. Search (Req 6)
A client-side search over Dexie, using a normalised lowercase name plus a prefix/trigram match (e.g. MiniSearch). It is instant and works offline. Since v0.3 it is a search field at the top of Inventory, combined with the location control; results and the plain list are always sorted by effective expiry ascending, undated items last. The separate Search screen, its status filter and its sort options are removed (Req 6.2).

## 7. Security and privacy (Req 8)
- The Claude API key exists only in Edge Function secrets and never reaches the client.
- Postgres row-level security uses `household_id = private.my_household()` on shared tables and `owner_id = auth.uid()` on personal ones (settings, push subscriptions, rate limits). `private.my_household()` is a `security definer` function that reads `household_members`, so policies don't recurse. Membership, invites and households are changed only through RPCs, never by direct writes. The `products` cache is shared and read-only to clients.
- Invite codes are random, single-household, expire after 7 days and can be revoked; `join_household()` is rate limited per user to stop code guessing.
- Images are sent to `/extract` and are not stored by us unless `keep_photos` is on. Under Anthropic's API terms, inputs are not used for training by default.
- Sign-in is passwordless: Supabase Auth emails a magic link that also carries a 6-digit code. An app installed to the iOS home screen has storage separate from Safari, so there the user types the code instead of tapping the link. Signing in is optional; without it the app stays local to one device.
- **Google sign-in** (v0.2, task 19, OQ-9): Resend's test sender only delivers to the Resend account's own address, and Lorenzo wants to stay on free tiers without a custom domain, so other people sign in with Google through Supabase Auth. The Google OAuth client's redirect URI is the Supabase callback (`https://<ref>.supabase.co/auth/v1/callback`), so the `*.vercel.app` address doesn't need verifying with Google; Supabase then returns to the site URL already on its allow list (plus `/join/*`). The app uses the redirect flow with PKCE, not a popup, which is what works in the installed iOS app. Someone who has used the email code and later uses Google with the same address keeps one account, since Supabase links identities with the same verified email. Apple sign-in is not offered (it needs a paid Apple Developer account and a key rotated every 6 months).
- Account deletion (Req 8.3): the `delete-account` edge function first runs the leave rules (ownership passes on). If the user was the household's only member, it removes the household's files through the Storage API and deletes the household, which cascades to its items, overrides, saved recipes and recipe cache. Otherwise the household and its items stay, and the user's `owner_id` on them becomes null. Then it deletes the auth user, which cascades to their personal rows. The device then clears its local database. Photos of items deleted for good (for example a household deleted because its last member joined another without bringing their items, or items someone else brought in from their own folder) are queued in `private.photo_cleanup` by a trigger on `items`; each digest run lists the ones no item still points to (`orphaned_photos()`), removes them through the Storage API and then forgets them (`forget_photos()`), so a failure is retried 15 minutes later.
- Each user has a rate limit on `/extract` and `/recipes` to cap API spend.

## 8. Cost estimate (personal use)
Roughly 5 to 10 photo extractions and 2 to 5 recipe calls a week fit comfortably on the Supabase free tier, with Claude API costs of a few pence to low pounds a month. The model ID is a config value, so it can be swapped for a cheaper model if that's accurate enough.

## 9. Testing strategy
- **Unit tests**: expiry status and effective-expiry maths, shelf-life estimates, ranking, and the date parsing helpers.
- **Extraction eval set**: about 30 real photos from the fridge, pantry and spice rack, with expected JSON. Measure name and date accuracy whenever the prompt or model changes.
- **E2E tests**: Playwright on a mobile viewport covering add manually, scan a barcode (with a mocked camera), the offline edit-then-sync flow, and the recipe "cooked it" flow.

## 10. Out of scope / later
Dark mode (the redesign is light only, [ADR-0008](../../docs/adr/0008-redesign-from-mockups-light-only.md)), a cooking-time filter for recipes, a photo paywall, several households per person, receipt capture, custom locations, recipe import from URL, a shopping list generated from recipe gaps, and native app wrappers (Capacitor) if PWA limits start to hurt.

## 11. UI design (Req 13)

The approved look is the **[Shelf Life design canvas](https://claude.ai/artifact/P6ukcJFTiwrUiDvo24SyzR)**: about 40 phone boards at 390 × 844. It is the visual source of truth for the redesign tasks (24 to 30); where a board and this section disagree on a detail, the board wins, and where a board disagrees with a requirement, the requirement wins and the board is fixed. Lorenzo edits the canvas by hand, so always read the live boards, not copies.

### 11.1 Tokens
Defined once as CSS custom properties in `src/index.css`, light only (`color-scheme: light`; the `prefers-color-scheme: dark` block is removed).

| Token | Value | Use |
|-------|-------|-----|
| `--bg` | `#f7f5ef` | App background (off-white) |
| `--surface` | `#ffffff` | Cards, rows, inputs |
| `--brand` | `#2f6b4f` | Primary buttons, hero card, active tab |
| `--brand-dark` | `#1f4a37` | Text on light chips inside green areas, pressed state |
| `--heading` | `#3d2b1f` | h1/h2 (dark brown) |
| `--text` | `#1f2a24` | Body text |
| `--muted` | `#5c6b63` | Secondary lines |
| `--caption` | `#7a6e62` | Header date caption, unticked labels |
| `--line` | `#e4e0d5` / `#efece4` | Card borders / row dividers |
| `--soon-bg` / `--soon-text` | `#fdf0cf` / `#6e4a00` | Expiring soon, Past best before |
| `--expired-bg` / `--expired-text` | `#fbe3e0` / `#8f1d14` | Expired card, Remove button |
| `--nav` / `--nav-icon` | `#1f2a24` / `#b9c6bf` | Floating bottom bar |

Type: **Plus Jakarta Sans** (400 to 800), self-hosted as woff2 in the precache so it works offline. h1 28 px / 800 / −0.02em, card titles 20 px / 800, row titles 15 to 16 px / 700, secondary 13 px. Radii: hero and section cards 22 to 26 px, rows 18 px, buttons 14 to 16 px, chips 999 px. Touch targets at least 44 px.

### 11.2 Shared components (`src/ui/`)
- **ScreenHeader**: 13 px date caption ("Tuesday, 8 December", from `src/domain/dates.ts`) over the 28 px brown h1; optional Close (X) on the right. No back chevrons. The scanner's item sheet is a bottom sheet with the product name as its title.
- **Card** and **Row**: white rounded card holding rows with dividers; the green hero variant and the red Expired variant.
- **DaysTile**: the 44 px tile on rows ("1 / day", "6 / days", "Mar / 2027", "Expired"), next to `describeExpiry`.
- **StatusChip**: amber or red pill.
- **BottomBar**: floating dark pill, 68 px, 16 px from the sides and 20 px above the safe area; Home, Inventory, + (raised off-white circle), Recipes, Settings; the active item is a green circle. Screens pad their bottom so the bar never covers the last row.
- **BottomSheet**: replaces `src/inventory/Sheet.tsx`: rounded top, drag handle, focus trapped, closes on backdrop and Escape.
- **SegmentedControl**: the 5-cell location control and the 2-tab Ideas / Saved switch.
- **Button**: primary (green), secondary (white with border), danger (red); no underlined text buttons.
- **EmptyState** and **Skeleton**.

### 11.3 Screen map
| Area | Boards | Route |
|------|--------|-------|
| Home | Main, HomeEmpty, HomeOneItem, HomeLoading, HomeOffline | `/` (and `/use-soon`, kept for old notifications) |
| Inventory | Inventory, InventoryEmpty, ItemDetail, ItemUsedUp | `/inventory` |
| Adding food | AddItem (sheet), Scanner, CameraDenied, ManualAdd, PhotoReview, PhotoEstimated, PhotoFailed; the per-scan item sheet replaced ReviewBatch, ReviewBatchLoading, ReviewNotFound, ReviewOffline, DuplicateCheck and DiscardConfirm (2026-12-12) | `/scan` (`/scan/review` now lands there), `/photo`, `/add` |
| Recipes | Recipes, RecipesStale, RecipesLoading, RecipesEmpty, RecipesOffline, RecipesSaved, CookedIt | `/recipes` |
| Settings and household | Settings, Household, Invite, DisplayName, Account, DeleteAccount, NotificationsBlocked, NotificationsIphone | `/settings`, `/settings/household`, `/settings/account`, `/settings/notifications` |
| Sign-in and join | SignIn, SignInCode, DisplayName, JoinCode, JoinConfirm, JoinBringItems, JoinCodeError | `/sign-in?next=<path>`, `/join`, `/join/<code>` |

The Search and Use soon tabs go away: search moves into Inventory (§6) and Use soon becomes Home.

### 11.4 Screenshot comparison
Every redesign task ends with a side-by-side check against its boards. A Playwright script (`e2e/screens/`, mobile-backend project, fake Supabase with fixed sample data and a fixed date of 8 December 2026) captures each screen and state the task touches at 390 × 844. The PR shows each capture next to its board, lists any difference that is deliberate (with the reason), and fixes the rest before review. The captures are for review, not pixel tests, so they don't fail CI.
