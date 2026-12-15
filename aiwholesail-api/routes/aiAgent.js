/**
 * AIWholesail Agentic Real Estate OS — SSE streaming chat, Continual Memory,
 * Verifiable Rubric Rewards, Reinforcement Feedback, and Frontier Evals routes.
 */

const fs = require('node:fs');
const path = require('node:path');
const axios = require('axios');
const express = require('express');
const { query } = require('../config/database');
const { authenticate } = require('../middleware/auth');
const { asyncHandler } = require('../middleware/errorHandler');
const { attachSubscription, requireTierWithLimit } = require('../middleware/subscription');
const { checkLlmBudget } = require('../middleware/llmBudget');
const { logEvent, EVENTS } = require('../lib/events');
const { runRouter, AGENT_CAPABILITIES } = require('../lib/agent/router');
const { scoreAgentTurnRubric } = require('../lib/agent/verifiableRubric');
const {
  loadInvestorMemories,
  deleteInvestorMemory,
  autoCaptureImplicitMemories,
  generateCuriosityPrompts,
} = require('../lib/agent/investorMemory');
const { runFrontierEvalSuite } = require('../lib/agent/frontierEvals');
const {
  listSessions,
  loadSession,
  createSession,
  appendUserMessage,
  appendAssistantMessage,
  deleteSession,
} = require('../lib/agent/chatHistory');
const { runWithAgentContext } = require('../lib/agent/context');
const { executeWebMonitors } = require('../lib/agent/tools/webMonitors');
const {
  listUserMonitors,
  sweepDueMonitorsForUser,
  startMonitorBackgroundSweep,
} = require('../lib/agent/monitorScheduler');

const router = express.Router();

// Optional `.unref()`ed background sweep (automatically skipped in test runs)
startMonitorBackgroundSweep();

const FOUNDER_EMAIL = 'cpodea5@gmail.com';
const PERPLEXITY_FEATURES = ['agent_api', 'decisions_api', 'web_search', 'browser_agent'];
const DEFAULT_ENV_LOCAL_PATH = path.join(__dirname, '..', '.env.local');

let routeTestOverrides = null;

function getProviderStatusPayload() {
  const pplxKey = String(process.env.PERPLEXITY_API_KEY || process.env.PPLX_API_KEY || '').trim();
  const perplexityConfigured = pplxKey.length > 0;

  let activeProvider = 'none';
  if (perplexityConfigured) {
    activeProvider = 'perplexity';
  } else if (String(process.env.OPENAI_API_KEY || '').trim()) {
    activeProvider = 'openai';
  } else if (String(process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY || '').trim()) {
    activeProvider = 'gemini';
  } else if (String(process.env.ANTHROPIC_API_KEY || '').trim()) {
    activeProvider = 'anthropic';
  }

  return {
    perplexity_configured: perplexityConfigured,
    active_provider: activeProvider,
    key_hint: perplexityConfigured ? pplxKey.slice(-4) : null,
    features: [...PERPLEXITY_FEATURES],
  };
}

function canConfigurePerplexityKey(user, nodeEnv = process.env.NODE_ENV) {
  if (!user || !user.id) return false;
  const isProd = String(nodeEnv || '').toLowerCase() === 'production';
  if (!isProd) return true;
  return String(user.email || '').trim().toLowerCase() === FOUNDER_EMAIL;
}

