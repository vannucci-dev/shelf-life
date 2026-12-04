import Anthropic from '@anthropic-ai/sdk';
import { describe, expect, it, vi } from 'vitest';
import { createClaudeCaller } from './claude';
import { ExtractTimeoutError, type ModelRequest } from './extract';

const request: ModelRequest = {
  system: 'Read the photo.',
  schema: { type: 'object' },
  image: '/9j/AAAA',
  mediaType: 'image/jpeg',
  text: 'Today is 2026-12-04.',
};

function fakeClient(create: (...args: unknown[]) => Promise<unknown>) {
  return { beta: { messages: { create: vi.fn(create) } } } as unknown as Anthropic & {
    beta: { messages: { create: ReturnType<typeof vi.fn> } };
  };
}

const answer = {
  stop_reason: 'end_turn',
  model: 'claude-opus-5-5',
  content: [
    { type: 'thinking', thinking: '' },
    { type: 'text', text: '{"items":[]}' },
  ],
};

describe('createClaudeCaller', () => {
  it('sends the image with structured output, low effort, fallbacks and no retries', async () => {
    const client = fakeClient(async () => answer);
    const reply = await createClaudeCaller(client, 'claude-opus-5-5', 10_000)(request);

    expect(reply).toEqual({
      stopReason: 'end_turn',
      text: '{"items":[]}',
      model: 'claude-opus-5-5',
    });
    const [params, options] = client.beta.messages.create.mock.calls[0]!;
    expect(params).toMatchObject({
      model: 'claude-opus-5-5',
      system: 'Read the photo.',
      output_config: { effort: 'low', format: { type: 'json_schema', schema: { type: 'object' } } },
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default',
      messages: [
        {
          role: 'user',
          content: [
            {
              type: 'image',
              source: { type: 'base64', media_type: 'image/jpeg', data: '/9j/AAAA' },
            },
            { type: 'text', text: 'Today is 2026-12-04.' },
          ],
        },
      ],
    });
    expect(options).toEqual({ timeout: 10_000, maxRetries: 0 });
  });

  it('leaves out fallbacks for a model that does not take them', async () => {
    const client = fakeClient(async () => answer);
    await createClaudeCaller(client, 'claude-haiku-5-5')(request);
    const [params] = client.beta.messages.create.mock.calls[0]!;
    expect(params).not.toHaveProperty('fallbacks');
    expect(params).not.toHaveProperty('betas');
  });

  it('turns an SDK timeout into ExtractTimeoutError', async () => {
    const client = fakeClient(async () => {
      throw new Anthropic.APIConnectionTimeoutError();
    });
    await expect(createClaudeCaller(client)(request)).rejects.toBeInstanceOf(ExtractTimeoutError);
  });
});
