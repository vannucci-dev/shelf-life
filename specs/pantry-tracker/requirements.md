# Requirements: Pantry Tracker

> Status: **Draft v0.5** (2026-12-12). v0.5 checks each scanned item straight after its scan, with an estimated date to start from, and keeps batches with different dates apart (9.2–9.6, 13.7). v0.2 (2026-11-26) resolved the open questions and added barcode scanning and recipe suggestions to v1. v0.3 brought shared households into v1 (Requirement 11). v0.4 (2026-12-09) follows the UI redesign: a 7-day grace after best-before dates (3.1, 3.4), a Home screen in place of "Use soon" (3.2, 5.3), a search field instead of filters and sorting (6.2), recipes that search only when asked (10.1, 10.4, 10.10), a three-way choice for items already in the inventory (9.4), and the look and navigation (Requirement 13). See "Decisions" at the end.

## Introduction

The app helps a person (or household) know what food they have across three storage locations, the **fridge**, the **pantry** and the **spice rack**, and when each item expires. Adding items must be fast, ideally by taking a photo, so that keeping the inventory up to date costs less effort than forgetting about it. The main payoff is less food waste and fewer duplicate purchases.

### Goals
- Know at a glance what is in each location.
- Get warned before things expire.
- Add items in seconds, from a photo or a barcode scan.
- Get recipe ideas that use what I have, especially what's about to expire.
- Share one inventory with the people I live with.

### Non-goals (v1)
- Meal planning calendars, nutrition tracking.
- Price tracking or grocery delivery integrations.
- Bulk-adding from receipt photos (planned after v1).

### Glossary
- **Item**: one tracked thing, e.g. "Milk, 1 L".
- **Location**: Fridge, Pantry, Spice rack and Freezer.
- **Expiry date**: the date printed on the product (use-by or best-before), or an estimate.
- **Capture**: the flow of turning a photo into one or more draft items.
- **Household**: a group of people who share one inventory. Everyone who signs in belongs to exactly one household; on their own it is a household of one.
- **Member**: a person in a household. The **owner** is the member who manages it (invites, removals, name).

---

## Requirement 1: Manage inventory items

**User story:** As a user, I want to add, edit and remove items in each location, so that the inventory reflects what I actually have.

**Acceptance criteria**
1. WHEN the user creates an item THE SYSTEM SHALL require a name and a location, and SHALL accept optional quantity, unit, expiry date, opened date and notes.
2. WHEN the user saves an item THE SYSTEM SHALL show it in its location list immediately.
3. WHEN the user edits any field of an item THE SYSTEM SHALL persist the change and update the item's expiry status.
4. WHEN the user marks an item as used up or thrown away THE SYSTEM SHALL remove it from the active inventory AND SHALL record the reason (consumed / discarded) for history.
5. WHEN the user decreases the quantity of an item to zero THE SYSTEM SHALL ask whether to mark it as used up.
6. THE SYSTEM SHALL allow moving an item between locations without re-entering it.

## Requirement 2: Capture items from a photo

**User story:** As a user, I want to take a photo of a product (or a few products) and have the app fill in the details, so that adding items is nearly effortless.

**Acceptance criteria**
1. WHEN the user takes or selects a photo THE SYSTEM SHALL extract a candidate name and, if visible, an expiry date for each product detected.
2. WHEN extraction completes THE SYSTEM SHALL present the results as editable drafts AND SHALL NOT add them to the inventory until the user confirms.
3. WHERE a field was extracted with low confidence THE SYSTEM SHALL visibly flag that field for review.
4. IF no expiry date is detected THEN THE SYSTEM SHALL offer an estimated expiry based on the product type (see Requirement 4) AND SHALL mark it as estimated.
5. IF extraction fails or no product is detected THEN THE SYSTEM SHALL let the user fall back to manual entry with the photo still attached.
6. THE SYSTEM SHALL suggest a location for each draft (e.g. dairy → fridge, spices → spice rack), which the user can change.
7. WHEN the user confirms drafts THE SYSTEM SHALL add all confirmed items in one action.
8. THE SYSTEM SHALL return extraction results within 10 seconds for a single-product photo under normal network conditions.

## Requirement 3: Expiry tracking and status

**User story:** As a user, I want to see which items are expiring soon or already expired, so that I can use them in time or throw them out.