async function validatePerplexityApiKey(rawKey, { httpPost = axios.post } = {}) {
  if (typeof rawKey !== 'string') {
    return { valid: false, error: 'api_key is required' };
  }
  const trimmed = rawKey.trim();
  if (!trimmed || trimmed.length < 12 || trimmed.length > 256) {
    return { valid: false, error: 'Invalid Perplexity API key length' };
  }
  if (/[\r\n\0]/.test(trimmed) || /\s/.test(trimmed)) {
    return { valid: false, error: 'API key must not contain whitespace or control characters' };
  }

  try {
    const resp = await httpPost(
      'https://api.perplexity.ai/chat/completions',
      {
        model: 'sonar',
        messages: [{ role: 'user', content: 'ping' }],
        max_tokens: 1,
      },
      {
        headers: {
          Authorization: `Bearer ${trimmed}`,
          'Content-Type': 'application/json',
        },
        timeout: 10_000,
        validateStatus: () => true,
      }
    );

    if (resp.status === 401 || resp.status === 403) {
      return { valid: false, error: `Perplexity API rejected key (HTTP ${resp.status})` };
    }
    if ((resp.status >= 200 && resp.status < 300) || resp.status === 429) {
      return { valid: true };
    }
    return {
      valid: false,
      error: `Unexpected Perplexity validation response (HTTP ${resp.status})`,
    };
  } catch (err) {
    return {
      valid: false,
      error: `Unable to reach Perplexity API to verify key: ${err.message || 'network error'}`,
    };
  }
}

function upsertEnvLocalVariable(filePath, keyName, value) {
  if (!/^[A-Z0-9_]+$/.test(keyName)) {
    throw new Error('Invalid env variable name');
  }
  if (/[\r\n\0]/.test(value)) {
    throw new Error('Invalid characters in env value');
  }

  let existing = '';
  try {
    existing = fs.readFileSync(filePath, 'utf8');
  } catch (err) {
    if (err.code !== 'ENOENT') throw err;
  }

  const linePattern = new RegExp(`^(?:export\\s+)?${keyName}=.*$`, 'm');
  const nextLine = `${keyName}=${value}`;
  let updated;
  if (linePattern.test(existing)) {
    updated = existing.replace(linePattern, nextLine);
  } else {
    const prefix = existing.length > 0 && !existing.endsWith('\n') ? `${existing}\n` : existing;
    updated = `${prefix}${nextLine}\n`;
  }

  fs.writeFileSync(filePath, updated, { encoding: 'utf8', mode: 0o600 });
}

function isMessagesArrayValid(m) {
  if (!Array.isArray(m) || m.length === 0 || m.length > 40) return false;
  for (const msg of m) {
    if (!msg || typeof msg !== 'object') return false;
    if (msg.role !== 'user' && msg.role !== 'assistant') return false;
    if (typeof msg.content !== 'string' && !Array.isArray(msg.content)) return false;
    if (typeof msg.content === 'string' && msg.content.length > 8000) return false;
  }
  return true;
}

function lastUserText(messages) {
  for (let i = messages.length - 1; i >= 0; i--) {
    if (messages[i].role === 'user' && typeof messages[i].content === 'string') {
      return messages[i].content;
    }
  }
  return '';
}

function appendParagraphBreakIfNeeded(text) {
  if (!text || text.length === 0 || text.endsWith('\n\n')) return text;
  return text.endsWith('\n') ? `${text}\n` : `${text}\n\n`;
}

function createStreamAccumulator({ send, lastUser = '' }) {
  const accumulated = {
    text: '',
    citations: [],
    tool_events: [],
    artifacts: [],
  };

  const wrappedSend = (ev) => {
    if (ev.type === 'text_start') {
      accumulated.text = appendParagraphBreakIfNeeded(accumulated.text);
    } else if (ev.type === 'text_delta' && typeof ev.delta === 'string') {
      accumulated.text += ev.delta;
    } else if (ev.type === 'citation' && ev.data) {
      accumulated.citations.push(ev.data);
    } else if (ev.type === 'tool_start' && ev.name) {
      accumulated.tool_events.push(ev.name);
    } else if (ev.type === 'artifact' && ev.artifact) {
      const { persistedData, ...liveArtifact } = ev.artifact;
      accumulated.artifacts.push({
        ...liveArtifact,
        data: persistedData || liveArtifact.data,
      });
      send({ type: 'artifact', artifact: liveArtifact });
      return;
    } else if (ev.type === 'done') {
      // Emit Verifiable Rubric Score + Curiosity Prompts right before done!
      const rubric = scoreAgentTurnRubric({
        userPrompt: lastUser,
        assistantText: accumulated.text,
        citations: accumulated.citations,
        toolEvents: accumulated.tool_events,
        artifacts: accumulated.artifacts,
      });
      const curiosity = generateCuriosityPrompts({
        userPrompt: lastUser,
        toolEvents: accumulated.tool_events,
        artifacts: accumulated.artifacts,
      });
      send({ type: 'rubric', rubric });
      send({ type: 'curiosity_prompts', prompts: curiosity });
    }
    send(ev);
  };

  return { accumulated, wrappedSend };
}

