const { test, after } = require('node:test');
const assert = require('node:assert/strict');

const { pool } = require('../../../config/database');
const { runWithAgentContext } = require('../../../lib/agent/context');
const {
  DEFAULT_CUTOFFS,
  RISK_LEVELS,
  detectCaptchaOrBotGate,
  validateBrowserTargetUrl,
  inspectPageViewport,
  buildDecisionQuestions,
  decideWithRetry,
  callPerplexityDecisionsApi,
  chooseBrowserAction,
  formatObservedStepLines,
  runBrowserDecisionAgent,
} = require('../../../lib/agent/browserAgentEngine');
const {
  browserDecisionAgent,
  setBrowserAgentTestOverrides,
} = require('../../../lib/agent/tools/browserDecisionAgent');

after(async () => {
  setBrowserAgentTestOverrides(null);
  await pool.end().catch(() => {});
});

test('buildDecisionQuestions constructs all 6 calibrated Perplexity Decisions API questions', () => {
  const legend = [
    { n: 1, badge: '1', kind: 'dismiss', label: 'Reject Non-Essential Cookies' },
    { n: 2, badge: '2', kind: 'link', label: 'Parcel 123-45-678A Details' },
  ];
  const questions = buildDecisionQuestions(legend);

  assert.deepEqual(Object.keys(questions), [
    'blocked',
    'dismiss',
    'target_visible',
    'next_action',
    'goal_reached',
    'risk',
  ]);
  assert.equal(questions.blocked.type, 'noul');
  assert.equal(questions.dismiss.type, 'choice');
  assert.deepEqual(questions.dismiss.criteria, { '1': null, '2': null });
  assert.equal(questions.target_visible.type, 'noul');
  assert.equal(questions.next_action.type, 'choice');
  assert.equal(questions.goal_reached.type, 'noul');
  assert.equal(questions.risk.type, 'score');
  assert.deepEqual(questions.risk.levels, RISK_LEVELS);
});

test('chooseBrowserAction enforces the 6-rule deterministic cutoff hierarchy top-to-bottom', () => {
  // Rule 1: goal_reached >= 0.80 stops immediately even if click probability is high
  const doneRes = chooseBrowserAction({
    probabilities: {
      goal_reached: 0.91,
      risk_stop: 0.05,
      blocked: 0.10,
      dismiss: 0.10,
      target_visible: 0.95,
      next_action: 0.88,
    },
    topNextAction: { badge: '1', label: 'Next Page', probability: 0.88 },
    candidatesCount: 2,
  });
  assert.equal(doneRes.decision, 'stop');
  assert.equal(doneRes.stop_reason, 'goal_reached');

  // Rule 2: risk_stop >= 0.70 stops BEFORE banner dismiss or click
  const riskRes = chooseBrowserAction({
    probabilities: {
      goal_reached: 0.20,
      risk_stop: 0.76,
      blocked: 0.90,
      dismiss: 0.85,
      target_visible: 0.90,
      next_action: 0.92,
    },
    topDismiss: { badge: '1', label: 'Accept Banner', probability: 0.85 },
    topNextAction: { badge: '2', label: 'Pay Delinquent Taxes Now', probability: 0.92 },
    candidatesCount: 2,
  });
  assert.equal(riskRes.decision, 'stop');
  assert.equal(riskRes.stop_reason, 'risk_review');

  // Rule 3: blocked >= 0.80 && dismiss >= 0.60 dismisses once, never clicks same banner label twice
  const dismissFirst = chooseBrowserAction({
    probabilities: {
      goal_reached: 0.10,
      risk_stop: 0.02,
      blocked: 0.86,
      dismiss: 0.82,
      target_visible: 0.80,
      next_action: 0.75,
    },
    topDismiss: { badge: '1', label: 'Close Cookie Banner', probability: 0.82 },
    topNextAction: { badge: '2', label: 'Assessor Search', probability: 0.75 },
    candidatesCount: 2,
    lastDismissedLabel: null,
  });
  assert.equal(dismissFirst.decision, 'dismiss');
  assert.equal(dismissFirst.target_badge, '1');

  const dismissRepeatPrevented = chooseBrowserAction({
    probabilities: {
      goal_reached: 0.10,
      risk_stop: 0.02,
      blocked: 0.86,
      dismiss: 0.82,
      target_visible: 0.80,
      next_action: 0.75,
    },
    topDismiss: { badge: '1', label: 'Close Cookie Banner', probability: 0.82 },
    topNextAction: { badge: '2', label: 'Assessor Search', probability: 0.75 },
    candidatesCount: 2,
    lastDismissedLabel: 'Close Cookie Banner',
  });
  assert.equal(dismissRepeatPrevented.decision, 'click');
  assert.equal(dismissRepeatPrevented.target_badge, '2');

  // Rule 4: target_visible < 0.50 && canScroll -> scroll
  const scrollRes = chooseBrowserAction({
    probabilities: {
      goal_reached: 0.05,
      risk_stop: 0.01,
      blocked: 0.05,
      dismiss: 0,
      target_visible: 0.25,
      next_action: 0.35,
    },
    topNextAction: { badge: '1', label: 'Footer Privacy', probability: 0.35 },
    canScroll: true,
    candidatesCount: 1,
  });
  assert.equal(scrollRes.decision, 'scroll');
  assert.equal(scrollRes.stop_reason, null);

  // Rule 5 & 6: click when next_action >= 0.60, else stop low_confidence / no_candidates
  const clickRes = chooseBrowserAction({
    probabilities: {
      goal_reached: 0.15,
      risk_stop: 0.02,
      blocked: 0.05,
      dismiss: 0.10,
      target_visible: 0.88,
      next_action: 0.79,
    },
    topNextAction: { badge: '3', label: 'View LLC Articles', probability: 0.79 },
    canScroll: false,
    candidatesCount: 3,
  });
  assert.equal(clickRes.decision, 'click');
  assert.equal(clickRes.target_badge, '3');

  const lowConfRes = chooseBrowserAction({
    probabilities: {
      goal_reached: 0.15,
      risk_stop: 0.02,
      blocked: 0.05,
      dismiss: 0,
      target_visible: 0.65,
      next_action: 0.44,
    },
    topNextAction: { badge: '1', label: 'Contact Us', probability: 0.44 },
    canScroll: false,
    candidatesCount: 1,
  });
  assert.equal(lowConfRes.decision, 'stop');
  assert.equal(lowConfRes.stop_reason, 'low_confidence');

  const noCandRes = chooseBrowserAction({
    probabilities: {
      goal_reached: 0.20,
      risk_stop: 0,
      blocked: 0,
      dismiss: 0,
      target_visible: 0.60,
      next_action: 0,
    },
    canScroll: false,
    candidatesCount: 0,
  });
  assert.equal(noCandRes.decision, 'stop');
  assert.equal(noCandRes.stop_reason, 'no_candidates');
});

