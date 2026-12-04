/**
 * The Claude API call behind photo extraction (ADR-0003). Shared by the edge
 * function and the eval script, so both run exactly the same request.
 */
import Anthropic from '@anthropic-ai/sdk';
import { ExtractTimeoutError, type ModelReply, type ModelRequest } from './extract.ts';

/** The default model. Override with the EXTRACT_MODEL secret, no code change needed. */
export const DEFAULT_MODEL = 'claude-opus-5-5';

/** Design §4.1: the whole extraction has a 10 s budget, after which the app falls back to the form. */
export const TIMEOUT_MS = 10_000;

/**
 * Models that accept server-side fallbacks: if a safety classifier declines a
 * photo, the API retries it on another model within the same call.
 */
function supportsServerFallback(model: string): boolean {
  return /^claude-(opus-5|fable-5|sonnet-5-5)/.test(model);
}

export function createClaudeCaller(
  client: Anthropic,
  model: string = DEFAULT_MODEL,
  timeoutMs: number = TIMEOUT_MS,
) {
  return async function callModel(request: ModelRequest): Promise<ModelReply> {
    try {
      const response = await client.beta.messages.create(
        {
          model,
          max_tokens: 8000,
          // Reading labels doesn't need deep thought, and the 10 s budget matters more.
          output_config: {
            effort: 'low',
            format: { type: 'json_schema', schema: request.schema },
          },
          ...(supportsServerFallback(model)
            ? { betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default' as const }
            : {}),
          system: request.system,
          messages: [
            {
              role: 'user',
              content: [
                {
                  type: 'image',
                  source: { type: 'base64', media_type: request.mediaType, data: request.image },
                },
                { type: 'text', text: request.text },
              ],
            },
          ],
        },
        // No retries: a second attempt would blow the time budget. The app offers a retry.
        { timeout: timeoutMs, maxRetries: 0 },
      );
      const text = response.content
        .flatMap((block) => (block.type === 'text' ? [block.text] : []))
        .join('');
      return { stopReason: response.stop_reason, text, model: response.model };
    } catch (e) {
      if (e instanceof Anthropic.APIConnectionTimeoutError) throw new ExtractTimeoutError();
      throw e;
    }
  };
}
