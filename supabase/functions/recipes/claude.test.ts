import Anthropic from '@anthropic-ai/sdk';
import { describe, expect, it, vi } from 'vitest';
import { collectResultUrls, createClaudeCaller } from './claude';
import { ALLOWED_DOMAINS, RecipesTimeoutError, SUBMIT_TOOL, type ModelRequest } from './recipes';

const request: ModelRequest = { system: 'Find recipes.', text: 'Inventory: ...' };

function fakeClient(...responses: unknown[]) {
  const create = vi.fn();
  for (const r of responses) {
    create.mockImplementationOnce(async () => {
      if (r instanceof Error) throw r;
      return r;
    });
  }
  return { client: { beta: { messages: { create } } } as unknown as Anthropic, create };
}

const searchResult = {
  type: 'web_search_tool_result',
  tool_use_id: 'srvtoolu_1',
  content: [
    {
      type: 'web_search_result',
      title: 'Spinach pie',
      url: 'https://www.bbcgoodfood.com/recipes/spinach-pie',
      encrypted_content: 'x',
    },
  ],
};

const fetchResult = {
  type: 'web_fetch_tool_result',
  tool_use_id: 'srvtoolu_2',
  content: {
    type: 'web_fetch_result',
    url: 'https://www.olivemagazine.com/recipes/shakshuka/',
    content: { type: 'document', source: { type: 'text', data: '...' } },
  },
};

const submit = {
  type: 'tool_use',
  id: 'toolu_1',
  name: SUBMIT_TOOL,
  input: { recipes: [] },
};

describe('collectResultUrls', () => {
  it('collects URLs from search and fetch results only', () => {
    const urls = new Set<string>();
    collectResultUrls(
      [
        searchResult,
        fetchResult,
        {
          type: 'text',
          text: 'see https://example.com',
          citations: [{ url: 'https://example.com/x' }],
        },
      ],
      urls,
    );
    expect([...urls].sort()).toEqual([
      'bbcgoodfood.com/recipes/spinach-pie',
      'olivemagazine.com/recipes/shakshuka',
    ]);
  });
});

describe('createClaudeCaller', () => {
  it('searches the allowed sites and returns the submitted answer with the URLs it saw', async () => {
    const { client, create } = fakeClient({
      stop_reason: 'tool_use',
      model: 'claude-opus-5-5',
      container: null,
      content: [searchResult, fetchResult, submit],
    });
    const reply = await createClaudeCaller(client, 'claude-opus-5-5', 60_000)(request);

    expect(reply.answer).toEqual({ recipes: [] });
    expect(reply.seenUrls.size).toBe(2);
    const [params, options] = create.mock.calls[0]!;
    expect(params).toMatchObject({
      model: 'claude-opus-5-5',
      system: 'Find recipes.',
      output_config: { effort: 'low' },
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default',
      messages: [{ role: 'user', content: 'Inventory: ...' }],
    });
    const tools = params.tools as { name: string; allowed_domains?: string[]; strict?: boolean }[];
    expect(tools.map((t) => t.name)).toEqual(['web_search', 'web_fetch', SUBMIT_TOOL]);
    expect(tools[0]!.allowed_domains).toEqual(ALLOWED_DOMAINS);
    expect(tools[1]!.allowed_domains).toEqual(ALLOWED_DOMAINS);
    expect(tools[2]!.strict).toBe(true);
    expect(options).toMatchObject({ maxRetries: 0 });
  });

  it('resumes a paused turn with the same content and container, keeping earlier URLs', async () => {
    const paused = {
      stop_reason: 'pause_turn',
      model: 'claude-opus-5-5',
      container: { id: 'container_1' },
      content: [searchResult],
    };
    const { client, create } = fakeClient(paused, {
      stop_reason: 'tool_use',
      model: 'claude-opus-5-5',
      container: null,
      content: [fetchResult, submit],
    });
    const reply = await createClaudeCaller(client)(request);

    expect(create).toHaveBeenCalledTimes(2);
    const second = create.mock.calls[1]![0];
    expect(second.container).toBe('container_1');
    expect(second.messages).toEqual([
      { role: 'user', content: 'Inventory: ...' },
      { role: 'assistant', content: paused.content },
    ]);
    expect(reply.seenUrls.size).toBe(2);
    expect(reply.answer).toEqual({ recipes: [] });
  });

  it('has no answer when Claude stops without calling the submit tool', async () => {
    const { client } = fakeClient({
      stop_reason: 'refusal',
      model: 'claude-opus-5-5',
      container: null,
      content: [],
    });
    const reply = await createClaudeCaller(client)(request);
    expect(reply).toMatchObject({ answer: null, stopReason: 'refusal' });
  });

  it('turns an SDK timeout into RecipesTimeoutError', async () => {
    const { client } = fakeClient(new Anthropic.APIConnectionTimeoutError());
    await expect(createClaudeCaller(client)(request)).rejects.toBeInstanceOf(RecipesTimeoutError);
  });
});