// -------------------------------------------------------------------------
// GET /api/ai/agent/capabilities
// -------------------------------------------------------------------------
router.get('/capabilities', authenticate, (req, res) => {
  res.json(AGENT_CAPABILITIES);
});

// -------------------------------------------------------------------------
// GET /api/ai/agent/provider-status — live Perplexity & multi-provider status
// -------------------------------------------------------------------------
const authMiddleware = (req, res, next) => {
  if (typeof routeTestOverrides?.authenticate === 'function') {
    return routeTestOverrides.authenticate(req, res, next);
  }
  return authenticate(req, res, next);
};

router.get('/provider-status', authMiddleware, (req, res) => {
  res.json(getProviderStatusPayload());
});

// -------------------------------------------------------------------------
// POST /api/ai/agent/perplexity-key — live hot-reload + .env.local persistence
// -------------------------------------------------------------------------
router.post(
  '/perplexity-key',
  authMiddleware,
  asyncHandler(async (req, res) => {
    const effectiveEnv = routeTestOverrides?.nodeEnv ?? process.env.NODE_ENV;
    if (!canConfigurePerplexityKey(req.user, effectiveEnv)) {
      return res.status(403).json({
        error: 'Only founder account can update Perplexity API configuration in production',
      });
    }

    const rawKey = typeof req.body?.api_key === 'string' ? req.body.api_key.trim() : '';
    if (!rawKey) {
      return res.status(400).json({ error: 'api_key is required' });
    }

    const checkFn = routeTestOverrides?.validateKeyFn || validatePerplexityApiKey;
    const verification = await checkFn(rawKey);
    if (!verification?.valid) {
      return res.status(400).json({
        error: verification?.error || 'Invalid Perplexity API key',
      });
    }

    const envLocalPath = routeTestOverrides?.envLocalPath || DEFAULT_ENV_LOCAL_PATH;
    upsertEnvLocalVariable(envLocalPath, 'PERPLEXITY_API_KEY', rawKey);
    process.env.PERPLEXITY_API_KEY = rawKey;

    return res.status(200).json({
      saved: true,
      ...getProviderStatusPayload(),
      persisted_to: '.env.local',
    });
  })
);

// -------------------------------------------------------------------------
// GET /api/ai/agent/evals — Frontier Evals benchmark runner
// -------------------------------------------------------------------------
router.get(
  '/evals',
  authenticate,
  asyncHandler(async (req, res) => {
    const suite = runFrontierEvalSuite();
    let regressionCount = 0;
    try {
      const r = await query(
        'SELECT COUNT(*)::int AS cnt FROM agent_feedback_trajectories WHERE user_id = $1 AND is_regression = TRUE',
        [req.user.id]
      );
      regressionCount = r.rows[0]?.cnt || 0;
    } catch { /* table optional */ }
    res.json({ ...suite, captured_user_regressions: regressionCount });
  })
);

// -------------------------------------------------------------------------
// GET & DELETE /api/ai/agent/memories — Continual Learning Memory Store
// -------------------------------------------------------------------------
router.get(
  '/memories',
  authenticate,
  asyncHandler(async (req, res) => {
    const memories = await loadInvestorMemories(req.user.id, 30);
    res.json({ memories });
  })
);

