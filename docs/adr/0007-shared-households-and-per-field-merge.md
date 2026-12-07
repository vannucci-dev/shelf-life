# 0007: Shared households, with per-field merge

- Status: Accepted (amends [0002](0002-local-first-sync-with-supabase.md))
- Date: 2026-12-07

## Context
Households were planned for after v1. Lorenzo moved them into v1 (Requirement 11): people who live together share one inventory, join by an invite link or code, and keep their own notification and diet settings. The v1 model was built "household-ready": every row has an `owner_id`, and the design said switching that to a household id would be the only change. That isn't quite true, for three reasons:

- `owner_id` cascades on account deletion, so a member deleting their account would delete items the rest of the household still uses.
- Sync is last-write-wins per **record** (ADR-0002). With several people editing, one person moving the milk to the freezer while another lowers its quantity would lose one of the two changes.
- Settings, the digest, the recipe cache and storage paths are all keyed by user.

Options considered for conflicts: keep record-level last-write-wins (simple, but loses edits that don't really conflict); a CRDT library such as Automerge or Yjs (handles everything, but replaces the Dexie + Postgres row model and the sync engine we have); per-field last-write-wins (each field keeps its own timestamp and the newest value per field wins).

## Decision
**Every inventory belongs to a household.** New tables `households` (id, name) and `household_members` (household id, user id, role `owner` or `member`, joined at), with a unique user id so a person is in one household at a time. Each user gets a household of their own on first sign-in, and a migration creates one for every existing user and moves their rows into it. Shared tables (`items`, `user_product_overrides`, `saved_recipes`, `recipe_suggestions`) get a `household_id`; row-level security checks membership through a `security definer` helper (`household_id = private.my_household()`). `owner_id` is kept as "added by", nullable and set to null when that user is deleted, instead of cascading. Deleting a household cascades its rows. Settings stay per user.

**Joining** happens through `household_invites` (code, household, created by, expires at, revoked at) and two RPCs: `create_invite()` for the owner, and `join_household(code, bring_items)`, which checks the code, moves the caller's membership, optionally re-homes their items, and deletes their old household if nobody is left in it. `leave_household()` and `remove_member()` follow the same rules: the leaver always ends up in a fresh household of their own, and ownership passes to the longest-standing member when the owner goes. Links look like `/join/<code>`; codes are 6 characters from an alphabet without look-alikes (no 0/O, 1/I).

**Conflicts are merged per field.** Each synced row gets a `field_updated_at jsonb` map (field name to device timestamp). A local edit stamps only the fields it changed, and the outbox sends the row with its map. A Postgres trigger on update merges field by field: for each field, the value with the newer timestamp wins, and `updated_at` becomes the newest of all fields. On pull, the device applies the server row and re-applies any of its own fields that are still waiting in the outbox. Soft deletes are a field too (`deleted_at`), so a delete wins only over older edits. Rows without a map (old clients) fall back to the record-level rule.

**Storage** moves to one folder per household (`thumbnails/<household id>/…`), with policies checking membership. Existing files are copied across by the migration task.

## Consequences
- A household of one behaves exactly as today, so nothing changes for anyone who never shares.
- Two people changing different fields of the same item both keep their change. Two people changing the **same** field still lose one edit, which matters most for quantity: two people each using one of three eggs while offline end with two, not one. That is acceptable for v1; quantity deltas (sending "-1" instead of "2") can be added later if it bites.
- No new libraries; the change stays inside the existing sync engine, triggers and RLS. The cost is a JSON map on every row and a more involved trigger, both covered by tests with two simulated members.
- Every RLS policy, the digest, the recipe cache, account deletion and storage paths change in one coordinated migration, so it is split into small tasks (20 to 23) and tested against plain Postgres in CI before it deploys.
- Rate limits on `/extract` and `/recipes` stay per person, so a bigger household gets more calls; fine at personal scale.
- Other members have to be able to sign in. Email codes can't reach them from Resend's test sender, so Google sign-in (task 19) comes first; Apple is left out because it needs a paid developer account.
- One household per person keeps the UI simple (no household switcher). Supporting several later means adding a "current household" choice; the tables already allow it if the unique constraint is dropped.
