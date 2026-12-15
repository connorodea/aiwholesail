const { test, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const express = require('express');

const trackedIntervals = [];
const origSetInterval = global.setInterval;
global.setInterval = (...args) => {
  const handle = origSetInterval(...args);
  trackedIntervals.push(handle);
  return handle;
};

const { pool } = require('../../config/database');
const aiAgentRouter = require('../../routes/aiAgent');

const savedEnv = {
  PERPLEXITY_API_KEY: process.env.PERPLEXITY_API_KEY,
  PPLX_API_KEY: process.env.PPLX_API_KEY,
  OPENAI_API_KEY: process.env.OPENAI_API_KEY,
  GEMINI_API_KEY: process.env.GEMINI_API_KEY,
  GOOGLE_API_KEY: process.env.GOOGLE_API_KEY,
  ANTHROPIC_API_KEY: process.env.ANTHROPIC_API_KEY,
};

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'aiwholesail-pplx-test-'));
const tmpEnvLocal = path.join(tmpDir, '.env.local');

function restoreEnv() {
  for (const [k, v] of Object.entries(savedEnv)) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
}

beforeEach(() => {
  aiAgentRouter._setTestOverrides(null);
  delete process.env.PERPLEXITY_API_KEY;
  delete process.env.PPLX_API_KEY;
  delete process.env.OPENAI_API_KEY;
  delete process.env.GEMINI_API_KEY;
  delete process.env.GOOGLE_API_KEY;
  delete process.env.ANTHROPIC_API_KEY;
});

after(async () => {
  aiAgentRouter._setTestOverrides(null);
  restoreEnv();
  try {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  } catch {}
  global.setInterval = origSetInterval;
  for (const handle of trackedIntervals) {
    handle?.unref?.();
  }
  await pool.end().catch(() => {});
});

async function withTestServer(fn) {
  const app = express();
  app.use(express.json());
  app.use('/api/ai/agent', aiAgentRouter);
  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;
  try {
    await fn(baseUrl);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}

test('Unauthenticated requests to provider-status and perplexity-key return 401', async () => {
  await withTestServer(async (baseUrl) => {
    const getRes = await fetch(`${baseUrl}/api/ai/agent/provider-status`);
    assert.equal(getRes.status, 401);

    const postRes = await fetch(`${baseUrl}/api/ai/agent/perplexity-key`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ api_key: 'pplx-test1234567890abcd' }),
    });
    assert.equal(postRes.status, 401);
  });
});

test('GET /api/ai/agent/provider-status reflects active provider, features, and masked last-4 hint', async () => {
  aiAgentRouter._setTestOverrides({
    authenticate: (req, _res, next) => {
      req.user = { id: 'u-1', email: 'investor@example.com' };
      next();
    },
  });

  await withTestServer(async (baseUrl) => {
    // 1. Nothing configured
    let res = await fetch(`${baseUrl}/api/ai/agent/provider-status`);
    let body = await res.json();
    assert.equal(res.status, 200);
    assert.deepEqual(body, {
      perplexity_configured: false,
      active_provider: 'none',
      key_hint: null,
      features: ['agent_api', 'decisions_api', 'web_search', 'browser_agent'],
    });

    // 2. Fallback OpenAI configured, Perplexity not yet set
    process.env.OPENAI_API_KEY = 'sk-test-fallback-key';
    res = await fetch(`${baseUrl}/api/ai/agent/provider-status`);
    body = await res.json();
    assert.equal(body.perplexity_configured, false);
    assert.equal(body.active_provider, 'openai');
    assert.equal(body.key_hint, null);

    // 3. Perplexity configured -> takes #1 priority and exposes ONLY last 4 chars
    process.env.PERPLEXITY_API_KEY = 'pplx-supersecretkeyvalue9f2a';
    res = await fetch(`${baseUrl}/api/ai/agent/provider-status`);
    body = await res.json();
    assert.equal(body.perplexity_configured, true);
    assert.equal(body.active_provider, 'perplexity');
    assert.equal(body.key_hint, '9f2a');
    assert.equal(JSON.stringify(body).includes('supersecret'), false);
  });
});