router.delete(
  '/memories/:key',
  authenticate,
  asyncHandler(async (req, res) => {
    const deleted = await deleteInvestorMemory(req.user.id, req.params.key);
    res.json({ deleted });
  })
);

// -------------------------------------------------------------------------
// Standing Web & Docket Monitors — list, 1-click check, and due sweep
// -------------------------------------------------------------------------
router.get(
  '/monitors',
  authMiddleware,
  asyncHandler(async (req, res) => {
    const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 20, 1), 100);
    const { monitors } = await listUserMonitors(req.user.id, limit);
    return res.status(200).json({ monitors });
  })
);

router.post(
  '/monitors/sweep-due',
  authMiddleware,
  asyncHandler(async (req, res) => {
    const tier = req.user?.subscription_tier || req.subscription?.tier || 'free';
    const { swept_count, results } = await sweepDueMonitorsForUser(req.user.id, tier);
    const { monitors } = await listUserMonitors(req.user.id);
    return res.status(200).json({ swept_count, results, monitors });
  })
);

router.post(
  '/monitors/:id/run',
  authMiddleware,
  asyncHandler(async (req, res) => {
    const tier = req.user?.subscription_tier || req.subscription?.tier || 'free';
    let run_result;
    try {
      run_result = await runWithAgentContext(
        {
          user: {
            id: req.user.id,
            email: req.user.email,
            fullName: req.user.fullName || req.user.full_name || null,
          },
          userId: req.user.id,
          tier,
        },
        () => executeWebMonitors({ action: 'run_monitor_now', monitor_id: req.params.id })
      );
    } catch (err) {
      if (/not found/i.test(err?.message || '')) {
        return res.status(404).json({ error: err.message });
      }
      throw err;
    }

    const { monitors } = await listUserMonitors(req.user.id);
    return res.status(200).json({ run_result, monitors });
  })
);

// -------------------------------------------------------------------------
// POST /api/ai/agent/feedback — Real-Usage Reinforcement Reward Signal
// -------------------------------------------------------------------------
router.post(
  '/feedback',
  authenticate,
  asyncHandler(async (req, res) => {
    const {
      session_id,
      prompt_text,
      response_text,
      effort_level,
      model_used,
      tools_invoked,
      rubric_score,
      rubric_breakdown,
      user_rating,
      outcome_tag,
      notes,
    } = req.body || {};

    if (!['up', 'down', 'deal_closed', 'saved_time'].includes(user_rating)) {
      return res.status(400).json({ error: 'Invalid user_rating' });
    }

    const isRegression = user_rating === 'down';
    try {
      const ins = await query(
        `INSERT INTO agent_feedback_trajectories
           (user_id, session_id, prompt_text, response_text, effort_level, model_used,
            tools_invoked, rubric_score, rubric_breakdown, user_rating, outcome_tag, notes, is_regression)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)
         RETURNING id, user_rating, is_regression, created_at`,
        [
          req.user.id,
          session_id || null,
          String(prompt_text || '').slice(0, 4000),
          String(response_text || '').slice(0, 8000),
          effort_level || 'balanced',
          model_used || null,
          JSON.stringify(tools_invoked || []),
          rubric_score ?? null,
          rubric_breakdown ? JSON.stringify(rubric_breakdown) : null,
          user_rating,
          outcome_tag || null,
          notes ? String(notes).slice(0, 1000) : null,
          isRegression,
        ]
      );
      return res.status(201).json({ recorded: true, feedback: ins.rows[0] });
    } catch (err) {
      return res.status(200).json({ recorded: false, note: err.message });
    }
  })
);

