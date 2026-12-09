# 0008: Redesign from the mockup canvas, light only, in slices

- Status: Accepted
- Date: 2026-12-09

## Context
The app works end to end but still has the plain look from task 4: top tabs (Inventory, Use soon, Search, Recipes, Settings), system fonts and a dark theme that follows the phone. Over six rounds on 8 and 9 December Lorenzo approved a new design on a [design canvas](https://claude.ai/artifact/P6ukcJFTiwrUiDvo24SyzR): a Home screen, a floating bottom bar, big rounded cards, brand green on off-white with dark brown headings, and boards for empty, loading, offline, error and permission states. The old plan was a UX review of the live app (task 24) followed by fixes (task 25), but the canvas already answers what the review would have asked, and a gap report against the code ([doc](https://claude.ai/artifact/F49gtkq7YWdZQTbdTrs4AL)) lists what is missing.

The canvas has only light boards. Keeping dark mode would mean designing and testing a second palette for every board, including the brown and amber tints, which fail contrast easily on dark backgrounds.

## Decision
- The canvas is the visual source of truth for the redesign (design §11). Requirements still win over a board; a board that contradicts one gets fixed.
- **Light only** for v1: `color-scheme: light` and no `prefers-color-scheme: dark` styles. No Appearance setting.
- Tasks 24 and 25 are replaced by one spec PR and six build slices (foundations, Home, Inventory and item detail, adding food, recipes, settings with household and sign-in), each one small PR that leaves the app working, in that order.
- Foundations go first: tokens, font, shared header, cards, bottom bar and sheets, so the whole app takes the new look before any screen's layout changes.
- Each slice ends with Playwright captures of its screens at 390 × 844 against the fake backend, compared side by side with the boards in the PR (design §11.4). They are review aids, not pixel tests.

## Consequences
- People whose phone is in dark mode see a light app. Dark mode can come back later as a token swap once the light design has settled.
- The plain-style screens and the new ones live side by side for a few PRs; the slice order keeps every step usable.
- The Search and Use soon tabs disappear: search becomes a field on Inventory and Use soon becomes Home (`/use-soon` still works for notifications already sent).
- The canvas can drift from the code as Lorenzo edits it; each slice reads the live boards when it starts.