test('decideWithRetry & callPerplexityDecisionsApi handle retries, Retry-After caps, 401 non-retry, and live schema', async () => {
  const delays = [];
  let calls = 0;

  const liveResult = await callPerplexityDecisionsApi({
    apiKey: 'pplx-test-key',
    goal: 'Find parcel owner and APN',
    step: 1,
    lastAction: 'Initial page load.',
    url: 'https://assessor.example.gov/search',
    viewportText: 'County Assessor Search Portal',
    legend: [
      { n: 1, badge: '1', kind: 'dismiss', label: 'Close Notice' },
      { n: 2, badge: '2', kind: 'link', label: 'Parcel 123-45-678A Record' },
    ],
    sleepFn: async (ms) => delays.push(ms),
    httpPost: async () => {
      calls += 1;
      if (calls === 1) {
        const err = new Error('Rate limited');
        err.response = { status: 429, headers: { 'retry-after': '2' } };
        throw err;
      }
      if (calls === 2) {
        const err = new Error('Bad gateway');
        err.response = { status: 502, headers: {} };
        throw err;
      }
      return {
        headers: { 'x-request-id': 'req_pplx_99' },
        data: {
          id: 'dec_abc123',
          model: 'pplx-decider-latest',
          usage: { input_tokens: 412 },
          decisions: {
            blocked: { probability: 0.11 },
            dismiss: { probabilities: { '1': 0.72, '2': 0.28 } },
            target_visible: { probability: 0.94 },
            next_action: { probabilities: { '1': 0.06, '2': 0.94 } },
            goal_reached: { probability: 0.14 },
            risk: { distribution: [0.92, 0.05, 0.02, 0.01] },
          },
        },
      };
    },
  });

  assert.equal(calls, 3);
  assert.deepEqual(delays, [2000, 2000]); // Retry-After=2s on attempt 0, 2**1=2s on attempt 1
  assert.equal(liveResult.mode, 'perplexity_decisions_live');
  assert.equal(liveResult.probabilities.next_action, 0.94);
  assert.equal(liveResult.probabilities.risk_stop, 0.01);
  assert.equal(liveResult.topNextAction.badge, '2');
  assert.equal(liveResult.input_tokens, 412);
  assert.equal(liveResult.request_id, 'dec_abc123');

  // Never retry 401
  let authAttempts = 0;
  await assert.rejects(
    () =>
      decideWithRetry(
        async () => {
          authAttempts += 1;
          const e = new Error('Unauthorized');
          e.status = 401;
          throw e;
        },
        { sleepFn: async () => {} }
      ),
    /Unauthorized/
  );
  assert.equal(authAttempts, 1);

  // Fail immediately if Retry-After > 30s
  let capSleeps = 0;
  await assert.rejects(
    () =>
      decideWithRetry(
        async () => {
          const e = new Error('Too Many Requests');
          e.response = { status: 429, headers: { 'retry-after': '45' } };
          throw e;
        },
        { sleepFn: async () => { capSleeps += 1; } }
      ),
    /exceeds max retry delay/
  );
  assert.equal(capSleeps, 0);
});

