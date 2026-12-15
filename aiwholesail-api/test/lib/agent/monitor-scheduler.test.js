const { test, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const http = require('node:http');
const express = require('express');

const trackedIntervals = [];
const origSetInterval = global.setInterval;
global.setInterval = (...args) => {
  const handle = origSetInterval(...args);
  trackedIntervals.push(handle);
  return handle;
};

const { pool } = require('../../../config/database');
const { setWebMonitorsTestOverrides } = require('../../../lib/agent/tools/webMonitors');
const {
  isMonitorDue,
  deriveRunStatus,
  listUserMonitors,
  sweepDueMonitorsForUser,
  sweepAllDueMonitors,
  startMonitorBackgroundSweep,
  stopMonitorBackgroundSweep,
  setMonitorSchedulerTestOverrides,
} = require('../../../lib/agent/monitorScheduler');
const aiAgentRouter = require('../../../routes/aiAgent');

beforeEach(() => {
  setWebMonitorsTestOverrides(null);
  setMonitorSchedulerTestOverrides(null);
  aiAgentRouter._setTestOverrides(null);
  stopMonitorBackgroundSweep();
});

after(async () => {
  setWebMonitorsTestOverrides(null);
  setMonitorSchedulerTestOverrides(null);
  aiAgentRouter._setTestOverrides(null);
  stopMonitorBackgroundSweep();
  global.setInterval = origSetInterval;
  for (const handle of trackedIntervals) {
    handle?.unref?.();
  }
  await pool.end().catch(() => {});
});

/**
 * Deterministic in-memory mock for `agent_web_monitors` & `agent_web_monitor_runs`
 * supporting both `webMonitors.js` queries and `monitorScheduler.js` LATERAL queries.
 */
function createSchedulerMockDb(seedMonitors = [], seedRuns = []) {
  const monitors = new Map();
  const runs = [...seedRuns];

  for (const m of seedMonitors) {
    monitors.set(m.id, { ...m });
  }

  const dbQuery = async (sql, params = []) => {
    const norm = sql.replace(/\s+/g, ' ').trim();

    if (/LEFT JOIN LATERAL/i.test(norm) && /FROM agent_web_monitors m/i.test(norm)) {
      const [userId, limit = 20] = params;
      const matching = [...monitors.values()]
        .filter((m) => m.user_id === userId)
        .sort(
          (a, b) =>
            Number(b.is_active) - Number(a.is_active) ||
            String(b.created_at).localeCompare(String(a.created_at))
        )
        .slice(0, Number(limit) || 20)
        .map((m) => {
          const latestRun = runs
            .filter((r) => r.monitor_id === m.id)
            .sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)))[0];
          return {
            ...m,
            latest_run_id: latestRun?.id || null,
            latest_run_changed: latestRun ? Boolean(latestRun.changed) : null,
            latest_run_findings: latestRun?.findings ?? null,
            latest_run_created_at: latestRun?.created_at || null,
          };
        });
      return { rows: matching };
    }

    if (/LEFT JOIN subscribers s/i.test(norm) && /FROM agent_web_monitors m/i.test(norm)) {
      const active = [...monitors.values()]
        .filter((m) => m.is_active === true)
        .map((m) => ({ ...m, subscription_tier: 'elite' }));
      return { rows: active };
    }

    if (/^INSERT INTO agent_web_monitor_runs/i.test(norm)) {
      const [monitor_id, changed, findings, citationsJson] = params;
      const row = {
        id: crypto.randomUUID(),
        monitor_id,
        changed: Boolean(changed),
        findings,
        citations: JSON.parse(citationsJson || '[]'),
        created_at: new Date().toISOString(),
      };
      runs.unshift(row);
      return { rows: [{ ...row }] };
    }

    if (/^UPDATE agent_web_monitors SET last_snapshot_hash/i.test(norm)) {
      const [last_snapshot_hash, last_summary, id] = params;
      const existing = monitors.get(id);
      if (!existing) return { rows: [] };
      const nowIso = new Date().toISOString();
      const updated = {
        ...existing,
        last_snapshot_hash,
        last_summary,
        last_run_at: nowIso,
        updated_at: nowIso,
      };
      monitors.set(id, updated);
      return { rows: [{ ...updated }] };
    }

    if (/^UPDATE agent_web_monitors SET last_run_at/i.test(norm)) {
      const [id] = params;
      const existing = monitors.get(id);
      if (!existing) return { rows: [] };
      const nowIso = new Date().toISOString();
      const updated = { ...existing, last_run_at: nowIso, updated_at: nowIso };
      monitors.set(id, updated);
      return { rows: [{ ...updated }] };
    }

    if (/FROM agent_web_monitor_runs WHERE monitor_id = \$1/i.test(norm)) {
      const [monitor_id] = params;
      const found = runs.filter((r) => r.monitor_id === monitor_id);
      return { rows: found.slice(0, 1) };
    }

    if (/FROM agent_web_monitors WHERE id = \$1 AND user_id = \$2/i.test(norm)) {
      const [id, user_id] = params;
      const existing = monitors.get(id);
      if (!existing || existing.user_id !== user_id) return { rows: [] };
      return { rows: [{ ...existing }] };
    }

    if (/FROM agent_web_monitors WHERE user_id = \$1/i.test(norm)) {
      const [user_id] = params;
      const userMons = [...monitors.values()].filter((m) => m.user_id === user_id);
      return { rows: userMons };
    }

    throw new Error(`Unhandled SQL in monitor-scheduler test mock: ${norm}`);
  };

  return { dbQuery, monitors, runs };
}

