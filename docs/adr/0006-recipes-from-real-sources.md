# 0006: Suggest real recipes from cooking sites, with their source

- Status: Accepted (supersedes [0005](0005-recipes-generated-by-claude.md))
- Date: 2026-12-07

## Context
ADR-0005 had Claude write recipes itself. Lorenzo wants recipes that someone has actually published and tested, with the source shown, not recipes invented by a model. Suggestions should still use what's in the inventory, put expiring items first and honour the time, diet and "only what I have" filters. Recipe database APIs (Spoonacular, Edamam, TheMealDB) need another account or have small catalogues, match ingredient names poorly and don't know about expiry dates.

## Decision
The `/recipes` edge function sends the compact inventory (names, quantities, days to expiry, opened) and the filters to Claude with the server-side **web search** and **web fetch** tools, limited to a list of trusted recipe sites (Jamie Oliver, olive, delicious., Great British Chefs, Love Food Hate Waste, RecipeTin Eats, and others, in `recipes.ts`). Claude finds five published recipes, reads their pages, and reports each through a strict `submit_recipes` tool: title, URL, time, servings, the page's ingredient list matched to inventory item ids, and a one-line summary in its own words.

The server keeps a recipe only if its URL is on an allowed site **and** came back from a search or a page fetch in that same call, so a made-up recipe or link can't get through. It then works out have / missing / staple / expiring itself and ranks deterministically: expiring items used first, then fewest missing ingredients, then cooking time.

The app shows the site's name and links to the page; the method is read there. We don't copy the method into the app.

## Consequences
- Every suggestion is a real recipe with a visible source. Saved favourites keep the link (`source = 'url'`).
- A search takes longer than generating (often 30 to 90 seconds) and costs more per call (search fees plus the page text Claude reads). The answer is cached per inventory snapshot and filter set for up to 3 days, so repeat visits are instant and free, and the rate limit is lower (6 an hour, 20 a day).
- Matching ingredients to inventory items is still Claude's judgement and can occasionally be off; the user sees which ingredients count as "have".
- Only sites that allow Anthropic's crawler can be used: the API refuses a request whose list names a site that blocks it. BBC Good Food, BBC Food, The Guardian, Allrecipes, Serious Eats and Simply Recipes do, so they were taken off on 2026-12-07. If another site starts blocking, the function drops it, logs a warning and asks again.
- The site list is easy to change in one place. The digest (task 17) reuses the newest cached answer.