test('SSRF protection blocks non-HTTPS, localhost, RFC1918, IPv6 loopback, and AWS IMDS before fetch', async () => {
  for (const badUrl of [
    'http://example.com/parcel',
    'https://localhost:3000/internal',
    'https://127.0.0.1/admin',
    'https://169.254.169.254/latest/meta-data/',
    'https://10.0.0.12/records',
    'https://192.168.1.25/router',
    'https://[::1]/secret',
    'file:///etc/passwd',
  ]) {
    const errReason = await validateBrowserTargetUrl(badUrl);
    assert.ok(errReason, `Expected SSRF block for ${badUrl}`);
  }

  let fetchCalled = false;
  const run = await runBrowserDecisionAgent({
    startUrl: 'https://169.254.169.254/latest/meta-data/',
    goal: 'Inspect parcel tax record',
    fetchPage: async () => {
      fetchCalled = true;
      return { status: 200, headers: {}, html: '<html></html>' };
    },
  });

  assert.equal(fetchCalled, false);
  assert.equal(run.status, 'blocked_ssrf');
  assert.equal(run.stop_reason, 'blocked_ssrf');
  assert.equal(run.steps[0].decision, 'blocked_ssrf');
});

test('CAPTCHA / Turnstile / reCAPTCHA / hCaptcha compliance gate halts immediately without bypass', async () => {
  assert.equal(
    detectCaptchaOrBotGate({
      html: '<html><title>Just a moment...</title><body><div class="cf-turnstile"></div></body></html>',
    }).gated,
    true
  );
  assert.equal(
    detectCaptchaOrBotGate({
      html: '<html><body><div class="g-recaptcha" data-sitekey="abc"></div></body></html>',
    }).gated,
    true
  );
  assert.equal(
    detectCaptchaOrBotGate({
      html: '<html><body><h1>Security Check</h1><p>Please verify you are human to continue.</p><button>Click to Verify</button></body></html>',
    }).gated,
    true
  );

  let scorerCalled = false;
  const run = await runBrowserDecisionAgent({
    startUrl: 'https://sos.example.gov/entity/search',
    goal: 'Find Managing Member of Desert Sun Holdings LLC',
    urlValidator: async () => null,
    fetchPage: async (url) => ({
      url,
      status: 403,
      headers: { 'cf-mitigated': 'challenge' },
      html: '<html><title>Just a moment...</title><body>Verify you are human <button>Verify</button></body></html>',
    }),
    scorer: async () => {
      scorerCalled = true;
      return null;
    },
  });

  assert.equal(scorerCalled, false, 'Scorer must never run on CAPTCHA-gated page');
  assert.equal(run.status, 'blocked_captcha');
  assert.equal(run.stop_reason, 'blocked_captcha');
  assert.equal(run.total_steps, 1);
  assert.equal(run.steps[0].decision, 'blocked_captcha');
  assert.match(run.observed_output[0], /-> blocked_captcha/);
});

