/**
 * Standing Real-Estate Web & Public-Record Monitor Scheduler.
 *
 * Evaluates monitor cadence (`hourly`, `daily`, `weekly`), queries user monitors
 * with latest `agent_web_monitor_runs` status via `LEFT JOIN LATERAL`, executes
 * on-demand due sweeps inside `runWithAgentContext`, and manages an `.unref()`ed
 * background interval sweep that never blocks CLI/test process exit.
 */

const { query: defaultDbQuery } = require('../../config/database');
const { runWithAgentContext } = require('./context');
const { executeWebMonitors } = require('./tools/webMonitors');

const SCHEDULE_THRESHOLDS_MS = {
  hourly: 60 * 60 * 1000,
  daily: 24 * 60 * 60 * 1000,
  weekly: 7 * 24 * 60 * 60 * 1000,
};

let schedulerTestOverrides = null;
let backgroundSweepTimer = null;
let sweepInFlight = false;

function setMonitorSchedulerTestOverrides(overrides = null) {
  schedulerTestOverrides = overrides;
}

function toIsoString(val) {
  if (!val) return null;
  if (val instanceof Date) return val.toISOString();
  const parsed = new Date(val);
  return Number.isNaN(parsed.getTime()) ? String(val) : parsed.toISOString();
}

function deriveRunStatus(findings) {
  if (typeof findings === 'string') {
    const haltedMatch = findings.match(/^Monitor check halted \(([a-z0-9_]+)\):/i);
    if (haltedMatch) {
      return haltedMatch[1].toLowerCase();
    }
  }
  return 'succeeded';
}

/**
 * Determine whether a monitor is currently due to run.
 *
 * @param {object} monitor
 * @param {Date|string|number} [now=new Date()]
 * @returns {boolean}
 */
function isMonitorDue(monitor, now = new Date()) {
  if (!monitor || monitor.is_active !== true) {
    return false;
  }
  if (!monitor.last_run_at) {
    return true;
  }

  const lastRunMs = new Date(monitor.last_run_at).getTime();
  if (Number.isNaN(lastRunMs)) {
    return true;
  }

  const nowMs = (now instanceof Date ? now : new Date(now)).getTime();
  if (Number.isNaN(nowMs)) {
    return false;
  }

  const thresholdMs = SCHEDULE_THRESHOLDS_MS[monitor.schedule] ?? SCHEDULE_THRESHOLDS_MS.daily;
  return nowMs - lastRunMs >= thresholdMs;
}

/**
 * List a user's monitors enriched with `is_due`, `latest_status`, and `latest_changed`.
 *
 * @param {string} userId
 * @param {number} [limit=20]
 */
async function listUserMonitors(userId, limit = 20) {
  const safeLimit = Math.min(Math.max(parseInt(limit, 10) || 20, 1), 100);
  const dbQuery = schedulerTestOverrides?.dbQuery || defaultDbQuery;
  const now = schedulerTestOverrides?.now ? new Date(schedulerTestOverrides.now) : new Date();

  const res = await dbQuery(
    `SELECT m.id,
            m.user_id,
            m.monitor_type,
            m.name,
            m.target_url_or_query,
            m.domain_filter,
            m.schedule,
            m.is_active,
            m.last_summary,
            m.last_run_at,
            m.created_at,
            m.updated_at,
            r.id AS latest_run_id,
            r.changed AS latest_run_changed,
            r.findings AS latest_run_findings,
            r.created_at AS latest_run_created_at
       FROM agent_web_monitors m
       LEFT JOIN LATERAL (
         SELECT id, changed, findings, created_at
           FROM agent_web_monitor_runs
          WHERE monitor_id = m.id
          ORDER BY created_at DESC
          LIMIT 1
       ) r ON TRUE
      WHERE m.user_id = $1
      ORDER BY m.is_active DESC, m.created_at DESC
      LIMIT $2`,
    [userId, safeLimit]
  );

  const monitors = (res.rows || []).map((row) => ({
    id: String(row.id),
    monitor_type: row.monitor_type === 'search_news' ? 'search_news' : 'page_changelog',
    name: String(row.name || ''),
    target_url_or_query: String(row.target_url_or_query || ''),
    domain_filter: Array.isArray(row.domain_filter) ? row.domain_filter : [],
    schedule: ['hourly', 'daily', 'weekly'].includes(row.schedule) ? row.schedule : 'daily',
    is_active: Boolean(row.is_active),
    last_summary: row.last_summary ? String(row.last_summary) : null,
    last_run_at: toIsoString(row.last_run_at || row.latest_run_created_at),
    is_due: isMonitorDue(row, now),
    latest_status: row.latest_run_id
      ? deriveRunStatus(row.latest_run_findings)
      : row.last_run_at
        ? 'succeeded'
        : null,
    latest_changed: row.latest_run_id ? Boolean(row.latest_run_changed) : false,
  }));

  return { monitors };
}

function compareMonitorUrgency(a, b) {
  if (!a.last_run_at && !b.last_run_at) return 0;
  if (!a.last_run_at) return -1;
  if (!b.last_run_at) return 1;
  return new Date(a.last_run_at).getTime() - new Date(b.last_run_at).getTime();
}

/**
 * Sweep due monitors for a single user via `executeWebMonitors({ action: 'run_monitor_now' })`.
 *
 * @param {string} userId
 * @param {string} [tier='elite']
 * @param {number} [maxToRun=3]
 */
