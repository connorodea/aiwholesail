const { test, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const crypto = require('node:crypto');
const dotenv = require('dotenv');
const { Client } = require('pg');

const trackedIntervals = [];
const origSetInterval = global.setInterval;
global.setInterval = (...args) => {
  const handle = origSetInterval(...args);
  trackedIntervals.push(handle);
  return handle;
};

const { pool } = require('../../../config/database');
const { runWithAgentContext } = require('../../../lib/agent/context');
const {
  webMonitors,
  executeWebMonitors,
  setWebMonitorsTestOverrides,
  normalizeDomainFilter,
  normalizePageSnapshotText,
  computeSnapshotHash,
  computeUnifiedLineDiff,
  fetchPublicPageSafely,
} = require('../../../lib/agent/tools/webMonitors');

beforeEach(() => {
  setWebMonitorsTestOverrides(null);
});

after(async () => {
  setWebMonitorsTestOverrides(null);
  global.setInterval = origSetInterval;
  for (const handle of trackedIntervals) {
    handle?.unref?.();
  }
  await pool.end().catch(() => {});
});

/**
 * Lightweight stateful mock for `agent_web_monitors` & `agent_web_monitor_runs`
 * so unit tests execute deterministically in milliseconds even without network/DB.
 */
function createInMemoryMonitorDb() {
  const monitors = new Map();
  const runs = [];

  const dbQuery = async (sql, params = []) => {
    const norm = sql.replace(/\s+/g, ' ').trim();

    if (/^INSERT INTO agent_web_monitors/i.test(norm)) {
      const [user_id, monitor_type, name, target_url_or_query, domainFilterJson, schedule] = params;
      const now = new Date().toISOString();
      const row = {
        id: crypto.randomUUID(),
        user_id,
        monitor_type,
        name,
        target_url_or_query,
        domain_filter: JSON.parse(domainFilterJson || '[]'),
        schedule,
        is_active: true,
        last_snapshot_hash: null,
        last_summary: null,
        last_run_at: null,
        created_at: now,
        updated_at: now,
      };
      monitors.set(row.id, row);
      return { rows: [{ ...row }] };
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
      const now = new Date().toISOString();
      const updated = {
        ...existing,
        last_snapshot_hash,
        last_summary,
        last_run_at: now,
        updated_at: now,
      };
      monitors.set(id, updated);
      return { rows: [{ ...updated }] };
    }

    if (/^UPDATE agent_web_monitors SET last_run_at/i.test(norm)) {
      const [id] = params;
      const existing = monitors.get(id);
      if (!existing) return { rows: [] };
      const now = new Date().toISOString();
      const updated = { ...existing, last_run_at: now, updated_at: now };
      monitors.set(id, updated);
      return { rows: [{ ...updated }] };
    }

    if (/^UPDATE agent_web_monitors SET is_active/i.test(norm)) {
      const [explicitActive, id, user_id] = params;
      const existing = monitors.get(id);
      if (!existing || existing.user_id !== user_id) return { rows: [] };
      const updated = {
        ...existing,
        is_active: explicitActive === null || explicitActive === undefined ? !existing.is_active : Boolean(explicitActive),
        updated_at: new Date().toISOString(),
      };
      monitors.set(id, updated);
      return { rows: [{ ...updated }] };
    }

    if (/^DELETE FROM agent_web_monitors/i.test(norm)) {
      const [id, user_id] = params;
      const existing = monitors.get(id);
      if (!existing || existing.user_id !== user_id) return { rows: [] };
      monitors.delete(id);
      for (let i = runs.length - 1; i >= 0; i -= 1) {
        if (runs[i].monitor_id === id) runs.splice(i, 1);
      }
      return { rows: [{ ...existing }] };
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

    if (/FROM agent_web_monitors WHERE user_id = \$1 AND LOWER\(name\)/i.test(norm)) {
      const [user_id, pattern] = params;
      const needle = String(pattern).replace(/%/g, '').toLowerCase();
      const matches = [...monitors.values()].filter(
        (m) => m.user_id === user_id && m.name.toLowerCase().includes(needle)
      );
      return { rows: matches.slice(0, 1) };
    }

    if (/FROM agent_web_monitors WHERE user_id = \$1 ORDER BY is_active DESC/i.test(norm)) {
      const [user_id] = params;
      const userMons = [...monitors.values()]
        .filter((m) => m.user_id === user_id)
        .sort((a, b) => Number(b.is_active) - Number(a.is_active) || b.updated_at.localeCompare(a.updated_at));
      return { rows: userMons.slice(0, 1) };
    }

    if (/FROM agent_web_monitors WHERE user_id = \$1/i.test(norm)) {
      const [user_id] = params;
      const userMons = [...monitors.values()]
        .filter((m) => m.user_id === user_id)
        .reverse();
      return { rows: userMons };
    }

    throw new Error(`Unhandled SQL in mock: ${norm}`);
  };

  return { dbQuery, monitors, runs };
}

test('normalizeDomainFilter enforces Perplexity unmixed allowlist vs "-" denylist rule', () => {
  const allow = normalizeDomainFilter([
    'https://www.Maricopa.gov/assessor',
    'bizjournals.com',
    'maricopa.gov',
  ]);
  assert.deepEqual(allow, ['maricopa.gov', 'bizjournals.com']);

  const deny = normalizeDomainFilter(['-https://www.pinterest.com/pins', '-Reddit.com']);
  assert.deepEqual(deny, ['-pinterest.com', '-reddit.com']);

  const defaults = normalizeDomainFilter(undefined, { defaultForSearch: true });
  assert.deepEqual(defaults, ['-pinterest.com', '-reddit.com', '-tiktok.com']);

  assert.throws(
    () => normalizeDomainFilter(['maricopa.gov', '-reddit.com']),
    /cannot mix allowlist domains and "-" denylist/i
  );
});

test('normalizePageSnapshotText and computeUnifiedLineDiff strip boilerplate and cap diffs at 24 KiB', () => {
  const htmlA = `
    <html>
      <head><title>Maricopa Trustee Docket</title><script>window.csrf = "abc123";</script></head>
      <body>
        <nav>Top Navigation Menu</nav>
        <main>
          <h1>Foreclosure Docket — Phoenix AZ</h1>
          <p>Case #TS-2026-8812 · 4120 E Indian School Rd</p>
          <p>Opening Bid: $215,000 · Status: Scheduled</p>
        </main>
        <footer>Copyright 2026</footer>
      </body>
    </html>
  `;
  const htmlB = htmlA.replace('Opening Bid: $215,000 · Status: Scheduled', 'Opening Bid: $179,000 · Status: Price Reduced');

  const normA = normalizePageSnapshotText(htmlA);
  const normB = normalizePageSnapshotText(htmlB);

  assert.doesNotMatch(normA, /csrf|Top Navigation|Copyright 2026/);
  assert.match(normA, /Title: Maricopa Trustee Docket/);
  assert.notEqual(computeSnapshotHash(normA), computeSnapshotHash(normB));

  const diff = computeUnifiedLineDiff(normA, normB);
  assert.equal(diff.added_lines, 1);
  assert.equal(diff.removed_lines, 1);
  assert.match(diff.diff_preview, /-Opening Bid: \$215,000 · Status: Scheduled/);
  assert.match(diff.diff_preview, /\+Opening Bid: \$179,000 · Status: Price Reduced/);

  // Verify 24 KiB UTF-8 cap
  const hugeA = 'Line A\n';
  const hugeB = Array.from({ length: 1200 }, (_, i) => `Parcel #${i} delinquent tax update row with extended notes`).join('\n');
  const hugeDiff = computeUnifiedLineDiff(hugeA, hugeB);
  assert.equal(hugeDiff.truncated, true);
  assert.ok(Buffer.byteLength(hugeDiff.diff_preview, 'utf8') <= 24_576);
});

test('fetchPublicPageSafely blocks SSRF targets, redirect-SSRF hops, and CAPTCHA gates', async () => {
  // 1. Direct localhost / IMDS SSRF blocked before HTTP call
  let httpCalled = false;
  const imdsRes = await fetchPublicPageSafely('https://169.254.169.254/latest/meta-data/', {
    httpGet: async () => {
      httpCalled = true;
      return { status: 200, data: 'secret' };
    },
  });
  assert.equal(imdsRes.ok, false);
  assert.equal(imdsRes.status, 'blocked_ssrf');
  assert.equal(httpCalled, false);

  const nonHttpsRes = await fetchPublicPageSafely('http://example.com/docket', {
    urlValidator: (u) => (u.startsWith('https://') ? null : 'url must be https'),
  });
  assert.equal(nonHttpsRes.ok, false);
  assert.equal(nonHttpsRes.status, 'blocked_ssrf');

  // 2. Open redirect from public HTTPS host to private loopback/IMDS is blocked on redirect hop!
  const redirectSsrfRes = await fetchPublicPageSafely('https://county-records.example.org/docket', {
    urlValidator: async (u) => {
      if (u.includes('127.0.0.1') || u.includes('169.254.169.254')) {
        return 'url resolves to a private network';
      }
      return u.startsWith('https://') ? null : 'url must be https';
    },
    httpGet: async () => ({
      status: 302,
      headers: { location: 'http://127.0.0.1:3203/admin' },
      data: '',
    }),
  });
  assert.equal(redirectSsrfRes.ok, false);
  assert.equal(redirectSsrfRes.status, 'blocked_ssrf');

  // 3. CAPTCHA / Cloudflare Turnstile immediately halts with `blocked_captcha`
  const captchaRes = await fetchPublicPageSafely('https://assessor.example.gov/parcel/102', {
    urlValidator: async () => null,
    httpGet: async () => ({
      status: 403,
      headers: {},
      data: '<html><head><title>Just a moment...</title></head><body><div class="cf-turnstile"></div>Verify you are human</body></html>',
    }),
  });
  assert.equal(captchaRes.ok, false);
  assert.equal(captchaRes.status, 'blocked_captcha');
});

test('page_changelog monitor lifecycle: create -> baseline run -> unchanged run -> diffed update + CAPTCHA non-destructive halt', async () => {
  const { dbQuery, runs } = createInMemoryMonitorDb();
  let currentHtml = `
    <html>
      <head><title>Travis County Tax Sale Docket</title></head>
      <body>
        <h1>November Constable Sale List</h1>
        <p>Cause #D-1-GN-26-001122 · 1904 E 12th St, Austin TX · Min Bid $165,000</p>
      </body>
    </html>
  `;

  setWebMonitorsTestOverrides({
    dbQuery,
    urlValidator: async (url) => (url.startsWith('https://') && !url.includes('127.0.0.1') ? null : 'unsafe url'),
    httpGet: async () => ({ status: 200, headers: {}, data: currentHtml }),
  });

  const emittedArtifacts = [];
  const userCtx = {
    user: { id: '11111111-2222-4333-8444-555555555555', email: 'investor@aiwholesail.com' },
    onEvent: (ev) => {
      if (ev.type === 'artifact') emittedArtifacts.push(ev.artifact);
    },
  };

  await runWithAgentContext(userCtx, async () => {
    // Rejects SSRF URL on create_monitor
    const badCreate = await webMonitors.run({
      action: 'create_monitor',
      monitor_type: 'page_changelog',
      name: 'Unsafe Localhost Monitor',
      target_url_or_query: 'https://127.0.0.1/docket',
    });
    assert.match(badCreate[0].text, /Error: Invalid or unsafe page_changelog URL/i);

    // 1. Create valid page_changelog monitor
    const created = await executeWebMonitors({
      action: 'create_monitor',
      monitor_type: 'page_changelog',
      name: 'Travis County Tax Sale Docket',
      target_url_or_query: 'https://tax-office.traviscountytx.gov/docket',
      schedule: 'daily',
    });
    assert.equal(created.action, 'create_monitor');
    assert.equal(created.monitor.monitor_type, 'page_changelog');
    assert.equal(created.monitor.is_active, true);
    assert.equal(created.latest_run, null);

    // 2. First `run_monitor_now` establishes baseline (`changed: false`, `baseline_established: true`)
    const firstRun = await executeWebMonitors({
      action: 'run_monitor_now',
      monitor_id: created.monitor.id,
    });
    assert.equal(firstRun.latest_run.changed, false);
    assert.equal(firstRun.latest_run.baseline_established, true);
    assert.ok(firstRun.monitor.last_snapshot_hash);
    const baselineHash = firstRun.monitor.last_snapshot_hash;
    assert.deepEqual(firstRun.latest_run.citations, ['https://tax-office.traviscountytx.gov/docket']);

    // 3. Second `run_monitor_now` with identical page -> `changed: false`
    const secondRun = await executeWebMonitors({
      action: 'run_monitor_now',
      monitor_id: created.monitor.id,
    });
    assert.equal(secondRun.latest_run.changed, false);
    assert.equal(secondRun.latest_run.baseline_established, false);
    assert.equal(secondRun.monitor.last_snapshot_hash, baselineHash);

    // 4. Third `run_monitor_now` after docket update -> `changed: true` + `diff_preview`
    currentHtml = `
      <html>
        <head><title>Travis County Tax Sale Docket</title></head>
        <body>
          <h1>November Constable Sale List</h1>
          <p>Cause #D-1-GN-26-001122 · 1904 E 12th St, Austin TX · Min Bid $142,500 (REDUCED)</p>
          <p>Cause #D-1-GN-26-004490 · 808 Springdale Rd, Austin TX · Min Bid $198,000 (NEW)</p>
        </body>
      </html>
    `;
    const thirdRun = await executeWebMonitors({
      action: 'run_monitor_now',
      monitor_id: created.monitor.id,
    });
    assert.equal(thirdRun.latest_run.changed, true);
    assert.notEqual(thirdRun.monitor.last_snapshot_hash, baselineHash);
    assert.match(thirdRun.latest_run.findings, /Detected page update/);
    assert.match(thirdRun.latest_run.diff_preview, /\+Cause #D-1-GN-26-004490/);

    // 5. CAPTCHA gate on subsequent check halts cleanly without overwriting `last_snapshot_hash`
    const savedHashBeforeGate = thirdRun.monitor.last_snapshot_hash;
    currentHtml = '<html><title>Security Check</title><body><div class="g-recaptcha"></div></body></html>';
    const gatedRun = await executeWebMonitors({
      action: 'run_monitor_now',
      monitor_id: created.monitor.id,
    });
    assert.equal(gatedRun.latest_run.changed, false);
    assert.equal(gatedRun.latest_run.status, 'blocked_captcha');
    assert.equal(gatedRun.monitor.last_snapshot_hash, savedHashBeforeGate);
  });

  assert.equal(runs.length, 4);
  assert.ok(emittedArtifacts.every((a) => a.kind === 'web_monitor_card'));
});

test('search_news monitor lifecycle: Perplexity grounded search, 1-click monitor_id-less run, toggle, list, and delete', async () => {
  const { dbQuery } = createInMemoryMonitorDb();
  let perplexityCalls = 0;

  setWebMonitorsTestOverrides({
    dbQuery,
    queryPerplexityGrounded: async ({ prompt, domainFilter }) => {
      perplexityCalls += 1;
      assert.match(prompt, /Phoenix semiconductor employer relocation/i);
      assert.deepEqual(domainFilter, ['azcentral.com', 'phoenix.gov']);
      return {
        configured: true,
        model: 'sonar-pro',
        answer: '- **TSMC North Phoenix Expansion:** Phase 3 supplier campus rezoned near Loop 303, driving strong MTR/rental absorption in 85083 & 85085.',
        citations: [
          'https://www.phoenix.gov/newsroom/planning-2026',
          'https://www.azcentral.com/story/money/business/2026/tsmc-corridor',
        ],
      };
    },
  });

  const artifacts = [];
  const ctx = {
    user: { id: 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee' },
    onEvent: (ev) => {
      if (ev.type === 'artifact') artifacts.push(ev.artifact);
    },
  };

  await runWithAgentContext(ctx, async () => {
    // Create search_news monitor
    const createOut = await webMonitors.run({
      action: 'create_monitor',
      monitor_type: 'search_news',
      name: 'North Phoenix Employer & Zoning Watch',
      target_url_or_query: 'Phoenix semiconductor employer relocation and rezoning',
      domain_filter: ['https://www.azcentral.com', 'phoenix.gov'],
      schedule: 'weekly',
    });
    const createdData = JSON.parse(createOut[0].text);
    assert.equal(createdData.monitor.monitor_type, 'search_news');
    assert.deepEqual(createdData.monitor.domain_filter, ['azcentral.com', 'phoenix.gov']);

    // Run WITHOUT `monitor_id` (simulates 1-click `onPrompt("Run monitor check now")`)
    const runNow = await executeWebMonitors({
      action: 'run_monitor_now',
    });
    assert.equal(perplexityCalls, 1);
    assert.equal(runNow.latest_run.changed, true);
    assert.match(runNow.latest_run.findings, /TSMC North Phoenix Expansion/);
    assert.equal(runNow.latest_run.citations.length, 2);

    // List monitors returns monitor + latest_run
    const listed = await executeWebMonitors({ action: 'list_monitors' });
    assert.equal(listed.monitors.length, 1);
    assert.ok(listed.latest_run);
    assert.equal(listed.latest_run.citations.length, 2);

    // Toggle monitor (pause -> resume)
    const paused = await executeWebMonitors({
      action: 'toggle_monitor',
      monitor_id: createdData.monitor.id,
    });
    assert.equal(paused.monitor.is_active, false);

    const resumed = await executeWebMonitors({
      action: 'toggle_monitor',
      monitor_id: createdData.monitor.id,
      is_active: true,
    });
    assert.equal(resumed.monitor.is_active, true);

    // Delete monitor
    const deleted = await executeWebMonitors({
      action: 'delete_monitor',
      monitor_id: createdData.monitor.id,
    });
    assert.equal(deleted.action, 'delete_monitor');
    assert.equal(deleted.monitors.length, 0);
  });

  // Verify every emitted `web_monitor_card` conforms to the UI Wave 2 contract
  assert.equal(artifacts.length, 6);
  for (const art of artifacts) {
    assert.equal(art.kind, 'web_monitor_card');
    assert.equal(typeof art.title, 'string');
    assert.ok(Array.isArray(art.data.monitors));
    assert.ok(['create_monitor', 'list_monitors', 'run_monitor_now', 'toggle_monitor', 'delete_monitor'].includes(art.data.action));
  }
});

test('Migration 038 tables (`agent_web_monitors` & `agent_web_monitor_runs`) exist in local Postgres with expected columns', async (t) => {
  const envResult = dotenv.config({ path: path.join(__dirname, '../../../.env') });
  const dbUrl = process.env.DATABASE_URL || envResult?.parsed?.DATABASE_URL;
  if (!dbUrl) {
    t.skip('DATABASE_URL not configured in environment');
    return;
  }

  const client = new Client({ connectionString: dbUrl, connectionTimeoutMillis: 1500 });
  try {
    await client.connect();
  } catch {
    t.skip('Local Postgres not reachable');
    return;
  }

  try {
    const colsRes = await client.query(
      `SELECT table_name, column_name
         FROM information_schema.columns
        WHERE table_schema = 'public'
          AND table_name IN ('agent_web_monitors', 'agent_web_monitor_runs')
        ORDER BY table_name, ordinal_position`
    );

    const monitorCols = colsRes.rows
      .filter((r) => r.table_name === 'agent_web_monitors')
      .map((r) => r.column_name);
    const runCols = colsRes.rows
      .filter((r) => r.table_name === 'agent_web_monitor_runs')
      .map((r) => r.column_name);

    assert.deepEqual(monitorCols, [
      'id',
      'user_id',
      'monitor_type',
      'name',
      'target_url_or_query',
      'domain_filter',
      'schedule',
      'is_active',
      'last_snapshot_hash',
      'last_summary',
      'last_run_at',
      'created_at',
      'updated_at',
    ]);
    assert.deepEqual(runCols, [
      'id',
      'monitor_id',
      'changed',
      'findings',
      'citations',
      'created_at',
    ]);

    // Verify real SQL roundtrip inside a rolled-back transaction (leaves zero test rows)
    await client.query('BEGIN');
    try {
      const userInsert = await client.query(
        `INSERT INTO users (email, password_hash, full_name)
         VALUES ($1, $2, $3)
         RETURNING id`,
        [`webmon-test-${crypto.randomUUID()}@example.com`, 'hashed_pw', 'Monitor Test User']
      );
      const testUserId = userInsert.rows[0].id;

      await runWithAgentContext({ user: { id: testUserId } }, async () => {
        const created = await executeWebMonitors(
          {
            action: 'create_monitor',
            monitor_type: 'page_changelog',
            name: 'Live PG Docket Test',
            target_url_or_query: 'https://county-docket.example.gov/foreclosures',
            schedule: 'hourly',
            run_immediately: true,
          },
          {
            dbQuery: (sql, params) => client.query(sql, params),
            urlValidator: async () => null,
            httpGet: async () => ({
              status: 200,
              headers: {},
              data: '<html><title>Docket</title><body><p>Case 101 · $190,000</p></body></html>',
            }),
          }
        );
        assert.equal(created.monitor.schedule, 'hourly');
        assert.ok(created.monitor.last_snapshot_hash);
        assert.equal(created.latest_run.baseline_established, true);
        assert.equal(created.latest_run.changed, false);

        const listed = await executeWebMonitors(
          { action: 'list_monitors' },
          { dbQuery: (sql, params) => client.query(sql, params) }
        );
        assert.equal(listed.monitors.length, 1);
        assert.equal(listed.latest_run.id, created.latest_run.id);
      });
    } finally {
      await client.query('ROLLBACK').catch(() => {});
    }
  } finally {
    await client.end().catch(() => {});
  }
});