test('Full multi-step trajectory (dismiss -> scroll -> click -> goal_reached) emits browser_agent_run artifact & #observed-output', async () => {
  const fillerAboveFold = Array.from(
    { length: 28 },
    (_, i) => `<p>County Assessor Public Disclaimer Section ${i + 1}: General statutory assessment methodology and public record notice.</p>`
  ).join('\n');

  const searchPageHtml = `
    <html>
      <head><title>Maricopa County Assessor Portal</title></head>
      <body>
        <div class="cookie-banner">We use cookies on this public portal. <button>Accept Cookies</button></div>
        ${fillerAboveFold}
        <section id="results">
          <h2>Parcel Search Results</h2>
          <a href="https://assessor.example.gov/parcel/301-12-088B">Parcel 301-12-088B Assessor Tax &amp; Owner Detail</a>
        </section>
      </body>
    </html>
  `;

  const detailPageHtml = `
    <html>
      <head><title>Parcel 301-12-088B — Assessor Record</title></head>
      <body>
        <h1>Assessor Parcel Detail</h1>
        <p>Property Address: 4512 E Cactus Rd, Phoenix, AZ 85032</p>
        <p>Parcel Number: 301-12-088B</p>
        <p>Owner of Record: CACTUS EQUITY PARTNERS LLC</p>
        <p>Managing Member: Elena Rostova (4810 N 40th St, Phoenix, AZ 85018)</p>
        <p>Full Cash Value: $342,000</p>
        <p>Tax Status: Tax Delinquent (2025 Prior Year Unpaid)</p>
        <p>Zoning Classification: R1-6 Single-Family Residential</p>
      </body>
    </html>
  `;

  // Verify viewport slice 0 hides below-the-fold link until scrolled
  const slice0 = inspectPageViewport(searchPageHtml, 'https://assessor.example.gov/search', 0);
  assert.equal(slice0.canScroll, true);
  assert.equal(slice0.legend.some((i) => i.label.includes('301-12-088B')), false);

  setBrowserAgentTestOverrides({
    useLivePerplexity: false,
    urlValidator: async (u) => (u.startsWith('https://assessor.example.gov/') ? null : 'blocked'),
    fetchPage: async (url) => ({
      url,
      status: 200,
      headers: {},
      html: url.includes('/parcel/301-12-088B') ? detailPageHtml : searchPageHtml,
    }),
  });

  const capturedEvents = [];
  let toolOutput;
  await runWithAgentContext(
    { user: { id: 'u-investor-1', email: 'investor@aiwholesail.com' }, onEvent: (ev) => capturedEvents.push(ev) },
    async () => {
      const blocks = await browserDecisionAgent.run({
        url: 'https://assessor.example.gov/search',
        goal: 'Extract parcel APN, owner LLC, managing member, assessed value, tax status, and zoning for 301-12-088B',
        max_steps: 6,
      });
      assert.equal(blocks[0].type, 'text');
      toolOutput = JSON.parse(blocks[0].text);
    }
  );

  // Trajectory: Step 1 dismisses cookie banner -> Step 2 scrolls -> Step 3 clicks parcel detail -> Step 4 stops on goal_reached
  assert.equal(toolOutput.status, 'goal_reached');
  assert.equal(toolOutput.stop_reason, 'goal_reached');
  assert.deepEqual(
    toolOutput.steps.map((s) => s.decision),
    ['dismiss', 'scroll', 'click', 'stop']
  );
  assert.deepEqual(toolOutput.cutoffs, DEFAULT_CUTOFFS);
  assert.equal(toolOutput.final_url, 'https://assessor.example.gov/parcel/301-12-088B');

  // Verify extracted real-estate data
  assert.equal(toolOutput.extracted_data.parcel_apn, '301-12-088B');
  assert.equal(toolOutput.extracted_data.property_address, '4512 E Cactus Rd, Phoenix, AZ 85032');
  assert.equal(toolOutput.extracted_data.owner_or_entity, 'CACTUS EQUITY PARTNERS LLC');
  assert.match(toolOutput.extracted_data.registered_agent_or_principal, /Elena Rostova/);
  assert.equal(toolOutput.extracted_data.assessed_or_list_value, 342000);
  assert.match(toolOutput.extracted_data.tax_or_distress_status, /Tax Delinquent/i);
  assert.match(toolOutput.extracted_data.zoning_or_use, /R1-6/);
  assert.ok(toolOutput.extracted_data.key_facts.length >= 5);

  // Verify #observed-output format
  assert.ok(toolOutput.observed_output.length >= 4);
  assert.match(toolOutput.observed_output[0], /^step 1:.*url=https:\/\/assessor\.example\.gov\/search.*p\(goal=.*\) -> dismiss\s+\[\d+ ms, \d+ tokens,/);
  const topCandLine = toolOutput.observed_output.find((l) => l.startsWith('   top candidates:'));
  assert.ok(topCandLine, 'Expected indented top candidates trace line');

  // Verify SSE browser_agent_run artifact contract
  assert.equal(capturedEvents.length, 1);
  assert.equal(capturedEvents[0].type, 'artifact');
  assert.equal(capturedEvents[0].artifact.kind, 'browser_agent_run');
  assert.equal(capturedEvents[0].artifact.data.status, 'goal_reached');
  assert.equal(capturedEvents[0].artifact.data.steps.length, 4);
});
