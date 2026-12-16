'use strict';
const express = require('express');
const { createHash } = require('node:crypto');
const { ResearchError, parseRequest, providerFromEnv } = require('../lib/investment/research');
const { reserveAttempt, positiveLimit, readAllowance } = require('../lib/investment/quota');
const { createStore } = require('../lib/investment/store');

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const PROMPT_VERSION = 'investment-research-v2';
const RESEARCH_TIMEOUT_MS = 75_000;
// Perplexity rate-limits bursts on low usage tiers (measured 2026-12-15: 5 of 6 parallel calls got 429).
const DEFAULT_MAX_INFLIGHT = 2;
const FORMULA_VERSIONS = ['underwriting-v2'];

const EVENTS = Object.freeze({
  WORKSPACE_OPENED: 'investment_workspace_opened',
  MARKET_SELECTED: 'investment_market_selected',
  RESEARCH_STARTED: 'investment_research_started',
  RESEARCH_COMPLETED: 'investment_research_completed',
  RESEARCH_FAILED: 'investment_research_failed',
  LEAD_SAVED: 'investment_lead_saved',
  UNDERWRITING_SAVED: 'investment_underwriting_completed',
  ACTIVATION: 'investment_activation',
});

function sendError(res, err) {
  if (err instanceof ResearchError) return res.status(err.status).json({ error: err.message, code: err.code });
  console.warn('[investment] request failed:', err?.code || err?.name || 'error');
  return res.status(503).json({ error: 'Research is temporarily unavailable. Please try again later.', code: 'unavailable' });
}

const readText = (value, max) => {
  if (value == null) return undefined;
  if (typeof value !== 'string' || value.trim().length > max) throw new ResearchError(400, `Text is too long (maximum ${max} characters).`, 'invalid_input');
  return value.trim();
};