async function sweepDueMonitorsForUser(userId, tier = 'elite', maxToRun = 3) {
  const normalizedTier = String(tier || 'elite').toLowerCase();
  const cap = Math.max(0, parseInt(maxToRun, 10) || 0);
  if (!userId || cap === 0) {
    return { swept_count: 0, results: [] };
  }

  const now = schedulerTestOverrides?.now ? new Date(schedulerTestOverrides.now) : new Date();
  const ctx = { user: { id: userId }, userId, tier: normalizedTier };

  const listed = await runWithAgentContext(ctx, () =>
    executeWebMonitors({ action: 'list_monitors' }, schedulerTestOverrides)
  );

  const dueMonitors = (listed?.monitors || [])
    .filter((m) => isMonitorDue(m, now))
    .sort(compareMonitorUrgency)
    .slice(0, cap);

  const results = [];
  for (const mon of dueMonitors) {
    try {
      const runResult = await runWithAgentContext(ctx, () =>
        executeWebMonitors(
          { action: 'run_monitor_now', monitor_id: mon.id },
          schedulerTestOverrides
        )
      );
      results.push({
        monitor_id: mon.id,
        name: mon.name,
        ok: true,
        monitor: runResult.monitor,
        latest_run: runResult.latest_run,
      });
    } catch (err) {
      results.push({
        monitor_id: mon.id,
        name: mon.name,
        ok: false,
        error: err?.message || 'Monitor check failed',
      });
    }
  }

  const sweptCount = results.filter((r) => r.ok).length;
  return {
    swept_count: sweptCount,
    results,
  };
}

/**
 * Sweep due active monitors across all users (capped per tick to bound API usage).
 *
 * @param {number} [maxTotal=5]
 */
async function sweepAllDueMonitors(maxTotal = 5) {
  const cap = Math.max(0, parseInt(maxTotal, 10) || 0);
  if (cap === 0) {
    return { swept_count: 0, results: [] };
  }

  const dbQuery = schedulerTestOverrides?.dbQuery || defaultDbQuery;
  const now = schedulerTestOverrides?.now ? new Date(schedulerTestOverrides.now) : new Date();

  const res = await dbQuery(
    `SELECT m.id,
            m.user_id,
            m.name,
            m.schedule,
            m.is_active,
            m.last_run_at,
            COALESCE(s.subscription_tier, 'pro') AS subscription_tier
       FROM agent_web_monitors m
       LEFT JOIN subscribers s
              ON s.user_id = m.user_id
             AND s.subscribed = TRUE
      WHERE m.is_active = TRUE
      ORDER BY m.last_run_at ASC NULLS FIRST, m.created_at ASC
      LIMIT 50`
  );

  const dueRows = (res.rows || [])
    .filter((row) => isMonitorDue(row, now))
    .slice(0, cap);

  const results = [];
  for (const row of dueRows) {
    const userId = String(row.user_id);
    const tier = String(row.subscription_tier || 'pro').toLowerCase();
    try {
      const runResult = await runWithAgentContext(
        { user: { id: userId }, userId, tier },
        () =>
          executeWebMonitors(
            { action: 'run_monitor_now', monitor_id: String(row.id) },
            schedulerTestOverrides
          )
      );
      results.push({
        monitor_id: String(row.id),
        user_id: userId,
        name: String(row.name || ''),
        ok: true,
        monitor: runResult.monitor,
        latest_run: runResult.latest_run,
      });
    } catch (err) {
      results.push({
        monitor_id: String(row.id),
        user_id: userId,
        name: String(row.name || ''),
        ok: false,
        error: err?.message || 'Monitor check failed',
      });
    }
  }

  const sweptCount = results.filter((r) => r.ok).length;
  return {
    swept_count: sweptCount,
    results,
  };
}

function isTestRuntime() {
  return (
    String(process.env.NODE_ENV || '').toLowerCase() === 'test' ||
    Boolean(process.env.NODE_TEST_CONTEXT) ||
    process.execArgv.includes('--test')
  );
}

/**
 * Start a periodic background sweep using an `.unref()`ed timer so CLI scripts
 * and test runners are never kept alive. Skips auto-start in test environments.
 *
 * @param {number} [intervalMs=900000]
 * @param {{ force?: boolean }} [options]
 */
function startMonitorBackgroundSweep(intervalMs = 15 * 60 * 1000, options = {}) {
  if (!options.force && (isTestRuntime() || process.env.MONITOR_SWEEP_DISABLED === 'true')) {
    return null;
  }
  if (backgroundSweepTimer) {
    return backgroundSweepTimer;
  }

  const safeIntervalMs = Math.max(5_000, Number(intervalMs) || 15 * 60 * 1000);
  const timer = setInterval(async () => {
    if (sweepInFlight) return;
    sweepInFlight = true;
    try {
      await sweepAllDueMonitors(5);
    } catch (err) {
      console.warn(`[monitorScheduler] Background sweep error: ${err?.message || err}`);
    } finally {
      sweepInFlight = false;
    }
  }, safeIntervalMs);

  if (typeof timer.unref === 'function') {
    timer.unref();
  }

  backgroundSweepTimer = timer;
  return timer;
}

function stopMonitorBackgroundSweep() {
  if (backgroundSweepTimer) {
    clearInterval(backgroundSweepTimer);
    backgroundSweepTimer = null;
  }
}

module.exports = {
  SCHEDULE_THRESHOLDS_MS,
  isMonitorDue,
  deriveRunStatus,
  listUserMonitors,
  sweepDueMonitorsForUser,
  sweepAllDueMonitors,
  startMonitorBackgroundSweep,
  stopMonitorBackgroundSweep,
  setMonitorSchedulerTestOverrides,
};
