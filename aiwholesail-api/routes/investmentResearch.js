'use strict';
const express = require('express');
const { createHash } = require('node:crypto');
const { authenticate } = require('../middleware/auth');
const { attachSubscription } = require('../middleware/subscription');
const { getClient, query } = require('../config/database');
const { ResearchError, parseRequest, research } = require('../lib/investment/research');
const { reserveAttempt, positiveLimit } = require('../lib/investment/quota');
const router = express.Router();
const cache = new Map();
const active = new Set();
const TTL = 5 * 60 * 1000;
const MAX_CACHE = 200;

router.post('/research', authenticate, attachSubscription, async (req, res) => {
  res.set('Cache-Control', 'no-store');
  const userId = req.user?.id;
  if (process.env.INVESTMENT_AGENT_ENABLED !== 'true' || !process.env.PERPLEXITY_API_KEY) {
    return res.status(503).json({ error: 'Investment research is not enabled yet.' });
  }
  if (!userId || !['trial', 'Pro', 'Elite'].includes(req.subscription?.tier)) {
    return res.status(403).json({ error: 'An active trial or subscription is required for research.' });
  }
  let request;
  try { request = parseRequest(req.body); }
  catch (err) { return res.status(400).json({ error: err.message }); }
  const key = createHash('sha256').update(JSON.stringify([userId, request])).digest('hex');
  const cached = cache.get(key);
  if (cached && cached.expires > Date.now()) return res.json({ ...cached.result, cached: true });
  if (active.has(userId)) return res.status(429).json({ error: 'A research request is already in progress.' });
  if (active.size >= 8) return res.status(429).json({ error: 'Research is busy. Try again shortly.' });
  active.add(userId);
  const controller = new AbortController();
  const abort = () => { if (!res.writableEnded) controller.abort(); };
  res.on('close', abort);
  const timer = setTimeout(() => controller.abort(), 45_000);
  try {
    const quota = await reserveAttempt(getClient, userId, req.subscription.tier, positiveLimit(process.env.INVESTMENT_MONTHLY_RUN_LIMIT, 300));
    if (controller.signal.aborted) throw new ResearchError(504, 'Research timed out. Please try again.');
    const result = await research(request, { apiKey: process.env.PERPLEXITY_API_KEY, signal: controller.signal });
    const usage = result.usage;
    // Provider-reported USD includes search tools; preserve existing unified ledger.
    if (usage.cost_usd !== null && usage.cost_usd <= 10000) {
      await query(`INSERT INTO llm_token_ledger (user_id, endpoint, model, input_tokens, output_tokens, cost_usd_cents)
                   VALUES ($1, $2, $3, $4, $5, $6)`, [userId, '/api/ai/investment/research', result.model, usage.input_tokens, usage.output_tokens, Math.ceil(usage.cost_usd * 100)]).catch(() => console.warn('[investment] cost ledger write failed'));
    }
    const { usage: _usage, ...publicResult } = result;
    const payload = { ...publicResult, location: request.location, agent: request.agent, ...quota };
    // Same account + identical query only; no cross-account cache or persistence.
    if (cache.size >= MAX_CACHE) cache.delete(cache.keys().next().value);
    cache.set(key, { expires: Date.now() + TTL, result: payload });
    if (!res.destroyed) res.json({ ...payload, cached: false });
  } catch (err) {
    if (res.destroyed) return;
    if (err instanceof ResearchError) return res.status(err.status).json({ error: err.message });
    console.warn('[investment] research admission or processing failed');
    res.status(503).json({ error: 'Research is temporarily unavailable. Please try again later.' });
  } finally {
    clearTimeout(timer);
    res.off('close', abort);
    active.delete(userId);
  }
});
module.exports = router;
