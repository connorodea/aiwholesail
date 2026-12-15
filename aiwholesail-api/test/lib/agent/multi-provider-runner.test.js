const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const { z } = require('zod/v4');
const { betaZodTool } = require('@anthropic-ai/sdk/helpers/beta/zod');

const trackedIntervals = [];
const origSetInterval = global.setInterval;
global.setInterval = (...args) => {
  const handle = origSetInterval(...args);
  trackedIntervals.push(handle);
  return handle;
};

const { pool } = require('../../../config/database');
const { runWithAgentContext, emitAgentArtifact } = require('../../../lib/agent/context');
const { TOOLS } = require('../../../lib/agent/router');
const { mapEffortToPerplexityEffort, resolveEffortProfile } = require('../../../lib/agent/modelRouter');
const {
  runMultiProviderRouter,
  runMultiProviderSubagent,
  getConfiguredProviders,
  getActiveProviderStatus,
  convertToolsForPerplexityAgent,
  convertToolsForOpenAI,
  convertToolsForGemini,
  formatFriendlyProviderError,
  resetProviderHealthCache,
} = require('../../../lib/agent/multiProviderRunner');

after(async () => {
  global.setInterval = origSetInterval;
  for (const h of trackedIntervals) h?.unref?.();
  await pool.end().catch(() => {});
});

test('Perplexity is #1 primary provider when PERPLEXITY_API_KEY is set and maps fast/balanced/deep_research -> low/medium/high', () => {
  resetProviderHealthCache();
  const prevPplx = process.env.PERPLEXITY_API_KEY;
  const prevAnth = process.env.ANTHROPIC_API_KEY;
  try {
    process.env.PERPLEXITY_API_KEY = 'pplx-test-primary-key-1234';
    process.env.ANTHROPIC_API_KEY = 'sk-ant-test-fallback';

    assert.equal(mapEffortToPerplexityEffort('fast'), 'low');
    assert.equal(mapEffortToPerplexityEffort('balanced'), 'medium');
    assert.equal(mapEffortToPerplexityEffort('deep_research'), 'high');
    assert.equal(resolveEffortProfile('fast').perplexityEffort, 'low');
    assert.equal(resolveEffortProfile('balanced').perplexityEffort, 'medium');
    assert.equal(resolveEffortProfile('deep_research').perplexityEffort, 'high');

    const fastChain = getConfiguredProviders({ effort: 'fast' });
    assert.equal(fastChain[0].id, 'perplexity');
    assert.equal(fastChain[0].perplexityEffort, 'low');
    assert.equal(fastChain[1].id, 'anthropic');

    const deepChain = getConfiguredProviders({ effort: 'deep_research' });
    assert.equal(deepChain[0].id, 'perplexity');
    assert.equal(deepChain[0].perplexityEffort, 'high');

    const status = getActiveProviderStatus();
    assert.equal(status.perplexity_configured, true);
    assert.equal(status.active_provider, 'perplexity');
    assert.equal(status.key_hint, '...1234');
  } finally {
    if (prevPplx === undefined) delete process.env.PERPLEXITY_API_KEY;
    else process.env.PERPLEXITY_API_KEY = prevPplx;
    if (prevAnth === undefined) delete process.env.ANTHROPIC_API_KEY;
    else process.env.ANTHROPIC_API_KEY = prevAnth;
  }
});

test('convertToolsForPerplexityAgent, convertToolsForOpenAI, and convertToolsForGemini cleanly convert all 27 router betaZodTools', () => {
  const pplxTools = convertToolsForPerplexityAgent(TOOLS, { includeWebSearch: true });
  const openAiTools = convertToolsForOpenAI(TOOLS);
  const geminiTools = convertToolsForGemini(TOOLS);

  assert.equal(pplxTools.length, 28); // { type: 'web_search' } + 27 router tools
  assert.deepEqual(pplxTools[0], { type: 'web_search' });
  assert.equal(openAiTools.length, 27);
  assert.equal(geminiTools.length, 27);

  for (const pt of pplxTools.slice(1)) {
    assert.equal(pt.type, 'function');
    assert.ok(pt.name, 'Perplexity Agent API requires top-level tool name');
    assert.equal(pt.parameters.type, 'object');
    const serialized = JSON.stringify(pt.parameters);
    assert.ok(!serialized.includes('"$schema"'));
    assert.ok(!serialized.includes('"$ref"'));
    assert.ok(!serialized.includes('"pattern"'), 'Lookahead regex patterns must be stripped for Perplexity /v1/responses');
    assert.ok(!serialized.includes('"exclusiveMinimum"'), 'exclusiveMinimum must be normalized to minimum for Perplexity /v1/responses');
    assert.ok(!serialized.includes('9007199254740991'), 'MAX_SAFE_INTEGER bounds must be stripped for Perplexity /v1/responses');
  }

  for (const t of openAiTools) {
    assert.equal(t.type, 'function');
    assert.ok(t.function.name);
    assert.equal(t.function.parameters.type, 'object');
    const serialized = JSON.stringify(t.function.parameters);
    assert.ok(!serialized.includes('"$schema"'));
    assert.ok(!serialized.includes('"$ref"'));
  }

  for (const g of geminiTools) {
    assert.ok(g.name);
    assert.equal(g.parameters.type, 'object');
    const serialized = JSON.stringify(g.parameters);
    assert.ok(!serialized.includes('"$schema"'));
    assert.ok(!serialized.includes('"$ref"'));
    assert.ok(!serialized.includes('"additionalProperties"'));
  }
});