test('isMonitorDue evaluates null last_run_at, hourly, daily, weekly, and is_active=false thresholds', () => {
  const now = new Date('2026-11-17T18:00:00.000Z');

  // 1. Never run (`last_run_at: null`) -> true when active
  assert.equal(
    isMonitorDue({ is_active: true, schedule: 'daily', last_run_at: null }, now),
    true
  );

  // 2. Inactive (`is_active: false`) -> always false even if never run or 30 days overdue
  assert.equal(
    isMonitorDue({ is_active: false, schedule: 'hourly', last_run_at: null }, now),
    false
  );
  assert.equal(
    isMonitorDue(
      { is_active: false, schedule: 'daily', last_run_at: '2026-10-01T00:00:00.000Z' },
      now
    ),
    false
  );

  // 3. Hourly: 59m59s -> false; 60m -> true
  assert.equal(
    isMonitorDue(
      { is_active: true, schedule: 'hourly', last_run_at: '2026-11-17T17:00:01.000Z' },
      now
    ),
    false
  );
  assert.equal(
    isMonitorDue(
      { is_active: true, schedule: 'hourly', last_run_at: '2026-11-17T17:00:00.000Z' },
      now
    ),
    true
  );

  // 4. Daily: 23h59m -> false; 24h -> true
  assert.equal(
    isMonitorDue(
      { is_active: true, schedule: 'daily', last_run_at: '2026-11-16T18:01:00.000Z' },
      now
    ),
    false
  );
  assert.equal(
    isMonitorDue(
      { is_active: true, schedule: 'daily', last_run_at: '2026-11-16T18:00:00.000Z' },
      now
    ),
    true
  );

  // 5. Weekly: 6d23h -> false; 7d -> true
  assert.equal(
    isMonitorDue(
      { is_active: true, schedule: 'weekly', last_run_at: '2026-11-10T19:00:00.000Z' },
      now
    ),
    false
  );
  assert.equal(
    isMonitorDue(
      { is_active: true, schedule: 'weekly', last_run_at: '2026-11-10T18:00:00.000Z' },
      now
    ),
    true
  );
});