**Acceptance criteria**
1. THE SYSTEM SHALL classify each item with an expiry date as **Fresh**, **Expiring soon** (within N days, default 3, configurable), **Past best before** or **Expired**. An item with a use-by or estimated date is Expired from the day after that date. An item with a best-before date is Past best before for the 7 days after the date and Expired from the 8th day.
2. THE SYSTEM SHALL show expiring items and expired items on the Home screen, across all locations and sorted by expiry date ascending, as two separate groups: the items to use within the expiring-soon window (with Past best before items among them) and the Expired items, each with a Remove action that records the item as thrown away (Req 1.4). The Expired group SHALL be hidden when it is empty.
3. WHEN an item is opened AND its product type has a known "use within X days after opening" rule THE SYSTEM SHALL compute the effective expiry as the earlier of the printed date and the opened-date rule.
4. THE SYSTEM SHALL distinguish use-by dates (safety) from best-before dates (quality) where the user or extraction supplies that distinction. Expiring soon and Past best before items SHALL be shown in amber and Expired items in red; a use-by item turns red the day after its date, a best-before item 7 days after.
5. Spices and long-life pantry items SHALL be allowed to have no expiry date without being flagged as incomplete.

## Requirement 4: Expiry estimates

**User story:** As a user, I want sensible default expiry estimates for items without a printed date (fresh produce, leftovers, bulk spices), so that I still get reminders.

**Acceptance criteria**
1. THE SYSTEM SHALL provide default shelf-life estimates per product category and location (e.g. "fresh herbs, fridge: 7 days").
2. WHEN an estimate is applied THE SYSTEM SHALL label the date as estimated everywhere it is shown.
3. THE SYSTEM SHALL let the user override an estimate on a single item.

## Requirement 5: Notifications

**User story:** As a user, I want to be reminded before food expires, so that I don't have to remember to check the app.

**Acceptance criteria**
1. WHEN one or more items enter the "Expiring soon" state THE SYSTEM SHALL send at most one digest notification per day listing them. In a shared household each member who has notifications on gets their own digest of the household's items, at their own time.
2. THE SYSTEM SHALL let the user choose the notification time and turn notifications off. These choices are per person, not per household.
3. WHEN the user taps a notification THE SYSTEM SHALL open the Home screen, which lists the items due soon (Req 3.2).

## Requirement 6: Find what I have

**User story:** As a user, I want to search and browse my inventory, so that I can check whether I already have something, for example while at the shop.

**Acceptance criteria**
1. WHEN the user types in search THE SYSTEM SHALL match item names across all locations, tolerating partial words and case differences.
2. THE SYSTEM SHALL offer a search field on the Inventory screen, together with the location control (All, Fridge, Freezer, Pantry, Spice rack). THE SYSTEM SHALL always list items by earliest expiry first, with undated items last, and SHALL NOT offer separate sort or status-filter controls.
3. WHEN the user searches for an item that exists in more than one entry THE SYSTEM SHALL show all entries with their quantities and expiry dates.

## Requirement 7: Data persistence and access

**User story:** As a user, I want my inventory to be saved reliably and available whenever I open the app, so that I can trust it.

**Acceptance criteria**
1. THE SYSTEM SHALL persist all inventory changes durably.
2. WHILE the device is offline THE SYSTEM SHALL allow browsing, searching and manual add/edit, AND SHALL sync changes when connectivity returns. Photo extraction, barcode lookup of new codes and recipe suggestions MAY require connectivity.
3. WHERE the user signs in on more than one device, or other members of their household use the app, THE SYSTEM SHALL sync the inventory between all of them.
4. THE SYSTEM SHALL let the user export their inventory as CSV or JSON.

## Requirement 8: Privacy

**User story:** As a user, I want my photos and data handled respectfully, so that I'm comfortable using the camera feature.

**Acceptance criteria**
1. THE SYSTEM SHALL use captured photos only for item extraction and, if the user chooses, as the item's thumbnail.
2. THE SYSTEM SHALL NOT retain the original full-size photo after extraction unless the user opts in.
3. WHEN the user deletes their account or data THE SYSTEM SHALL delete all their personal data and, if they are the only member of their household, all its items and stored photos. Items in a household that still has other members stay with that household.

## Requirement 9: Add items by barcode

**User story:** As a user, I want to scan a product's barcode, so that the name and details are filled in reliably without typing.

**Acceptance criteria**
1. WHEN the user scans a barcode THE SYSTEM SHALL look up the product and pre-fill name, brand, size/quantity, unit and category where available.
2. WHEN a barcode is scanned THE SYSTEM SHALL open the item's details straight away (name, quantity and unit, location and expiry date) for the user to check and fix, AND SHALL add the item before the next scan. The expiry date SHALL start as an estimate for that kind of food where there is one (Requirement 4), marked as an estimate, which the user can replace with the date on the pack, a photo of the date, or no date.
3. IF the barcode is not found THEN THE SYSTEM SHALL ask what it is in the same step (typed, or read from a photo of the label) AND SHALL remember the user's entry for that barcode so the next scan pre-fills it.
4. WHEN a scanned barcode matches an item already in the inventory THE SYSTEM SHALL say so in the same step and offer to add it to that item (increasing its quantity) or keep it as a separate batch with its own expiry date. THE SYSTEM SHALL pre-select adding to it only when the two dates belong together (the same date, both without a date, or both estimates), and keeping it separate when either date is from the pack and they differ. Adding to an item SHALL keep the earlier of the two dates.
5. WHILE the device is offline THE SYSTEM SHALL resolve barcodes the user has scanned before from local data, AND SHALL let the user add an unknown one under a stand-in name that is replaced once it can be looked up.
6. WHEN the user scans several barcodes in a row THE SYSTEM SHALL handle them one at a time as above, so nothing is left to complete after the last scan, AND SHALL not open the same code again while it stays in view.