function buildInvestmentRouter({ db, authenticate, attachSubscription, getProvider = () => providerFromEnv(), logEvent = () => {}, env = process.env, timeoutMs = RESEARCH_TIMEOUT_MS }) {
  const router = express.Router();
  const store = createStore(db);
  let inflight = 0;
  const auth = [authenticate, attachSubscription];
  router.use((req, res, next) => { res.set('Cache-Control', 'no-store'); next(); });
  const id = (req, res, name) => {
    if (!UUID_RE.test(req.params[name] || '')) { res.status(404).json({ error: 'Not found.', code: 'not_found' }); return null; }
    return req.params[name];
  };
  const withWorkspace = async (req, res) => {
    const workspaceId = id(req, res, 'id');
    if (!workspaceId) return null;
    const workspace = await store.getWorkspace(req.user.id, workspaceId);
    if (!workspace) { res.status(404).json({ error: 'Workspace not found.', code: 'not_found' }); return null; }
    return workspace;
  };
  const handle = fn => async (req, res) => {
    if (!req.user?.id) return res.status(401).json({ error: 'Sign in required.', code: 'unauthenticated' });
    try { await fn(req, res); } catch (err) { if (!res.headersSent) sendError(res, err); }
  };

  router.get('/config', auth, handle(async (req, res) => {
    const enabled = env.INVESTMENT_AGENT_ENABLED === 'true' && Boolean(getProvider());
    const tier = req.subscription?.tier || 'none';
    const allowance = await readAllowance(db.query, req.user.id, tier);
    res.json({ enabled, tier, research_allowed: ['trial', 'Pro', 'Elite'].includes(tier), ...allowance });
  }));

  router.get('/workspaces', auth, handle(async (req, res) => {
    const workspaces = await store.listWorkspaces(req.user.id);
    logEvent(req.user.id, EVENTS.WORKSPACE_OPENED, { tier: req.subscription?.tier || 'none', workspaces: workspaces.length });
    res.json({ workspaces });
  }));

  router.post('/workspaces', auth, handle(async (req, res) => {
    const location = readText(req.body?.location, 160);
    if (!location) throw new ResearchError(400, 'Enter a city, ZIP code or address.', 'invalid_input');
    const { workspace, created } = await store.openWorkspace(req.user.id, { location, criteria: readText(req.body?.criteria, 600) || '', property: readText(req.body?.property, 240) || '' });
    // Market dimension only: a street address is not sent to analytics.
    logEvent(req.user.id, EVENTS.MARKET_SELECTED, { created, kind: /\d/.test(location.split(',')[0] || '') ? 'address_or_zip' : 'city' });
    res.status(created ? 201 : 200).json({ workspace });
  }));

  router.get('/workspaces/:id', auth, handle(async (req, res) => {
    const workspace = await withWorkspace(req, res);
    if (!workspace) return;
    const [runs, leads] = await Promise.all([store.listRuns(req.user.id, workspace.id), store.listLeads(req.user.id, workspace.id)]);
    res.json({ workspace, runs, leads });
  }));

  router.patch('/workspaces/:id', auth, handle(async (req, res) => {
    const workspaceId = id(req, res, 'id');
    if (!workspaceId) return;
    const workspace = await store.updateWorkspace(req.user.id, workspaceId, { criteria: readText(req.body?.criteria, 600), property: readText(req.body?.property, 240) });
    if (!workspace) return res.status(404).json({ error: 'Workspace not found.', code: 'not_found' });
    res.json({ workspace });
  }));

  router.delete('/workspaces/:id', auth, handle(async (req, res) => {
    const workspaceId = id(req, res, 'id');
    if (!workspaceId) return;
    if (!(await store.deleteWorkspace(req.user.id, workspaceId))) return res.status(404).json({ error: 'Workspace not found.', code: 'not_found' });
    res.json({ deleted: true });
  }));

  router.get('/workspaces/:id/runs', auth, handle(async (req, res) => {
    const workspace = await withWorkspace(req, res);
    if (!workspace) return;
    const before = typeof req.query.before === 'string' && !Number.isNaN(Date.parse(req.query.before)) ? req.query.before : null;
    res.json({ runs: await store.listRuns(req.user.id, workspace.id, { before, limit: 50 }) });
  }));

  router.get('/runs/:runId', auth, handle(async (req, res) => {
    const runId = id(req, res, 'runId');
    if (!runId) return;
    const run = await store.getRun(req.user.id, runId);
    if (!run) return res.status(404).json({ error: 'Research not found.', code: 'not_found' });
    res.json(run);
  }));

  router.get('/workspaces/:id/leads', auth, handle(async (req, res) => {
    const workspace = await withWorkspace(req, res);
    if (!workspace) return;
    res.json({ leads: await store.listLeads(req.user.id, workspace.id) });
  }));

  router.post('/workspaces/:id/leads', auth, handle(async (req, res) => {
    const workspace = await withWorkspace(req, res);
    if (!workspace) return;
    const candidateId = req.body?.candidate_id == null ? null : String(req.body.candidate_id);
    if (candidateId !== null && !UUID_RE.test(candidateId)) throw new ResearchError(400, 'Invalid lead.', 'invalid_input');
    const lead = await store.saveLead(req.user.id, workspace.id, { candidateId, address: readText(req.body?.address, 240) || '', notes: readText(req.body?.notes, 2000) || '' });
    if (!lead) return res.status(404).json({ error: 'Lead not found.', code: 'not_found' });
    logEvent(req.user.id, EVENTS.LEAD_SAVED, { lead_id: lead.id, from_research: Boolean(candidateId) });
    res.status(201).json({ lead });
  }));

  router.delete('/workspaces/:id/leads/:leadId', auth, handle(async (req, res) => {
    const workspaceId = id(req, res, 'id');
    const leadId = workspaceId && id(req, res, 'leadId');
    if (!leadId) return;
    if (!(await store.deleteLead(req.user.id, workspaceId, leadId))) return res.status(404).json({ error: 'Lead not found.', code: 'not_found' });
    res.json({ deleted: true });
  }));

  router.get('/workspaces/:id/underwriting', auth, handle(async (req, res) => {
    const workspace = await withWorkspace(req, res);
    if (!workspace) return;
    res.json({ underwriting: await store.getUnderwriting(req.user.id, workspace.id, readText(req.query.subject, 240) || '') });
  }));

  router.put('/workspaces/:id/underwriting', auth, handle(async (req, res) => {
    const workspace = await withWorkspace(req, res);
    if (!workspace) return;
    const { inputs, outputs, formula_version: formulaVersion, mode } = req.body || {};
    const values = inputs && typeof inputs === 'object' && !Array.isArray(inputs) ? Object.entries(inputs) : null;
    if (!values || values.length > 20 || !values.every(([k, v]) => /^[a-zA-Z]{1,40}$/.test(k) && (v === null || (typeof v === 'number' && Number.isFinite(v) && Math.abs(v) <= 1e10)))) {
      throw new ResearchError(400, 'Invalid underwriting inputs.', 'invalid_input');
    }
    if (!FORMULA_VERSIONS.includes(formulaVersion)) throw new ResearchError(400, 'Unknown formula version.', 'invalid_input');
    const saved = await store.saveUnderwriting(req.user.id, workspace.id, { subjectKey: readText(req.body?.subject, 240) || '', inputs, formulaVersion, outputs: outputs && typeof outputs === 'object' && JSON.stringify(outputs).length < 4000 ? outputs : null });
    // No dollar values in telemetry.
    logEvent(req.user.id, EVENTS.UNDERWRITING_SAVED, { mode: mode === 'wholesale' ? 'wholesale' : 'flip', formula_version: formulaVersion });
    res.json({ underwriting: saved });
  }));

  router.post('/research', auth, handle(async (req, res) => {
    const userId = req.user.id;
    const provider = env.INVESTMENT_AGENT_ENABLED === 'true' ? getProvider() : null;
    if (!provider) return res.status(503).json({ error: 'Investment research is not enabled yet.', code: 'provider_disabled' });
    if (!['trial', 'Pro', 'Elite'].includes(req.subscription?.tier)) {
      return res.status(403).json({ error: 'An active trial or subscription is required for research.', code: 'entitlement_required' });
    }
    const request = parseRequest(req.body);
    // Every run belongs to a server-owned workspace; legacy clients without one get their market's workspace.
    let workspace;
    if (request.workspaceId) {
      workspace = await store.getWorkspace(userId, request.workspaceId);
      if (!workspace) return res.status(404).json({ error: 'Workspace not found.', code: 'not_found' });
      if (workspace.location !== request.location) throw new ResearchError(409, 'This request does not match the workspace market. Reload and try again.', 'market_mismatch');
    } else {
      ({ workspace } = await store.openWorkspace(userId, { location: request.location }));
    }
    const context = request.workspaceId ? await store.recentContext(userId, workspace.id) : request.context;
    const requestHash = createHash('sha256').update(JSON.stringify([PROMPT_VERSION, provider.id, provider.model, request.agent, request.location, request.question, request.criteria, request.property])).digest('hex');
    const idempotencyKey = request.idempotencyKey || `auto_${requestHash.slice(0, 40)}_${Date.now()}`;
    if (inflight >= positiveLimit(env.INVESTMENT_MAX_INFLIGHT, DEFAULT_MAX_INFLIGHT)) return res.status(429).json({ error: 'Research is busy. Try again shortly.', code: 'server_busy' });
    const begun = await store.beginRun(userId, { workspaceId: workspace.id, agent: request.agent, location: request.location, question: request.question, origin: request.origin, requestHash, idempotencyKey });
    if (begun.replay) return res.json({ ...begun.replay, cached: true, remaining_today: null });
    const run = begun.run;
    inflight += 1;
    const controller = new AbortController();
    const abort = () => { if (!res.writableEnded) controller.abort(); };
    res.on('close', abort);
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    const started = Date.now();
    logEvent(userId, EVENTS.RESEARCH_STARTED, { run_id: run.id, agent: request.agent, origin: request.origin });
    try {
      let quota;
      try {
        quota = await reserveAttempt(db.getClient, userId, req.subscription.tier, positiveLimit(env.INVESTMENT_MONTHLY_RUN_LIMIT, 300));
      } catch (err) {
        await store.finishRunError(userId, run.id, 'rejected', err instanceof ResearchError && err.status === 429 ? err.code : 'admission_unavailable');
        throw err;
      }
      if (controller.signal.aborted) throw new ResearchError(499, 'Research was cancelled.', 'cancelled');
      const result = await provider.research({ ...request, context }, { signal: controller.signal });
      const view = await store.completeRun(userId, run.id, result, { provider: provider.id });
      const usage = result.usage;
      if (usage.cost_usd !== null && usage.cost_usd <= 10000) {
        await db.query(`INSERT INTO llm_token_ledger (user_id, endpoint, model, input_tokens, output_tokens, cost_usd_cents, request_id)
                     VALUES ($1, $2, $3, $4, $5, $6, $7)`, [userId, '/api/ai/investment/research', result.model, usage.input_tokens, usage.output_tokens, Math.ceil(usage.cost_usd * 100), run.id]).catch(() => console.warn('[investment] cost ledger write failed'));
      }
      logEvent(userId, EVENTS.RESEARCH_COMPLETED, { run_id: run.id, agent: request.agent, state: result.state, duration_ms: Date.now() - started, sources: result.sources.length, leads: result.opportunities.length, cost_known: usage.cost_usd !== null });
      if (result.state === 'completed' && (await store.hasActivated(userId)) === 1) logEvent(userId, EVENTS.ACTIVATION, { agent: request.agent });
      if (!res.destroyed) res.json({ ...view, cached: false, remaining_today: quota.remaining_today });
    } catch (err) {
      const clientGone = res.destroyed || Boolean(res.socket?.destroyed);
      const cancelled = controller.signal.aborted && clientGone;
      const code = cancelled ? 'cancelled' : (err instanceof ResearchError ? err.code : 'internal');
      await store.finishRunError(userId, run.id, cancelled ? 'cancelled' : 'failed', code).catch(() => {});
      logEvent(userId, EVENTS.RESEARCH_FAILED, { run_id: run.id, agent: request.agent, code, status: err instanceof ResearchError ? err.status : 503 });
      if (clientGone) return;
      throw err;
    } finally {
      inflight -= 1;
      clearTimeout(timer);
      res.off('close', abort);
    }
  }));

  return router;
}

function defaultRouter() {
  const { authenticate } = require('../middleware/auth');
  const { attachSubscription } = require('../middleware/subscription');
  const db = require('../config/database');
  const { logEvent } = require('../lib/events');
  return buildInvestmentRouter({ db, authenticate, attachSubscription, logEvent });
}

// Built on first request so importing the factory in tests does not open a DB pool.
let defaultInstance = null;
function investmentRouter(req, res, next) {
  defaultInstance ||= defaultRouter();
  return defaultInstance(req, res, next);
}

module.exports = Object.assign(investmentRouter, { buildInvestmentRouter, EVENTS });