test('sweepDueMonitorsForUser runs only due active monitors via setWebMonitorsTestOverrides without external network', async () => {
  const userId = 'u-sweep-founder';
  const freshIso = new Date(Date.now() - 10 * 60 * 1000).toISOString(); // 10m ago (not due for daily)
  const overdueIso = new Date(Date.now() - 26 * 60 * 60 * 1000).toISOString(); // 26h ago (due for daily)

  const { dbQuery, runs } = createSchedulerMockDb([
    {
      id: 'mon-never-run',
      user_id: userId,
      monitor_type: 'search_news',
      name: 'Phoenix 85032 Distressed & Rezoning Pulse',
      target_url_or_query: 'Phoenix 85032 residential zoning multifamily',
      domain_filter: ['-reddit.com'],
      schedule: 'daily',
      is_active: true,
      last_snapshot_hash: null,
      last_summary: null,
      last_run_at: null,
      created_at: '2026-11-17T10:00:00.000Z',
      updated_at: '2026-11-17T10:00:00.000Z',
    },
    {
      id: 'mon-overdue',
      user_id: userId,
      monitor_type: 'search_news',
      name: 'Tampa 33604 Foreclosure & Insurance Market Shift',
      target_url_or_query: 'Hillsborough County Tampa 33604 foreclosure filings',
      domain_filter: ['-reddit.com'],
      schedule: 'daily',
      is_active: true,
      last_snapshot_hash: 'oldhash123',
      last_summary: 'Previous summary',
      last_run_at: overdueIso,
      created_at: '2026-11-15T10:00:00.000Z',
      updated_at: overdueIso,
    },
    {
      id: 'mon-fresh',
      user_id: userId,
      monitor_type: 'search_news',
      name: 'Freshly Checked Monitor',
      target_url_or_query: 'Austin TX zoning',
      domain_filter: [],
      schedule: 'daily',
      is_active: true,
      last_snapshot_hash: 'freshhash',
      last_summary: 'Fresh summary',
      last_run_at: freshIso,
      created_at: '2026-11-17T09:00:00.000Z',
      updated_at: freshIso,
    },
    {
      id: 'mon-paused',
      user_id: userId,
      monitor_type: 'search_news',
      name: 'Paused Monitor',
      target_url_or_query: 'Paused query',
      domain_filter: [],
      schedule: 'hourly',
      is_active: false,
      last_snapshot_hash: null,
      last_summary: null,
      last_run_at: null,
      created_at: '2026-11-17T08:00:00.000Z',
      updated_at: '2026-11-17T08:00:00.000Z',
    },
  ]);

  let groundedCalls = 0;
  setWebMonitorsTestOverrides({
    dbQuery,
    queryPerplexityGrounded: async ({ prompt }) => {
      groundedCalls += 1;
      return {
        configured: true,
        model: 'sonar',
        answer: `Grounded catalyst brief #${groundedCalls} for ${prompt.slice(0, 40)}`,
        citations: ['https://www.phoenix.gov/planning', 'https://hillsboroughcounty.org/news'],
      };
    },
  });

  // First sweep executes ONLY the 2 due active monitors (`mon-never-run` first, then `mon-overdue`)
  const firstSweep = await sweepDueMonitorsForUser(userId, 'elite', 3);
  assert.equal(firstSweep.swept_count, 2);
  assert.equal(groundedCalls, 2);
  assert.deepEqual(
    firstSweep.results.map((r) => r.monitor_id),
    ['mon-never-run', 'mon-overdue']
  );
  assert.ok(firstSweep.results.every((r) => r.ok === true && r.latest_run?.status === 'succeeded'));
  assert.equal(runs.length, 2);

  // Immediate second sweep finds 0 due monitors because `last_run_at` was updated
  const secondSweep = await sweepDueMonitorsForUser(userId, 'elite', 3);
  assert.equal(secondSweep.swept_count, 0);
  assert.equal(secondSweep.results.length, 0);
  assert.equal(groundedCalls, 2);
});