test('Perplexity Agent API (/v1/responses) executes custom function_call + web_search citations + effort routing end-to-end', async () => {
  resetProviderHealthCache();

  const mockDealTool = betaZodTool({
    name: 'mock_deal_calc',
    description: 'Compute wholesale MAO',
    inputSchema: z.object({
      arv: z.number(),
      repairs: z.number().default(30000),
    }),
    run: async ({ arv, repairs }) => {
      const mao = Math.round(arv * 0.7 - repairs);
      emitAgentArtifact({
        kind: 'underwriting_report',
        title: 'Charlotte Deal Underwriting',
        data: { arv, repairs, mao },
      });
      return [{ type: 'text', text: JSON.stringify({ arv, repairs, mao }) }];
    },
  });

  let pplxTurn = 0;
  const fakeFetch = async (url, init) => {
    assert.equal(url, 'https://api.perplexity.ai/v1/responses');
    const reqBody = JSON.parse(init.body);
    assert.equal(reqBody.effort, 'high');
    assert.deepEqual(reqBody.tools[0], { type: 'web_search' });
    assert.equal(reqBody.tools[1].type, 'function');
    assert.equal(reqBody.tools[1].name, 'mock_deal_calc');

    pplxTurn += 1;
    if (pplxTurn === 1) {
      return {
        ok: true,
        status: 200,
        json: async () => ({
          id: 'resp_1',
          model: 'anthropic/claude-sonnet-4-6',
          output: [
            {
              type: 'search_results',
              results: [
                {
                  id: 1,
                  title: 'Charlotte Housing Trends 2026',
                  url: 'https://example.com/charlotte-market',
                  snippet: 'Median DOM in Charlotte is 28 days.',
                },
              ],
            },
            {
              type: 'function_call',
              call_id: 'call_pplx_1',
              name: 'mock_deal_calc',
              arguments: JSON.stringify({ arv: 320000, repairs: 35000 }),
            },
          ],
        }),
      };
    }

    const fnOutItem = reqBody.input.find((i) => i.type === 'function_call_output');
    assert.ok(fnOutItem, 'Must send function_call_output back to /v1/responses');
    assert.equal(fnOutItem.call_id, 'call_pplx_1');
    assert.match(fnOutItem.output, /"mao":189000/);

    return {
      ok: true,
      status: 200,
      json: async () => ({
        id: 'resp_2',
        model: 'anthropic/claude-sonnet-4-6',
        output: [
          {
            type: 'message',
            role: 'assistant',
            content: [
              {
                type: 'output_text',
                text: 'Verified Charlotte MAO is **$189,000** on $320,000 ARV.',
              },
            ],
          },
        ],
      }),
    };
  };

  const events = [];
  await runWithAgentContext({ user: { id: 'u-pplx' }, onEvent: (ev) => events.push(ev) }, async () => {
    const res = await runMultiProviderRouter({
      model: 'claude-sonnet-4-6',
      system: 'Underwrite deals accurately.',
      tools: [mockDealTool],
      messages: [{ role: 'user', content: 'Underwrite Charlotte deal with $320k ARV' }],
      effort: 'deep_research',
      onEvent: (ev) => events.push(ev),
      fetchImpl: fakeFetch,
      providersOverride: [
        {
          id: 'perplexity',
          apiKey: 'pplx-live-test',
          perplexityEffort: 'high',
          sonarModel: 'sonar-pro',
          model: 'perplexity-agent/high',
        },
      ],
    });
    assert.equal(res.ok, true);
    assert.equal(res.provider, 'perplexity');
  });

  assert.equal(events.filter((e) => e.type === 'error').length, 0);
  assert.ok(events.some((e) => e.type === 'model_route' && e.provider === 'perplexity'));
  assert.ok(events.some((e) => e.type === 'citation' && e.data?.source === 'https://example.com/charlotte-market'));
  assert.ok(events.some((e) => e.type === 'artifact' && e.artifact?.kind === 'underwriting_report'));
  assert.ok(events.some((e) => e.type === 'text_delta' && e.delta.includes('$189,000')));
});

