/**
 * The Claude API call behind recipe suggestions (ADR-0006): Claude searches
 * and reads recipe pages with the server-side web tools, then hands back its
 * answer through a strict custom tool.
 */
import Anthropic from '@anthropic-ai/sdk';
import {
  ALLOWED_DOMAINS,
  normaliseUrl,
  RecipesTimeoutError,
  SUBMIT_TOOL,
  SUBMIT_TOOL_SCHEMA,
  type ModelReply,
  type ModelRequest,
} from './recipes.ts';

/**
 * The default model. Sonnet 5.5 rather than Opus, for speed: finding everyday
 * recipes is mostly searching and reading (Lorenzo's choice, 2026-12-10).
 * Override with the RECIPES_MODEL secret, no code change needed.
 */
export const DEFAULT_MODEL = 'claude-sonnet-5-5';

/**
 * The whole search, across any paused turns. Supabase stops an edge function
 * at 150 s, so this leaves room to reply. A repeat visit is served from the cache.
 */
export const TIMEOUT_MS = 120_000;

/** Searches and page reads per suggestion: enough for five recipes, and a cap on cost. */
export const MAX_SEARCHES = 5;
export const MAX_FETCHES = 6;
/** A recipe page's ingredient list is near the top; this keeps long pages cheap. */
export const MAX_FETCH_TOKENS = 8000;

/** `pause_turn` resumes allowed before we give up. */
const MAX_RESUMES = 3;

/** Models that accept server-side fallbacks when a safety classifier declines a request. */
function supportsServerFallback(model: string): boolean {
  return /^claude-(opus-5|fable-5|sonnet-5-5)/.test(model);
}

/** How many times one call may drop newly blocked sites and try again. */
const MAX_DOMAIN_RETRIES = 2;

/**
 * The sites named in the API's "not accessible to our user agent" refusal, or
 * an empty list for any other error. Those sites block Anthropic's crawler.
 */
export function blockedDomainsIn(error: unknown): string[] {
  if (!(error instanceof Anthropic.BadRequestError)) return [];
  const match = /not accessible to our user agent: \[([^\]]*)\]/.exec(error.message);
  if (!match) return [];
  return [...match[1]!.matchAll(/'([^']+)'|"([^"]+)"/g)].map((m) => (m[1] ?? m[2])!.toLowerCase());
}

const RESULT_TYPES = new Set(['web_search_tool_result', 'web_fetch_tool_result']);

/** Adds every `url` inside search and fetch result blocks to `into`, normalised. */
export function collectResultUrls(content: readonly unknown[], into: Set<string>): void {
  const walk = (value: unknown) => {
    if (Array.isArray(value)) {
      value.forEach(walk);
    } else if (value && typeof value === 'object') {
      for (const [key, inner] of Object.entries(value)) {
        if (key === 'url' && typeof inner === 'string') {
          const normalised = normaliseUrl(inner);
          if (normalised) into.add(normalised);
        } else {
          walk(inner);
        }
      }
    }
  };
  for (const block of content) {
    if (
      block &&
      typeof block === 'object' &&
      RESULT_TYPES.has((block as { type?: string }).type!)
    ) {
      walk(block);
    }
  }
}