// -------------------------------------------------------------------------
// GET /api/ai/agent/context-summary — live Deal Room, Memory & CRM pulse
// -------------------------------------------------------------------------
router.get(
  '/context-summary',
  authenticate,
  attachSubscription,
  asyncHandler(async (req, res) => {
    const userId = req.user.id;
    const tier = String(req.subscription?.tier || 'pro').toLowerCase();

    const safeQuery = async (sql, params) => {
      try {
        return await query(sql, params);
      } catch {
        return { rows: [] };
      }
    };

    const [
      stageRows,
      recentLeads,
      buyerCount,
      alertRows,
      contractRows,
      favCount,
      seqCount,
      skipUsed,
      memories,
    ] = await Promise.all([
      safeQuery('SELECT status, COUNT(*)::int AS cnt FROM leads WHERE user_id = $1 GROUP BY status', [userId]),
      safeQuery(
        `SELECT l.id, l.property_id, l.status, l.property_data, l.updated_at, ls.overall_score
           FROM leads l
           LEFT JOIN lead_scoring ls ON l.id = ls.lead_id
          WHERE l.user_id = $1
          ORDER BY COALESCE(ls.overall_score, 0) DESC, l.updated_at DESC
          LIMIT 5`,
        [userId]
      ),
      safeQuery('SELECT COUNT(*)::int AS cnt FROM buyers WHERE user_id = $1', [userId]),
      safeQuery(
        `SELECT COUNT(*)::int AS total,
                COUNT(*) FILTER (WHERE is_active = TRUE)::int AS active
           FROM property_alerts
          WHERE user_id = $1`,
        [userId]
      ),
      safeQuery(
        `SELECT id, contract_type, contract_data, created_at
           FROM contracts
          WHERE user_id = $1
          ORDER BY created_at DESC
          LIMIT 4`,
        [userId]
      ),
      safeQuery('SELECT COUNT(*)::int AS cnt FROM favorites WHERE user_id = $1', [userId]),
      safeQuery("SELECT COUNT(*)::int AS cnt FROM lead_sequences WHERE user_id = $1 AND status = 'active'", [userId]),
      safeQuery(
        `SELECT COUNT(*)::int AS cnt
           FROM skip_trace_lookups
          WHERE user_id = $1
            AND served_from_cache = false
            AND created_at >= date_trunc('month', NOW())`,
        [userId]
      ),
      loadInvestorMemories(userId, 10),
    ]);

    const stages = { new: 0, contacted: 0, negotiating: 0, under_contract: 0, closed: 0, dead: 0 };
    let totalLeads = 0;
    for (const r of stageRows.rows) {
      stages[r.status] = r.cnt;
      totalLeads += r.cnt;
    }

    const skipLimit = tier === 'elite' ? 200 : tier === 'pro' ? 25 : 0;

    res.json({
      tier,
      memories,
      pipeline: {
        total: totalLeads,
        stages,
        hot_leads: recentLeads.rows.map((l) => ({
          id: l.id,
          address: l.property_data?.address || l.property_id,
          price: l.property_data?.price ?? null,
          arv: l.property_data?.arv ?? l.property_data?.zestimate ?? null,
          status: l.status,
          score: l.overall_score ? Number(l.overall_score) : null,
        })),
      },
      buyers: { total: buyerCount.rows[0]?.cnt || 0 },
      alerts: {
        total: alertRows.rows[0]?.total || 0,
        active: alertRows.rows[0]?.active || 0,
      },
      contracts: {
        recent: contractRows.rows.map((c) => ({
          id: c.id,
          contract_type: c.contract_type,
          address: c.contract_data?.propertyAddress || 'Proof of Funds',
          created_at: c.created_at,
        })),
      },
      favorites: { total: favCount.rows[0]?.cnt || 0 },
      sequences: { active_enrollments: seqCount.rows[0]?.cnt || 0 },
      skip_trace: { used: skipUsed.rows[0]?.cnt || 0, limit: skipLimit },
    });
  })
);