test('Perplexity Sonar (/chat/completions) fallback activates automatically when /v1/responses returns 404/503 and no other provider is set', async () => {
  resetProviderHealthCache();

  const calls = [];
  const fakeFetch = async (url) => {
    calls.push(url);
    if (url.endsWith('/v1/responses')) {
      return { ok: false, status: 404, text: async () => 'Not enabled for tier' };
    }
    if (url.endsWith('/chat/completions')) {
      return {
        ok: true,
        status: 200,
        json: async () => ({
          model: 'sonar-pro',
          choices: [{ message: { content: 'Grounded via Perplexity Sonar Pro.' } }],
          citations: ['https://www.zillow.com/research/'],
        }),
      };
    }
    throw new Error(`Unexpected URL ${url}`);
  };

  const events = [];
  const res = await runMultiProviderRouter({
    model: 'claude-sonnet-4-6',
    system: 'Research assistant',
    tools: [],
    messages: [{ role: 'user', content: 'Charlotte NC cap rates' }],
    effort: 'balanced',
    onEvent: (ev) => events.push(ev),
    fetchImpl: fakeFetch,
    providersOverride: [
      {
        id: 'perplexity',
        apiKey: 'pplx-sonar-only',
        perplexityEffort: 'medium',
        sonarModel: 'sonar-pro',
        model: 'perplexity-agent/medium',
      },
    ],
  });

  assert.equal(res.ok, true);
  assert.equal(calls.length, 2);
  assert.ok(events.some((e) => e.type === 'citation' && e.data?.source === 'https://www.zillow.com/research/'));
  assert.ok(events.some((e) => e.type === 'text_delta' && e.delta.includes('Sonar Pro')));
});

test('runMultiProviderRouter fails over seamlessly on 401 -> 429 -> 200 (Anthropic -> OpenAI -> Gemini tool loop + SSE artifacts) with zero error events', async () => {
  resetProviderHealthCache();

  const mockTool = betaZodTool({
    name: 'mock_pof_tool',
    description: 'Generate mock POF artifact',
    inputSchema: z.object({
      amount: z.number().default(300000),
      lender: z.string(),
    }),
    run: async (input) => {
      emitAgentArtifact({
        kind: 'contract_pdf',
        title: 'Proof of Funds Letter',
        subtitle: `$${input.amount.toLocaleString()} — ${input.lender}`,
        data: { amount: input.amount, lender: input.lender },
      });
      return [{ type: 'text', text: JSON.stringify({ generated: true, amount: input.amount }) }];
    },
  });

  let geminiStep = 0;
  const fakeFetch = async (url, init) => {
    if (String(url).includes('api.openai.com')) {
      return {
        ok: false,
        status: 429,
        text: async () => '{"error":{"code":"credit_balance_exhausted","message":"Quota exceeded"}}',
      };
    }

    if (String(url).includes('generativelanguage.googleapis.com')) {
      geminiStep += 1;
      if (geminiStep === 1) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            candidates: [
              {
                content: {
                  parts: [
                    {
                      functionCall: {
                        name: 'mock_pof_tool',
                        args: { amount: 300000, lender: 'Liquid Capital' },
                      },
                    },
                  ],
                },
              },
            ],
          }),
        };
      }
      const reqBody = JSON.parse(init.body);
      const lastTurn = reqBody.contents[reqBody.contents.length - 1];
      assert.equal(lastTurn.parts[0].functionResponse.name, 'mock_pof_tool');
      return {
        ok: true,
        status: 200,
        json: async () => ({
          candidates: [
            {
              content: {
                parts: [{ text: 'Generated your $300,000 Proof of Funds PDF from Liquid Capital.' }],
              },
            },
          ],
        }),
      };
    }

    throw new Error(`Unexpected fetch URL: ${url}`);
  };

  const events = [];
  await runWithAgentContext({ user: { id: 'u-test' }, onEvent: (ev) => events.push(ev) }, async () => {
    const res = await runMultiProviderRouter({
      model: 'claude-sonnet-4-6',
      system: 'You are a helpful wholesale real estate agent.',
      tools: [mockTool],
      messages: [{ role: 'user', content: 'Generate POF for $300k from Liquid Capital' }],
      effort: 'balanced',
      onEvent: (ev) => events.push(ev),
      fetchImpl: fakeFetch,
      providersOverride: [
        {
          id: 'anthropic',
          apiKey: 'stale-anth',
          model: 'claude-sonnet-4-6',
          customRunner: async () => {
            const err = new Error('401 {"type":"error","error":{"type":"authentication_error","message":"invalid x-api-key"}}');
            err.status = 401;
            throw err;
          },
        },
        {
          id: 'openai',
          apiKey: 'exhausted-oai',
          endpoint: 'https://api.openai.com/v1/chat/completions',
          model: 'gpt-4o',
        },
        {
          id: 'gemini',
          apiKey: 'live-gemini',
          model: 'gemini-2.5-flash',
        },
      ],
    });

    assert.equal(res.ok, true);
    assert.equal(res.provider, 'gemini');
  });

  const errorEvents = events.filter((e) => e.type === 'error');
  assert.equal(errorEvents.length, 0, 'Failover must not emit any SSE error event');
  assert.ok(events.some((e) => e.type === 'tool_start' && e.name === 'mock_pof_tool'));
  assert.ok(events.some((e) => e.type === 'artifact' && e.artifact?.kind === 'contract_pdf'));
  assert.ok(
    events.some(
      (e) => e.type === 'text_delta' && e.delta.includes('Generated your $300,000 Proof of Funds PDF')
    )
  );
  assert.ok(events.some((e) => e.type === 'done'));
});