test('listUserMonitors, sweepAllDueMonitors, and REST routes (/monitors, /monitors/:id/run, /monitors/sweep-due) honor contract', async () => {
  const userId = 'u-route-test';
  const { dbQuery } = createSchedulerMockDb(
    [
      {
        id: 'mon-1',
        user_id: userId,
        monitor_type: 'search_news',
        name: 'Phoenix 85032 Distressed & Rezoning Pulse',
        target_url_or_query: 'Phoenix 85032 zoning',
        domain_filter: ['-pinterest.com'],
        schedule: 'daily',
        is_active: true,
        last_snapshot_hash: null,
        last_summary: null,
        last_run_at: null,
        created_at: '2026-11-17T10:00:00.000Z',
        updated_at: '2026-11-17T10:00:00.000Z',
      },
      {
        id: 'mon-2',
        user_id: userId,
        monitor_type: 'page_changelog',
        name: 'County Docket Watch',
        target_url_or_query: 'https://county.example.gov/docket',
        domain_filter: [],
        schedule: 'hourly',
        is_active: true,
        last_snapshot_hash: null,
        last_summary: null,
        last_run_at: new Date().toISOString(),
        created_at: '2026-11-17T09:00:00.000Z',
        updated_at: new Date().toISOString(),
      },
    ],
    [
      {
        id: 'run-blocked-1',
        monitor_id: 'mon-2',
        changed: false,
        findings: 'Monitor check halted (blocked_captcha): Cloudflare Turnstile detected.',
        citations: [],
        created_at: new Date().toISOString(),
      },
    ]
  );

  assert.equal(deriveRunStatus('Monitor check halted (blocked_captcha): Turnstile'), 'blocked_captcha');
  assert.equal(deriveRunStatus('Baseline snapshot established'), 'succeeded');

  setMonitorSchedulerTestOverrides({ dbQuery });
  setWebMonitorsTestOverrides({
    dbQuery,
    queryPerplexityGrounded: async () => ({
      configured: true,
      model: 'sonar',
      answer: '- **Phoenix 85032 Update:** New multifamily transit overlay approved.',
      citations: ['https://www.phoenix.gov/zoning'],
    }),
  });

  // Verify background timer guard skips in test mode and unrefs when forced
  assert.equal(startMonitorBackgroundSweep(60_000), null);
  const forcedTimer = startMonitorBackgroundSweep(60_000, { force: true });
  assert.ok(forcedTimer);
  stopMonitorBackgroundSweep();

  const app = express();
  app.use(express.json());
  app.use('/api/ai/agent', aiAgentRouter);
  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    // Unauthenticated -> 401
    const unauthRes = await fetch(`${baseUrl}/api/ai/agent/monitors`);
    assert.equal(unauthRes.status, 401);

    aiAgentRouter._setTestOverrides({
      authenticate: (req, _res, next) => {
        req.user = { id: userId, email: 'cpodea5@gmail.com', subscription_tier: 'elite' };
        next();
      },
    });

    // 1. GET /api/ai/agent/monitors
    const listRes = await fetch(`${baseUrl}/api/ai/agent/monitors`);
    assert.equal(listRes.status, 200);
    const listBody = await listRes.json();
    assert.equal(listBody.monitors.length, 2);
    assert.equal(listBody.monitors[0].id, 'mon-1');
    assert.equal(listBody.monitors[0].is_due, true);
    assert.equal(listBody.monitors[0].latest_status, null);
    assert.equal(listBody.monitors[1].id, 'mon-2');
    assert.equal(listBody.monitors[1].is_due, false);
    assert.equal(listBody.monitors[1].latest_status, 'blocked_captcha');

    // 2. POST /api/ai/agent/monitors/sweep-due
    const sweepRes = await fetch(`${baseUrl}/api/ai/agent/monitors/sweep-due`, {
      method: 'POST',
    });
    assert.equal(sweepRes.status, 200);
    const sweepBody = await sweepRes.json();
    assert.equal(sweepBody.swept_count, 1);
    assert.equal(sweepBody.results[0].monitor_id, 'mon-1');
    assert.equal(sweepBody.monitors[0].is_due, false);
    assert.equal(sweepBody.monitors[0].latest_status, 'succeeded');
    assert.equal(sweepBody.monitors[0].latest_changed, true);

    // 3. POST /api/ai/agent/monitors/:id/run (manual 1-click check)
    const runRes = await fetch(`${baseUrl}/api/ai/agent/monitors/mon-1/run`, {
      method: 'POST',
    });
    assert.equal(runRes.status, 200);
    const runBody = await runRes.json();
    assert.equal(runBody.run_result.action, 'run_monitor_now');
    assert.equal(runBody.run_result.monitor.id, 'mon-1');
    assert.equal(runBody.monitors.length, 2);

    // 4. Unknown monitor -> 404
    const missingRes = await fetch(`${baseUrl}/api/ai/agent/monitors/non-existent/run`, {
      method: 'POST',
    });
    assert.equal(missingRes.status, 404);

    // 5. sweepAllDueMonitors returns 0 now that all active monitors are fresh
    const globalSweep = await sweepAllDueMonitors(5);
    assert.equal(globalSweep.swept_count, 0);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});