// -------------------------------------------------------------------------
// POST /api/ai/agent/chat — main SSE endpoint
// -------------------------------------------------------------------------
router.post(
  '/chat',
  authenticate,
  attachSubscription,
  checkLlmBudget(),
  requireTierWithLimit({
    eventType: 'ai_agent_chat',
    proMonthly: 150,
    featureLabel: 'AI Agent',
  }),
  asyncHandler(async (req, res) => {
    if (process.env.AI_AGENT_ENABLED === 'false') {
      return res.status(503).json({ error: 'AI Agent temporarily disabled' });
    }

    const { messages, session_id, effort = 'balanced' } = req.body || {};
    if (!isMessagesArrayValid(messages)) {
      return res.status(400).json({ error: 'Invalid messages array' });
    }

    let session = null;
    const lastUser = lastUserText(messages);
    try {
      if (session_id) {
        const loaded = await loadSession(session_id, req.user.id);
        if (loaded) session = loaded.session;
      }
      if (!session) {
        session = await createSession(req.user.id, lastUser);
      }
      if (lastUser) {
        await appendUserMessage(session.id, lastUser);
        void autoCaptureImplicitMemories(req.user.id, lastUser);
      }
    } catch (err) {
      console.error(`[aiAgent] session persistence failed: ${err.message}`);
    }

    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders?.();

    const ac = new AbortController();
    req.on('close', () => ac.abort());

    const send = (ev) => {
      try {
        res.write(`data: ${JSON.stringify(ev)}\n\n`);
      } catch { /* socket closed */ }
    };

    const AGENT_WALL_CLOCK_MS = parseInt(process.env.AI_AGENT_TIMEOUT_MS || '90000', 10);
    const wallClockTimer = setTimeout(() => {
      try { send({ type: 'error', message: `Agent timed out after ${AGENT_WALL_CLOCK_MS}ms` }); } catch {}
      ac.abort();
    }, AGENT_WALL_CLOCK_MS);

    send({ type: 'ready' });
    if (session) send({ type: 'session', id: session.id, title: session.title });

    logEvent(req.user.id, EVENTS.AI_AGENT_CHAT, {
      message_count: messages.length,
      session_id: session?.id || null,
      effort,
      last_user_chars: lastUser.length,
    });

    const { accumulated, wrappedSend } = createStreamAccumulator({ send, lastUser });

    try {
      await runRouter({
        messages,
        signal: ac.signal,
        onEvent: wrappedSend,
        user: {
          id: req.user.id,
          email: req.user.email,
          fullName: req.user.fullName || req.user.full_name || null,
        },
        tier: req.subscription?.tier || 'pro',
        effort,
      });
    } catch (err) {
      send({ type: 'error', message: err.message || 'router error' });
    } finally {
      clearTimeout(wallClockTimer);
      if (session && (accumulated.text.trim() || accumulated.artifacts.length > 0)) {
        try {
          await appendAssistantMessage(session.id, accumulated);
        } catch (err) {
          console.error(`[aiAgent] assistant persist failed: ${err.message}`);
        }
      }
      try { res.end(); } catch { /* socket closed */ }
    }
  })
);

router.get(
  '/sessions',
  authenticate,
  asyncHandler(async (req, res) => {
    const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 25, 1), 50);
    const sessions = await listSessions(req.user.id, limit);
    res.json({ sessions });
  })
);

router.get(
  '/sessions/:id',
  authenticate,
  asyncHandler(async (req, res) => {
    const data = await loadSession(req.params.id, req.user.id);
    if (!data) return res.status(404).json({ error: 'Session not found' });
    res.json(data);
  })
);

router.delete(
  '/sessions/:id',
  authenticate,
  asyncHandler(async (req, res) => {
    const ok = await deleteSession(req.params.id, req.user.id);
    if (!ok) return res.status(404).json({ error: 'Session not found' });
    res.json({ deleted: true });
  })
);

router.getProviderStatusPayload = getProviderStatusPayload;
router.canConfigurePerplexityKey = canConfigurePerplexityKey;
router.validatePerplexityApiKey = validatePerplexityApiKey;
router.upsertEnvLocalVariable = upsertEnvLocalVariable;
router.createStreamAccumulator = createStreamAccumulator;
router._setTestOverrides = (overrides = null) => {
  routeTestOverrides = overrides;
};

module.exports = router;
