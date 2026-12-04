# Photo extraction eval

Checks how well the `extract` edge function reads real photos, so a change to the prompt or the model can be compared before it ships (task 12, ADR-0003). It runs the same prompt, schema and Claude call as the function, straight against the Claude API.

```sh
ANTHROPIC_API_KEY=sk-ant-... npm run eval:extract
npm run eval:extract -- --model claude-sonnet-5-5   # try another model
npm run eval:extract -- --only fridge               # photos whose name contains "fridge"
```

Each photo is one paid API call. The report lists every photo, then:

- **Name recall**: the share of expected products the model found.
- **Name precision**: the share of listed products that were expected.
- **Date accuracy**: the share of expected dates read exactly (a missed product counts as a missed date).
- **Latency**: p50 and p90. The app gives up after 10 s, and so does the eval.

Full results go to `eval/results/` (not committed).

## Adding photos

Put photos in `eval/photos/`, about 30 to start: fridge shelves, single products, spice jars, freezer bags, and close-ups of printed dates (embossed, dot-matrix, "BB 03/27", "USE BY 12 DEC"). Shrink them first to about 1568 px on the long edge, as the app does (on a Mac: `sips -Z 1568 *.jpg`). Check nothing personal is in shot before committing them.

Beside each `name.jpg`, add `name.json` with what a careful person would read from it.

A photo of several products:

```json
{
  "mode": "items",
  "today": "2026-12-04",
  "items": [
    { "name": "Semi-skimmed milk", "expiry_date": "2026-12-09" },
    { "name": "Cheddar", "expiry_date": null }
  ]
}
```

A close-up of a date, for the barcode flow's "Snap the date":

```json
{ "mode": "date", "today": "2026-12-04", "expiry_date": "2027-03-31" }
```

- `today` is the day the photo was taken. It matters for dates printed without a year. Leave it out to use the current date.
- `expiry_date` is ISO (`yyyy-mm-dd`), or `null` when no date can be read. A month-only date ("BBE 03/27") is the last day of that month.
- Names are matched loosely ("Milk" matches "Semi-skimmed milk"), so write what you'd put on a list.