export function createClaudeCaller(
  client: Anthropic,
  model: string = DEFAULT_MODEL,
  timeoutMs: number = TIMEOUT_MS,
) {
  // Sites the API refused because they block Anthropic's crawler. Kept while
  // the function stays warm, so later calls skip them straight away.
  const blocked = new Set<string>();

  return async function callModel(request: ModelRequest): Promise<ModelReply> {
    const deadline = Date.now() + timeoutMs;
    let domainRetries = 0;
    const messages: Anthropic.Beta.BetaMessageParam[] = [{ role: 'user', content: request.text }];
    const seenUrls = new Set<string>();
    let container: string | undefined;
    let answeredBy = model;
    // Where the time goes, for the function logs: model calls, searches and page reads.
    const started = Date.now();
    const stats = { calls: 0, searches: 0, fetches: 0 };
    const logStats = (outcome: string) =>
      console.log(
        `recipes: ${outcome} in ${((Date.now() - started) / 1000).toFixed(1)} s, ` +
          `${stats.calls} model calls, ${stats.searches} searches, ${stats.fetches} page reads`,
      );

    try {
      for (let attempt = 0; attempt <= MAX_RESUMES; attempt++) {
        const remaining = deadline - Date.now();
        if (remaining <= 1000) throw new RecipesTimeoutError();
        const domains = ALLOWED_DOMAINS.filter((d) => !blocked.has(d));
        if (domains.length === 0) throw new Error('Every recipe site blocks the web tools');
        let response: Anthropic.Beta.BetaMessage;
        try {
          response = await client.beta.messages.create(
            {
              model,
              max_tokens: 16000,
              // Finding everyday recipes doesn't need deep thought; speed and cost matter more.
              output_config: { effort: 'low' },
              ...(supportsServerFallback(model)
                ? { betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default' as const }
                : {}),
              ...(container ? { container } : {}),
              system: request.system,
              tools: [
                {
                  type: 'web_search_20260318',
                  name: 'web_search',
                  max_uses: MAX_SEARCHES,
                  allowed_domains: domains,
                  user_location: { type: 'approximate', country: 'GB', timezone: 'Europe/London' },
                },
                {
                  type: 'web_fetch_20260318',
                  name: 'web_fetch',
                  max_uses: MAX_FETCHES,
                  allowed_domains: domains,
                  max_content_tokens: MAX_FETCH_TOKENS,
                },
                {
                  name: SUBMIT_TOOL,
                  description:
                    'Report the recipes you found. Call it once, at the end, with every recipe.',
                  strict: true,
                  input_schema:
                    SUBMIT_TOOL_SCHEMA as unknown as Anthropic.Beta.BetaTool.InputSchema,
                },
              ],
              messages,
            },
            // No retries: a second attempt would double the wait. The app offers a retry.
            { timeout: remaining, maxRetries: 0 },
          );
        } catch (e) {
          const refused = blockedDomainsIn(e).filter((d) => !blocked.has(d));
          if (refused.length === 0 || domainRetries >= MAX_DOMAIN_RETRIES) throw e;
          // The API refuses the whole request when a listed site blocks its crawler:
          // drop those sites and ask again. Worth pruning them from RECIPE_SITES.
          console.warn('recipes: dropping sites that block the web tools', refused);
          refused.forEach((d) => blocked.add(d));
          domainRetries++;
          attempt--;
          continue;
        }
        answeredBy = response.model;
        stats.calls++;
        stats.searches += response.usage?.server_tool_use?.web_search_requests ?? 0;
        stats.fetches += response.usage?.server_tool_use?.web_fetch_requests ?? 0;
        if (response.container?.id) container = response.container.id;
        collectResultUrls(response.content, seenUrls);

        const submit = response.content.find(
          (block): block is Anthropic.Beta.BetaToolUseBlock =>
            block.type === 'tool_use' && block.name === SUBMIT_TOOL,
        );
        if (submit) {
          logStats('answered');
          return {
            answer: submit.input,
            seenUrls,
            stopReason: response.stop_reason,
            model: answeredBy,
          };
        }
        if (response.stop_reason !== 'pause_turn') {
          logStats(`stopped (${response.stop_reason})`);
          return { answer: null, seenUrls, stopReason: response.stop_reason, model: answeredBy };
        }
        // The server-side search loop paused: send its turn back unchanged to resume it.
        messages.push({ role: 'assistant', content: response.content });
      }
      logStats('gave up after resuming');
      return { answer: null, seenUrls, stopReason: 'pause_turn', model: answeredBy };
    } catch (e) {
      logStats('failed');
      if (e instanceof Anthropic.APIConnectionTimeoutError) throw new RecipesTimeoutError();
      throw e;
    }
  };
}