test('POST /api/ai/agent/perplexity-key enforces production founder gate, validates key, hot-reloads env, and upserts .env.local', async () => {
  fs.writeFileSync(tmpEnvLocal, 'EXISTING_VAR=keep_me\n', 'utf8');

  let currentUser = { id: 'u-regular', email: 'member@example.com' };
  let currentNodeEnv = 'production';

  aiAgentRouter._setTestOverrides({
    authenticate: (req, _res, next) => {
      req.user = currentUser;
      next();
    },
    get nodeEnv() {
      return currentNodeEnv;
    },
    envLocalPath: tmpEnvLocal,
    validateKeyFn: async (key) =>
      key.startsWith('pplx-valid-')
        ? { valid: true }
        : { valid: false, error: 'Perplexity API rejected key (HTTP 401)' },
  });

  await withTestServer(async (baseUrl) => {
    // 1. Non-founder blocked in production
    let res = await fetch(`${baseUrl}/api/ai/agent/perplexity-key`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ api_key: 'pplx-valid-1111222233337788' }),
    });
    assert.equal(res.status, 403);
    assert.equal(process.env.PERPLEXITY_API_KEY, undefined);

    // 2. Founder cpodea5@gmail.com allowed in production; invalid key rejected with 400
    currentUser = { id: 'u-founder', email: 'cpodea5@gmail.com' };
    res = await fetch(`${baseUrl}/api/ai/agent/perplexity-key`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ api_key: 'pplx-invalid-000000000000' }),
    });
    assert.equal(res.status, 400);
    assert.equal(process.env.PERPLEXITY_API_KEY, undefined);

    // 3. Valid key hot-reloads process.env.PERPLEXITY_API_KEY and preserves existing .env.local keys
    res = await fetch(`${baseUrl}/api/ai/agent/perplexity-key`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ api_key: 'pplx-valid-1111222233337788' }),
    });
    const savedBody = await res.json();
    assert.equal(res.status, 200);
    assert.deepEqual(savedBody, {
      saved: true,
      perplexity_configured: true,
      active_provider: 'perplexity',
      key_hint: '7788',
      features: ['agent_api', 'decisions_api', 'web_search', 'browser_agent'],
      persisted_to: '.env.local',
    });
    assert.equal(process.env.PERPLEXITY_API_KEY, 'pplx-valid-1111222233337788');

    const diskAfterFirst = fs.readFileSync(tmpEnvLocal, 'utf8');
    assert.match(diskAfterFirst, /^EXISTING_VAR=keep_me$/m);
    assert.match(diskAfterFirst, /^PERPLEXITY_API_KEY=pplx-valid-1111222233337788$/m);

    // 4. Non-production allows standard authenticated developer & updates line in-place without duplicates
    currentNodeEnv = 'development';
    currentUser = { id: 'u-dev', email: 'dev@localhost.test' };
    res = await fetch(`${baseUrl}/api/ai/agent/perplexity-key`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ api_key: 'pplx-valid-999988887777c4d9' }),
    });
    assert.equal(res.status, 200);
    assert.equal(process.env.PERPLEXITY_API_KEY, 'pplx-valid-999988887777c4d9');

    const diskAfterRotate = fs.readFileSync(tmpEnvLocal, 'utf8');
    const matches = diskAfterRotate.match(/^PERPLEXITY_API_KEY=/gm) || [];
    assert.equal(matches.length, 1, 'Must update PERPLEXITY_API_KEY in-place without duplicating');
    assert.match(diskAfterRotate, /^PERPLEXITY_API_KEY=pplx-valid-999988887777c4d9$/m);
  });
});

test('validatePerplexityApiKey rejects newline injection and handles 200/429 vs 401 HTTP responses', async () => {
  const newlineAttempt = await aiAgentRouter.validatePerplexityApiKey('pplx-1234567890\nADMIN=true');
  assert.equal(newlineAttempt.valid, false);

  const authFail = await aiAgentRouter.validatePerplexityApiKey('pplx-badkey1234567890', {
    httpPost: async () => ({ status: 401, data: {} }),
  });
  assert.equal(authFail.valid, false);

  const authOk = await aiAgentRouter.validatePerplexityApiKey('pplx-goodkey123456789', {
    httpPost: async () => ({ status: 200, data: { choices: [] } }),
  });
  assert.equal(authOk.valid, true);
});

test('createStreamAccumulator inserts paragraph break in accumulated.text on subsequent text_start without doubling live SSE deltas', () => {
  const sentEvents = [];
  const { accumulated, wrappedSend } = aiAgentRouter.createStreamAccumulator({
    send: (ev) => sentEvents.push(ev),
    lastUser: 'Show my pipeline',
  });

  wrappedSend({ type: 'text_start' });
  wrappedSend({ type: 'text_delta', delta: 'Pulling pipeline now!' });
  wrappedSend({ type: 'tool_start', name: 'pipeline_crm' });
  wrappedSend({ type: 'tool_end', name: 'pipeline_crm' });
  wrappedSend({ type: 'text_start' });
  wrappedSend({ type: 'text_delta', delta: 'Your pipeline has 3 active deals.' });
  wrappedSend({ type: 'done' });

  assert.equal(accumulated.text, 'Pulling pipeline now!\n\nYour pipeline has 3 active deals.');
  const deltaEvents = sentEvents.filter((e) => e.type === 'text_delta');
  assert.equal(deltaEvents.length, 2, 'Backend must not emit extra text_delta on text_start so frontend is not doubled');
});