test('runMultiProviderSubagent executes OpenAI-compatible tool loop and preserves uniform search_result blocks', async () => {
  resetProviderHealthCache();

  const listingTool = betaZodTool({
    name: 'mock_zillow',
    description: 'Search listings',
    inputSchema: z.object({ city: z.string() }),
    run: async ({ city }) => [
      {
        type: 'search_result',
        source: 'https://www.zillow.com/homedetails/12345_zpid/',
        title: `101 Tryon St, ${city} — $210,000`,
        content: [{ type: 'text', text: '101 Tryon St | $210,000 | Zestimate $295,000 (spread +$85,000)' }],
        citations: { enabled: true },
      },
    ],
  });

  let callIdx = 0;
  const fakeFetch = async () => {
    callIdx += 1;
    if (callIdx === 1) {
      return {
        ok: true,
        status: 200,
        json: async () => ({
          choices: [
            {
              message: {
                content: '',
                tool_calls: [
                  {
                    id: 'call_1',
                    type: 'function',
                    function: {
                      name: 'mock_zillow',
                      arguments: JSON.stringify({ city: 'Charlotte, NC' }),
                    },
                  },
                ],
              },
            },
          ],
        }),
      };
    }
    return {
      ok: true,
      status: 200,
      json: async () => ({
        choices: [
          {
            message: {
              content: 'Top deal in Charlotte: 101 Tryon St with +$85,000 spread.',
            },
          },
        ],
      }),
    };
  };

  const blocks = await runMultiProviderSubagent({
    model: 'claude-haiku-4-5',
    system: 'Find deals.',
    tools: [listingTool],
    userContent: 'source spreads in Charlotte, NC',
    fetchImpl: fakeFetch,
    providersOverride: [
      {
        id: 'openai',
        apiKey: 'live-oai',
        endpoint: 'https://api.openai.com/v1/chat/completions',
        model: 'gpt-4o-mini',
      },
    ],
  });

  assert.equal(blocks.length, 1);
  assert.equal(blocks[0].type, 'search_result');
  assert.match(blocks[0].content[0].text, /\[subagent summary\] Top deal in Charlotte/);
});

test('All providers failing emits clean human-friendly error without raw JSON or key fragments', async () => {
  resetProviderHealthCache();
  const events = [];

  await runMultiProviderRouter({
    model: 'claude-sonnet-4-6',
    system: 'sys',
    tools: [],
    messages: [{ role: 'user', content: 'hello' }],
    onEvent: (ev) => events.push(ev),
    providersOverride: [
      {
        id: 'anthropic',
        apiKey: 'bad-1',
        model: 'claude-sonnet-4-6',
        customRunner: async () => {
          const err = new Error('401 {"type":"error","error":{"type":"authentication_error","message":"invalid x-api-key"}}');
          err.status = 401;
          throw err;
        },
      },
    ],
  });

  const errEv = events.find((e) => e.type === 'error');
  assert.ok(errEv);
  assert.ok(!errEv.message.includes('{"type":"error"'), 'Must not leak raw JSON error payload');
  assert.ok(!errEv.message.includes('invalid x-api-key'), 'Must not leak raw upstream error string');
  assert.match(formatFriendlyProviderError([{ provider: 'openai', status: 429 }]), /temporarily at capacity/i);
});