## Requirement 10: Recipe suggestions

**User story:** As a user, I want recipe ideas based on what I have, so that I use food before it expires and cook without an extra shop.

**Acceptance criteria**
1. WHEN the user opens Recipes AND a cached search matches the current inventory THE SYSTEM SHALL show those suggestions. OTHERWISE THE SYSTEM SHALL show the ingredients it would search with (expiring items first, each of which the user can leave out) and a Search button, AND SHALL start a new search only when the user presses it. THE SYSTEM SHALL never start a recipe search on its own.
2. THE SYSTEM SHALL rank suggestions to favour recipes that use items which are Expiring soon or opened.
3. FOR each suggestion THE SYSTEM SHALL show which ingredients the user has, which are missing, and which inventory items are close to expiry.
4. THE SYSTEM SHALL steer suggestions by the user's dietary preferences from Settings (e.g. vegetarian). A cooking-time filter and an "only what I have" switch are not offered in v1; missing ingredients are shown on each card instead (Req 10.3).
5. THE SYSTEM SHALL treat common staples (salt, oil, water) as available without requiring them in the inventory, and SHALL use the spice rack contents when choosing recipes.
6. WHEN the user marks a recipe as cooked THE SYSTEM SHALL offer to decrease or remove the ingredients used from the inventory.
7. THE SYSTEM SHALL let the user save favourite recipes.
8. WHEN the "Use soon" digest (Requirement 5) lists items THE SYSTEM SHALL include one recipe idea that uses them, if one is available.
9. THE SYSTEM SHALL suggest only recipes published on a recipe source (such as a cooking website), and SHALL show and link to that source for each one. It SHALL NOT present recipes written by AI.
10. THE SYSTEM SHALL NOT use Expired items (Req 3.1) in recipe searches or count them as ingredients the user has.
11. WHILE a search is running THE SYSTEM SHALL show a loading state, AND SHALL keep the search going if the user leaves the Recipes screen, showing the result when they come back.

## Requirement 11: Shared households

**User story:** As a user who lives with other people, I want us to share one inventory, so that everyone sees what we have, adds what they buy, and gets reminded before it goes off.

**Acceptance criteria**
1. WHEN a user signs in for the first time THE SYSTEM SHALL put them in a new household of their own, so that nothing changes for someone who never shares.
2. WHEN the owner asks to invite someone THE SYSTEM SHALL create an invite link and a short code that can be shared from the phone (share sheet or copy), valid for 7 days, and SHALL let the owner revoke it.
3. WHEN a signed-in user opens a valid invite link or enters a valid code THE SYSTEM SHALL show the household's name and members and ask them to confirm before joining.
4. WHEN a user who already has items joins a household THE SYSTEM SHALL ask whether to bring those items into the household or leave them behind (left-behind items are deleted with the old household once it has no members).
5. A user SHALL belong to one household at a time. WHEN a member leaves THE SYSTEM SHALL keep the household's items with the household AND SHALL give the leaver a new empty household of their own.
6. THE SYSTEM SHALL give every member the same rights over the inventory: add, edit, move, finish and delete items, barcode corrections and saved recipes.
7. ONLY the owner SHALL be able to rename the household, create or revoke invites and remove members. WHEN the owner leaves or deletes their account THE SYSTEM SHALL make the longest-standing remaining member the owner.
8. THE SYSTEM SHALL share items, barcode corrections, saved recipes and cached recipe suggestions across the household, AND SHALL keep notification settings, dietary preferences, the "expiring soon" window and the keep-photos choice per person.
9. WHEN two members change different fields of the same item before syncing (for example one moves it, the other changes the quantity) THE SYSTEM SHALL keep both changes. WHEN they change the same field THE SYSTEM SHALL keep the later change.
10. WHILE a member is offline THE SYSTEM SHALL let them browse and edit the household inventory as in Requirement 7.2, and SHALL merge their changes on reconnect as in 11.9.
11. THE SYSTEM SHALL show the household's name and members in Settings.
12. WHEN a member is removed THE SYSTEM SHALL tell them on their next sync, clear the household's items from their devices, and give them a new empty household of their own.
13. WHILE the household has two or more members THE SYSTEM SHALL show who added each item, including on items synced from other members' devices.
14. THE SYSTEM SHALL let each member set the display name other members see. Until they do, the name from their Google account is used, else the part of their email before the @.

