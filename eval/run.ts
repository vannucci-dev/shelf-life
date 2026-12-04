/**
 * Photo extraction eval (task 12, ADR-0003). Runs every photo in eval/photos
 * through the same prompt, schema and model call as the edge function, and
 * reports how well names and dates were read.
 *
 *   ANTHROPIC_API_KEY=... npm run eval:extract
 *   npm run eval:extract -- --model claude-sonnet-5-5 --only fridge
 *
 * Each `<photo>.jpg` (or .png / .webp) needs a `<photo>.json` beside it; see
 * eval/README.md. Every photo is one paid API call.
 */
import Anthropic from '@anthropic-ai/sdk';
import { readdir, readFile, mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { createClaudeCaller, DEFAULT_MODEL } from '../supabase/functions/extract/claude.ts';
import { parseRequest, runExtraction } from '../supabase/functions/extract/extract.ts';
import { scoreDate, scoreItems, totals, type Expected, type PhotoScore } from './score.ts';

const here = path.dirname(fileURLToPath(import.meta.url));
const photosDir = path.join(here, 'photos');

const { values: args } = parseArgs({
  options: {
    model: { type: 'string', default: process.env.EXTRACT_MODEL || DEFAULT_MODEL },
    only: { type: 'string' },
    concurrency: { type: 'string', default: '3' },
    // The edge function's 10 s budget, so the eval sees the same timeouts the app does.
    timeout: { type: 'string', default: '10000' },
  },
});

const pct = (n: number) => `${(n * 100).toFixed(0)}%`;

interface PhotoResult {
  photo: string;
  ms: number;
  status: string;
  score: PhotoScore | null;
}

async function main() {
  const files = (await readdir(photosDir))
    .filter((f) => /\.(jpe?g|png|webp)$/i.test(f))
    .filter((f) => !args.only || f.includes(args.only))
    .sort();
  if (files.length === 0) {
    console.log(`No photos in ${path.relative(process.cwd(), photosDir)}. See eval/README.md.`);
    return;
  }
  if (!process.env.ANTHROPIC_API_KEY && !process.env.ANTHROPIC_AUTH_TOKEN) {
    console.log('Note: ANTHROPIC_API_KEY is not set; using any `ant auth login` profile.');
  }

  const callModel = createClaudeCaller(new Anthropic(), args.model, Number(args.timeout));
  const today = new Date().toISOString().slice(0, 10);
  console.log(`Model ${args.model}, ${files.length} photo(s)\n`);

  const expected: Expected[] = [];
  for (const file of files) {
    const jsonPath = path.join(photosDir, file.replace(/\.[^.]+$/, '.json'));
    try {
      expected.push(JSON.parse(await readFile(jsonPath, 'utf8')) as Expected);
    } catch (e) {
      throw new Error(`${path.basename(jsonPath)} is missing or not valid JSON`, { cause: e });
    }
  }

  const results: PhotoResult[] = new Array(files.length);
  let next = 0;
  async function worker() {
    while (next < files.length) {
      const i = next++;
      const file = files[i]!;
      const want = expected[i]!;
      const image = (await readFile(path.join(photosDir, file))).toString('base64');
      const request = parseRequest({ mode: want.mode, image });
      if (!request.ok) {
        results[i] = { photo: file, ms: 0, status: request.error, score: null };
        continue;
      }
      const started = performance.now();
      const result = await runExtraction(callModel, request.input, want.today ?? today);
      const ms = Math.round(performance.now() - started);
      let score: PhotoScore | null = null;
      if (result.status === 'ok' && result.mode === 'items' && want.mode === 'items') {
        score = scoreItems(want.items, result.items);
      } else if (result.status === 'ok' && result.mode === 'date' && want.mode === 'date') {
        score = scoreDate(want.expiry_date, result.date.expiry_date);
      }
      results[i] = { photo: file, ms, status: result.status, score };
      const summary = score
        ? want.mode === 'items'
          ? `names ${score.namesFound}/${score.namesExpected}, dates ${score.datesCorrect}/${want.items.length}`
          : score.datesCorrect
            ? 'date ok'
            : 'date wrong'
        : result.status;
      console.log(`${file.padEnd(32)} ${String(ms).padStart(6)} ms  ${summary}`);
      for (const miss of score?.misses ?? []) console.log(`${' '.repeat(43)}- ${miss}`);
    }
  }
  await Promise.all(Array.from({ length: Math.max(1, Number(args.concurrency)) }, worker));

  const t = totals(
    results.map((r) => r.score),
    expected,
  );
  const times = results
    .map((r) => r.ms)
    .filter((ms) => ms > 0)
    .sort((a, b) => a - b);
  const p50 = times[Math.floor(times.length / 2)] ?? 0;
  const p90 = times[Math.min(times.length - 1, Math.floor(times.length * 0.9))] ?? 0;
  console.log(`
Photos          ${t.photos} (${t.failed} failed)
Name recall     ${pct(t.nameRecall)}   (expected items found)
Name precision  ${pct(t.namePrecision)}   (listed items that were expected)
Date accuracy   ${pct(t.dateAccuracy)}   (expected dates read exactly)
Latency         p50 ${p50} ms, p90 ${p90} ms`);

  const outDir = path.join(here, 'results');
  await mkdir(outDir, { recursive: true });
  const out = path.join(outDir, `${new Date().toISOString().replace(/[:.]/g, '-')}.json`);
  await writeFile(out, JSON.stringify({ model: args.model, totals: t, results }, null, 2));
  console.log(`\nDetails: ${path.relative(process.cwd(), out)}`);
}

main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
