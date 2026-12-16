'use strict';
// Real-Postgres acceptance tests for the investment workspace API
// (PRD §15: AUTH-02, COST-01..04, PERSIST-01/02, DATA-03, UX-04).
//
// Skipped unless INVESTMENT_PG_TEST_URL (app role, e.g. aiwholesail) and
// INVESTMENT_PG_OWNER_URL (migration owner, used only for seeding) point at a
// disposable database that already ran `npm run migrate`. Never production.
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { randomUUID } = require('node:crypto');
const express = require('express');
const { Pool } = require('pg');
const { buildInvestmentRouter } = require('../../routes/investmentResearch');
const { createFixtureProvider, ResearchError } = require('../../lib/investment/research');

const APP_URL = process.env.INVESTMENT_PG_TEST_URL;
const OWNER_URL = process.env.INVESTMENT_PG_OWNER_URL;
const skip = !APP_URL || !OWNER_URL ? 'set INVESTMENT_PG_TEST_URL and INVESTMENT_PG_OWNER_URL' : false;

test('investment workspace API against real Postgres', { skip }, async t => {
  const appPool = new Pool({ connectionString: APP_URL, max: 10 });
  const ownerPool = new Pool({ connectionString: OWNER_URL, max: 2 });
  // Legacy tables predate GRANT blocks in migrations; production granted these
  // by hand. Mirror that so only the new migration's own grants are under test.
  await ownerPool.query('GRANT SELECT ON subscribers TO aiwholesail');
  const db = { query: (text, params) => appPool.query(text, params), getClient: () => appPool.connect() };
  const env = { INVESTMENT_AGENT_ENABLED: 'true', INVESTMENT_MONTHLY_RUN_LIMIT: '100000', NODE_ENV: 'test', INVESTMENT_FIXTURE_DELAY_MS: '50' };
  const events = [];
  let calls = 0;
  let providerMode = 'ok';
  const fixture = createFixtureProvider({ env });
  const provider = {
    id: 'fixture', model: 'fixture',
    async research(input, opts) {
      calls += 1;
      if (providerMode === 'timeout') throw new ResearchError(504, 'Research timed out. Please try a narrower question.', 'timeout');
      if (providerMode === 'slow') await new Promise(r => setTimeout(r, 400));
      return fixture.research(input, opts);
    },
  };
  let providerEnabled = true;
  const app = express();
  app.use(express.json());
  const authenticate = (req, res, next) => { const id = req.get('x-test-user'); if (!id) return res.status(401).json({ error: 'auth' }); req.user = { id }; next(); };
  const attachSubscription = (req, res, next) => { req.subscription = { tier: req.get('x-test-tier') || 'none' }; next(); };
  app.use('/api/ai/investment', buildInvestmentRouter({ db, authenticate, attachSubscription, env, getProvider: () => (providerEnabled ? provider : null), logEvent: (u, e, p) => events.push({ u, e, p }) }));
  const server = http.createServer(app);
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}/api/ai/investment`;
  t.after(async () => { server.close(); await appPool.end(); await ownerPool.end(); });

  async function makeUser(tier) {
    const id = randomUUID();
    const email = `pgtest-${id}@example.test`;
    await ownerPool.query('INSERT INTO users (id, email, password_hash) VALUES ($1, $2, $3)', [id, email, 'x']);
    if (tier === 'trial') await ownerPool.query(`INSERT INTO subscribers (email, user_id, subscribed, subscription_tier, is_trial, trial_end) VALUES ($1, $2, true, 'Elite', true, NOW() + interval '7 days')`, [email, id]);
    if (tier === 'Pro') await ownerPool.query(`INSERT INTO subscribers (email, user_id, subscribed, subscription_tier, is_trial) VALUES ($1, $2, true, 'Pro', false)`, [email, id]);
    return { id, tier };
  }
  const call = async (user, method, path, body, { signal } = {}) => {
    const res = await fetch(base + path, { method, signal, headers: { 'content-type': 'application/json', ...(user ? { 'x-test-user': user.id, 'x-test-tier': user.tier } : {}) }, body: body ? JSON.stringify(body) : undefined });
    const text = await res.text();
    return { status: res.status, body: text ? JSON.parse(text) : null };
  };
  const research = (user, workspace, extra = {}) => call(user, 'POST', '/research', { agent: 'flip', location: workspace.location, workspace_id: workspace.id, question: `Find acquisitions ${randomUUID()}`, idempotency_key: `k_${randomUUID()}`, origin: 'starter', ...extra });

  const alice = await makeUser('trial');
  const bob = await makeUser('Pro');
  const expired = await makeUser(null);

  await t.test('PERSIST-01: open market, research, reload history, save lead', async () => {
    const opened = await call(alice, 'POST', '/workspaces', { location: 'Detroit, MI', criteria: 'Under $120k' });
    assert.equal(opened.status, 201);
    const again = await call(alice, 'POST', '/workspaces', { location: '  detroit,   mi ' });
    assert.equal(again.status, 200, 'same market reuses workspace');
    assert.equal(again.body.workspace.id, opened.body.workspace.id);
    const ws = opened.body.workspace;
    const r = await research(alice, ws);
    assert.equal(r.status, 200);
    assert.equal(r.body.state, 'completed');
    assert.equal(r.body.cached, false);
    assert.equal(r.body.remaining_today, 9, 'trial = 10/day even when trialling Elite');
    const cfg = await call(alice, 'GET', '/config');
    assert.deepEqual([cfg.body.is_trial, cfg.body.daily_limit, cfg.body.remaining_today], [true, 10, 9]);
    assert.ok(r.body.opportunities.length > 0);
    for (const o of r.body.opportunities) {
      assert.ok(r.body.sources.some(s => s.url === o.source_url && o.source_ids.includes(s.source_id)), 'DATA-01 lead link matches returned source');
      assert.match(o.candidate_id, /^[0-9a-f-]{36}$/);
    }
    const loaded = await call(alice, 'GET', `/workspaces/${ws.id}`);
    assert.equal(loaded.status, 200);
    assert.equal(loaded.body.runs.length, 1);
    assert.equal(loaded.body.runs[0].run_id, r.body.run_id);
    assert.equal(loaded.body.runs[0].researched_at, r.body.researched_at, 'original retrieval time kept');
    const saved = await call(alice, 'POST', `/workspaces/${ws.id}/leads`, { candidate_id: r.body.opportunities[0].candidate_id, address: 'client cannot override', notes: 'drive by' });
    assert.equal(saved.status, 201);
    assert.equal(saved.body.lead.address, r.body.opportunities[0].address);
    assert.equal(saved.body.lead.price, r.body.opportunities[0].price);
    const dup = await call(alice, 'POST', `/workspaces/${ws.id}/leads`, { candidate_id: r.body.opportunities[0].candidate_id });
    assert.equal(dup.body.lead.id, saved.body.lead.id, 'saving twice is idempotent');
    assert.equal(dup.body.lead.notes, 'drive by');
    assert.ok(events.some(e => e.e === 'investment_activation' && e.u === alice.id));
    assert.ok(!JSON.stringify(events).includes('Fixture St'), 'no addresses in telemetry');
  });

  await t.test('AUTH-02: another account cannot read, change or delete records', async () => {
    const { body: { workspaces } } = await call(alice, 'GET', '/workspaces');
    const ws = workspaces[0];
    const { body: full } = await call(alice, 'GET', `/workspaces/${ws.id}`);
    const run = full.runs[0];
    const lead = full.leads[0];
    for (const [method, path, body] of [
      ['GET', `/workspaces/${ws.id}`], ['PATCH', `/workspaces/${ws.id}`, { criteria: 'pwned' }], ['GET', `/workspaces/${ws.id}/runs`],
      ['GET', `/runs/${run.run_id}`], ['GET', `/workspaces/${ws.id}/leads`], ['DELETE', `/workspaces/${ws.id}/leads/${lead.id}`],
      ['GET', `/workspaces/${ws.id}/underwriting`], ['PUT', `/workspaces/${ws.id}/underwriting`, { inputs: { arv: 1 }, formula_version: 'underwriting-v2' }],
      ['POST', `/workspaces/${ws.id}/leads`, { candidate_id: run.opportunities[0].candidate_id }], ['DELETE', `/workspaces/${ws.id}`],
    ]) {
      const res = await call(bob, method, path, body);
      assert.equal(res.status, 404, `${method} ${path} must be 404 for another account`);
    }
    const r = await call(bob, 'POST', '/research', { agent: 'flip', location: ws.location, workspace_id: ws.id, question: 'steal', idempotency_key: `k_${randomUUID()}` });
    assert.equal(r.status, 404);
    const bobWs = (await call(bob, 'POST', '/workspaces', { location: 'Detroit, MI' })).body.workspace;
    assert.notEqual(bobWs.id, ws.id, 'same market, separate account workspace');
    const stolen = await call(bob, 'POST', `/workspaces/${bobWs.id}/leads`, { candidate_id: run.opportunities[0].candidate_id });
    assert.equal(stolen.status, 404, 'cannot save a candidate owned by another account');
    assert.deepEqual((await call(bob, 'GET', '/workspaces')).body.workspaces.map(w => w.id), [bobWs.id]);
    const still = await call(alice, 'GET', `/workspaces/${ws.id}`);
    assert.equal(still.body.workspace.criteria, 'Under $120k');
    assert.equal(still.body.leads.length, 1);
  });

  await t.test('COST-02: same idempotency key across concurrent requests = one provider call', async () => {
    const ws = (await call(bob, 'POST', '/workspaces', { location: 'Cleveland, OH' })).body.workspace;
    const before = calls;
    providerMode = 'slow';
    const key = `k_${randomUUID()}`;
    const body = { agent: 'wholesale', location: ws.location, workspace_id: ws.id, question: 'Find wholesale opportunities', idempotency_key: key };
    const [a, b] = await Promise.all([call(bob, 'POST', '/research', body), call(bob, 'POST', '/research', body)]);
    providerMode = 'ok';
    assert.deepEqual([a.status, b.status].sort(), [200, 409]);
    const replay = await call(bob, 'POST', '/research', body);
    assert.equal(replay.status, 200);
    assert.equal(replay.body.cached, true);
    assert.equal(calls - before, 1);
    const cachedByHash = await call(bob, 'POST', '/research', { ...body, idempotency_key: `k_${randomUUID()}` });
    assert.equal(cachedByHash.body.cached, true, 'identical request inside cache window is not re-billed');
    assert.equal(calls - before, 1);
  });

  await t.test('COST-01: one in-flight request per account, and trial daily cap before provider call', async () => {
    const ws = (await call(alice, 'POST', '/workspaces', { location: 'Toledo, OH' })).body.workspace;
    providerMode = 'slow';
    const parallel = await Promise.all([research(alice, ws), research(alice, ws)]);
    providerMode = 'ok';
    assert.deepEqual(parallel.map(r => r.status).sort(), [200, 429]);
    assert.equal(parallel.find(r => r.status === 429).body.code, 'account_busy');
    const before = calls;
    let third;
    for (let i = 0; i < 8; i += 1) third = await research(alice, ws);
    assert.equal(third.status, 200);
    assert.equal(third.body.remaining_today, 0);
    const fourth = await research(alice, ws);
    assert.equal(fourth.status, 429);
    assert.equal(calls - before, 8, 'exhausted attempt never reaches the provider');
    const quotaRow = await ownerPool.query(`SELECT attempts FROM investment_research_quota WHERE scope = $1`, [`user:${alice.id}`]);
    assert.equal(quotaRow.rows[0].attempts, 10);
    const rejected = await ownerPool.query(`SELECT status, error_code FROM investment_research_runs WHERE user_id = $1 AND status = 'rejected'`, [alice.id]);
    assert.deepEqual(rejected.rows.map(r => r.error_code), ['daily_quota']);
    assert.equal(fourth.body.code, 'daily_quota');
    const hist = await call(alice, 'GET', `/workspaces/${ws.id}`);
    assert.ok(hist.body.runs.every(x => ['completed', 'insufficient_evidence'].includes(x.state)), 'rejected runs never appear in history');
    assert.equal((await call(alice, 'GET', '/workspaces')).body.workspaces.find(w => w.id === ws.id).run_count, hist.body.runs.length);
  });

  await t.test('COST-01 global: platform monthly cap rejects before provider call', async () => {
    const ws = (await call(bob, 'POST', '/workspaces', { location: 'Akron, OH' })).body.workspace;
    const { rows } = await ownerPool.query(`SELECT COALESCE(SUM(attempts),0)::int AS n FROM investment_research_quota WHERE scope = 'global'`);
    env.INVESTMENT_MONTHLY_RUN_LIMIT = String(rows[0].n);
    const before = calls;
    const r = await research(bob, ws);
    env.INVESTMENT_MONTHLY_RUN_LIMIT = '100000';
    assert.equal(r.status, 429);
    assert.equal(r.body.code, 'platform_quota');
    assert.equal(calls, before);
  });

  await t.test('AUTH-01 / COST-03: no entitlement, provider disabled, timeout, no evidence', async () => {
    const ws = (await call(expired, 'POST', '/workspaces', { location: 'Gary, IN' })).body.workspace;
    const before = calls;
    assert.equal((await research(expired, ws)).status, 403);
    assert.equal((await call(null, 'POST', '/research', {})).status, 401);
    providerEnabled = false;
    const bobWs = (await call(bob, 'POST', '/workspaces', { location: 'Flint, MI' })).body.workspace;
    const disabled = await research(bob, bobWs);
    providerEnabled = true;
    assert.equal(disabled.status, 503);
    assert.equal(calls, before);
    providerMode = 'timeout';
    const timedOut = await research(bob, bobWs);
    providerMode = 'ok';
    assert.equal(timedOut.status, 504);
    assert.equal(timedOut.body.code, 'timeout');
    const failed = await ownerPool.query(`SELECT status FROM investment_research_runs WHERE user_id = $1 AND error_code = 'timeout'`, [bob.id]);
    assert.equal(failed.rows[0].status, 'failed');
    const none = await research(bob, bobWs, { question: 'no evidence please' });
    assert.equal(none.status, 200);
    assert.equal(none.body.state, 'insufficient_evidence');
    assert.deepEqual(none.body.opportunities, []);
    assert.deepEqual(none.body.sources, []);
    const mismatch = await research(bob, bobWs, { location: 'Detroit, MI' });
    assert.equal(mismatch.status, 409, 'UX-04: a request cannot be filed under a different market');
    const ledger = await ownerPool.query(`SELECT COUNT(*)::int AS n FROM llm_token_ledger WHERE user_id = $1 AND endpoint = '/api/ai/investment/research'`, [bob.id]);
    assert.ok(ledger.rows[0].n >= 1, 'COST-04: provider-reported cost recorded');
  });

  await t.test('underwriting snapshot persists and validates input', async () => {
    const ws = (await call(bob, 'POST', '/workspaces', { location: 'Flint, MI' })).body.workspace;
    const bad = await call(bob, 'PUT', `/workspaces/${ws.id}/underwriting`, { inputs: { arv: 'lots' }, formula_version: 'underwriting-v2' });
    assert.equal(bad.status, 400);
    const ok = await call(bob, 'PUT', `/workspaces/${ws.id}/underwriting`, { subject: '1 Main St', inputs: { arv: 200000, wholesaleCosts: null }, formula_version: 'underwriting-v2', mode: 'wholesale' });
    assert.equal(ok.status, 200);
    const got = await call(bob, 'GET', `/workspaces/${ws.id}/underwriting?subject=${encodeURIComponent('1 Main St')}`);
    assert.deepEqual(got.body.underwriting.inputs, { arv: 200000, wholesaleCosts: null });
  });

  await t.test('PERSIST-02: deleting a workspace removes its runs, sources, candidates and leads', async () => {
    const ws = (await call(alice, 'GET', '/workspaces')).body.workspaces.find(w => w.location === 'Detroit, MI');
    const runIds = (await ownerPool.query('SELECT id FROM investment_research_runs WHERE workspace_id = $1', [ws.id])).rows.map(r => r.id);
    assert.ok(runIds.length);
    assert.equal((await call(alice, 'DELETE', `/workspaces/${ws.id}`)).status, 200);
    for (const table of ['investment_research_runs', 'investment_saved_leads']) {
      const { rows } = await ownerPool.query(`SELECT COUNT(*)::int AS n FROM ${table} WHERE workspace_id = $1`, [ws.id]);
      assert.equal(rows[0].n, 0, table);
    }
    for (const table of ['investment_sources', 'investment_candidates']) {
      const { rows } = await ownerPool.query(`SELECT COUNT(*)::int AS n FROM ${table} WHERE run_id = ANY($1::uuid[])`, [runIds]);
      assert.equal(rows[0].n, 0, table);
    }
    assert.equal((await call(alice, 'GET', `/workspaces/${ws.id}`)).status, 404);
  });

  await t.test('cancelled request is recorded as cancelled, not completed', async () => {
    const ws = (await call(bob, 'POST', '/workspaces', { location: 'Dayton, OH' })).body.workspace;
    providerMode = 'slow';
    const controller = new AbortController();
    setTimeout(() => controller.abort(), 150);
    await call(bob, 'POST', '/research', { agent: 'market', location: ws.location, workspace_id: ws.id, question: 'cancel me', idempotency_key: `k_${randomUUID()}` }, { signal: controller.signal }).catch(() => null);
    providerMode = 'ok';
    await new Promise(r => setTimeout(r, 800));
    const { rows } = await ownerPool.query(`SELECT status FROM investment_research_runs WHERE user_id = $1 AND question = 'cancel me'`, [bob.id]);
    assert.equal(rows[0]?.status, 'cancelled');
    const running = await ownerPool.query(`SELECT COUNT(*)::int AS n FROM investment_research_runs WHERE user_id = $1 AND status = 'running'`, [bob.id]);
    assert.equal(running.rows[0].n, 0, 'no stuck in-flight rows');
  });
});