## Requirement 12: Sign in with Google

**User story:** As someone invited to a household, I want to sign in with my Google account, so that I can join without waiting for an email.

**Acceptance criteria**
1. THE SYSTEM SHALL offer "Continue with Google" on the sign-in screen, alongside the existing email code.
2. WHEN the user signs in with Google from an invite link THE SYSTEM SHALL return them to that invite after sign-in.
3. THE SYSTEM SHALL complete Google sign-in inside the installed home-screen app on iPhone and Android, not only in the browser.
4. WHEN a user signs in with Google using the same email address they used with the email code THE SYSTEM SHALL treat it as the same account.

## Requirement 13: Look and navigation

**User story:** As a user, I want the app to look calm and consistent and to get me to the main jobs in one tap, so that checking and adding food feels quick.

**Acceptance criteria**
1. THE SYSTEM SHALL follow the approved mockups ([design canvas](https://claude.ai/artifact/P6ukcJFTiwrUiDvo24SyzR), design §11): brand green, off-white background, dark brown headings and the Plus Jakarta Sans typeface.
2. THE SYSTEM SHALL use a light theme only in v1, whatever the device's dark-mode setting.
3. THE SYSTEM SHALL provide a floating bottom bar with Home, Inventory, Add (+), Recipes and Settings on every main screen. Add SHALL open a choice of barcode scan (the main way to add), photo and manual entry.
4. THE SYSTEM SHALL show the same header on every screen: a small caption with today's date above the screen's title, with Close on the right where a screen can be closed.
5. WHILE the inventory has fewer than 5 items, and until it first reaches 5, THE SYSTEM SHALL show an onboarding card on Home with the number of items added so far.
6. THE SYSTEM SHALL give every main screen an empty state that says what to do next, and SHALL show loading, offline and error states for the screens and flows that need them.
7. ~~WHEN the user closes the batch review screen with scanned items in it THE SYSTEM SHALL ask before discarding them.~~ Removed in v0.5: every scan is added as it is checked (Req 9.2), so there is no batch to lose.

---

## Decisions

| # | Question | Decision |
|---|----------|----------|
| OQ-1 | Platform | **PWA** (installable web app), mobile-first. |
| OQ-2 | Single user or household | v0.2: single user. **v0.3 (2026-12-07): shared households in v1** (Requirement 11), one household per person, joined by invite link or code, owner plus equal members, per-field merge ([ADR-0007](../../docs/adr/0007-shared-households-and-per-field-merge.md)). |
| OQ-3 | Offline | **Browse/search/edit offline**; photo extraction, barcode lookup of new codes and recipes need a connection. |
| OQ-4 | Photo extraction | **Cloud vision model** (Claude). |
| OQ-5 | Locations | **Fridge, Freezer, Pantry, Spice rack**; custom locations later. |
| OQ-6 | Barcodes | **In v1** (Requirement 9). |
| OQ-7 | Receipts | After v1. |
| OQ-8 | Audience | **Personal use** first. |
| new | Recipes | **In v1** (Requirement 10). |
| OQ-9 | How other household members sign in | **Google sign-in** (2026-12-07, Requirement 12). Sign-in emails come from Resend's test sender, which only reaches the Resend account's own address, and Lorenzo prefers free tiers with no custom domain over verifying a sending domain. Apple sign-in left out because it needs a paid Apple Developer account. |
| new | Best-before grace | **7 days** (2026-12-09). Past a best-before date an item shows "Past best before" in amber and turns red / Expired 7 days later; use-by items are red the day after their date. Expired items are kept out of recipes. |
| new | Search, sort, filters | **One search field on Inventory, always sorted by earliest expiry** (2026-12-09). No Search tab, sort control, status filter or cooking-time filter in v1. |
| new | Recipe searches | **Only when the user presses Search** (2026-12-09). A stale cache shows the ingredients to search with instead of starting a paid search. |
| new | Already-scanned items | **Add to the one I have / keep separate / remove scan**, as a bottom sheet on Check your items (2026-12-09). No same-day duplicate warning. **Replaced 2026-12-12** (Req 9.4): the choice is in the item sheet after each scan, and the default follows the dates, so the same product with a different pack date becomes its own batch instead of having its quantity summed. Batches show as separate rows, soonest first (Req 6.3). |
| new | Checking scans | **One at a time, right after each scan** (2026-12-12, Lorenzo): name, quantity, place and date are checked before the next scan, with the date pre-filled as an estimate. Replaces the batch review screen (Check your items). Estimates come from the shelf-life rules, not Claude, so they are free and work offline. |
| new | Theme | **Light only** in v1 (2026-12-09); dark mode later. See [ADR-0008](../../docs/adr/0008-redesign-from-mockups-light-only.md). |
