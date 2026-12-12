# 0009: Read printed dates on the phone first, Claude only as a fallback

- Status: Accepted (narrows [0003](0003-claude-vision-for-extraction.md) for date photos)
- Date: 2026-12-12

## Context
ADR-0003 sends every photo to Claude. For "Photo of the date" (scan sheet, and the date sheet in photo review) the photo is a close-up of a short printed line such as "BEST BEFORE 14 MAR 2027", which ordinary OCR can usually read. Lorenzo asked for text to be read without an API call where possible, since each Claude call costs tokens. iPhone Safari has no built-in text recognition API for web apps (the Shape Detection `TextDetector` isn't shipped there).

## Decision
Date photos are read on the device with **Tesseract.js** (WebAssembly, LSTM-only engine, the compact `best_int` English model). `src/ocr/parseDate.ts` finds the expiry date in the text with the same rules Claude is given (labels, month-year means end of month, day-month takes the nearest year, UK day-first order, display until / sell by / packing dates ignored, common OCR digit mix-ups fixed) and scores how sure it is.

- Confidence at least 0.7 (`LOW_CONFIDENCE`): the date is filled in, marked as read on this device, and Claude is not called. "Try harder with AI" sends the same photo to Claude.
- Otherwise the photo goes to `/extract` as before. If Claude can't be reached, an unsure phone reading is still offered, flagged for checking.

Tesseract's files are served from our own origin (`/ocr/<version>/`, copied by a Vite plugin), load only on the first date photo, are not in the precache, and are kept by the service worker (scripts) and IndexedDB (model) afterwards.

Product names ("Photo of label", whole-shelf photos) still need Claude: OCR gives words, not "what is this product".

## Consequences
- Clear printed dates cost nothing, work offline and signed out.
- First use downloads about 4 MB of engine (one of three builds, by the phone's SIMD support) plus 3 MB of model.
- Dot-matrix, embossed, curved, tilted or glary prints often fail on the phone; those fall back to Claude, so they cost what they did before. A wrong but confident phone read is possible, so the date stays editable and the message asks the user to check it.
