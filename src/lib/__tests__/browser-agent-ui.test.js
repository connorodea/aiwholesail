import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  TOOL_LABELS,
  formatToolLabel,
  DEFAULT_BROWSER_AGENT_CUTOFFS,
  formatBrowserRunStatusBadge,
  formatBrowserStepAction,
  evaluateBrowserProbabilityPills,
  formatObservedOutputText,
  buildBrowserFollowupPrompts,
} from '../agent-stream.ts';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '..', '..', '..');

function read(rel) {
  return fs.readFileSync(path.join(REPO_ROOT, rel), 'utf8');
}

test('TOOL_LABELS registers browser_decision_agent with human-readable label', () => {
  assert.ok(TOOL_LABELS.browser_decision_agent);
  assert.equal(TOOL_LABELS.browser_decision_agent.category, 'tool');
  const formatted = formatToolLabel('browser_decision_agent');
  assert.equal(formatted.label, 'Probabilistic Browser Agent');
  assert.equal(formatted.isSubagent, false);
});

test('DEFAULT_BROWSER_AGENT_CUTOFFS matches Perplexity Decisions API Cookbook thresholds', () => {
  assert.deepEqual(DEFAULT_BROWSER_AGENT_CUTOFFS, {
    done_min: 0.8,
    risk_stop_min: 0.7,
    blocked_min: 0.8,
    target_min: 0.5,
    act_min: 0.6,
    risk_stop_level: 3,
  });
});

test('formatBrowserRunStatusBadge maps all BrowserRunStatus & stop_reason values cleanly', () => {
  assert.deepEqual(formatBrowserRunStatusBadge('goal_reached', 'goal_reached'), {
    label: 'Goal Reached',
    tone: 'emerald',
  });
  assert.deepEqual(formatBrowserRunStatusBadge('blocked_captcha', 'blocked_captcha'), {
    label: 'Blocked / CAPTCHA Gate',
    tone: 'rose',
  });
  assert.deepEqual(formatBrowserRunStatusBadge('blocked_ssrf', 'blocked_ssrf'), {
    label: 'Blocked / SSRF Guard',
    tone: 'rose',
  });
  assert.deepEqual(formatBrowserRunStatusBadge('risk_review', 'risk_review'), {
    label: 'Stopped · Risk Gate',
    tone: 'amber',
  });
  assert.deepEqual(formatBrowserRunStatusBadge('stopped', 'low_confidence'), {
    label: 'Stopped',
    tone: 'amber',
  });
});

test('formatBrowserStepAction formats numbered badges and terminal actions', () => {
  assert.equal(formatBrowserStepAction({ decision: 'click', target_badge: '3' }), 'CLICK [3]');
  assert.equal(formatBrowserStepAction({ decision: 'dismiss', target_badge: '2' }), 'DISMISS [2]');
  assert.equal(formatBrowserStepAction({ decision: 'scroll', target_badge: null }), 'SCROLL');
  assert.equal(formatBrowserStepAction({ decision: 'extract', target_badge: null }), 'EXTRACT');
  assert.equal(formatBrowserStepAction({ decision: 'stop', target_badge: null }), 'STOP');
  assert.equal(
    formatBrowserStepAction({ decision: 'blocked_captcha', target_badge: null }),
    'BLOCKED [CAPTCHA]'
  );
  assert.equal(
    formatBrowserStepAction({ decision: 'blocked_ssrf', target_badge: null }),
    'BLOCKED [SSRF]'
  );
});

test('evaluateBrowserProbabilityPills scores all 6 calibrated questions with 0.00-1.00 formatting and cutoff triggers', () => {
  const pills = evaluateBrowserProbabilityPills({
    goal_reached: 0.94,
    risk_stop: 0.05,
    blocked: 0.85,
    dismiss: 0.72,
    target_visible: 0.35,
    next_action: 0.68,
  });

  assert.equal(pills.length, 6);
  const byKey = Object.fromEntries(pills.map((p) => [p.key, p]));

  assert.equal(byKey.goal_reached.formatted, '0.94');
  assert.equal(byKey.goal_reached.triggered, true);
  assert.equal(byKey.goal_reached.tone, 'emerald');

  assert.equal(byKey.risk_stop.formatted, '0.05');
  assert.equal(byKey.risk_stop.triggered, false);

  assert.equal(byKey.blocked.formatted, '0.85');
  assert.equal(byKey.blocked.triggered, true);

  assert.equal(byKey.dismiss.formatted, '0.72');
  assert.equal(byKey.dismiss.triggered, true);

  assert.equal(byKey.target_visible.formatted, '0.35');
  assert.equal(byKey.target_visible.triggered, true); // < 0.50 triggers scroll

  assert.equal(byKey.next_action.formatted, '0.68');
  assert.equal(byKey.next_action.triggered, true); // >= 0.60 triggers click
});

test('formatObservedOutputText joins observed_output lines or synthesizes Cookbook trace from steps', () => {
  const direct = formatObservedOutputText([
    'step 1: Clicking 3 (96%).  [310 ms, 842 tokens, req_123]',
    "   top candidates: 3 'Assessor Parcel Details' 96%, 1 'Home' 2%",
  ]);
  assert.match(direct, /step 1: Clicking 3 \(96%\)/);
  assert.match(direct, /top candidates: 3 'Assessor Parcel Details' 96%/);

  const fallback = formatObservedOutputText([], [
    {
      step: 1,
      url: 'https://mcassessor.maricopa.gov/parcel/123',
      decision: 'click',
      stop_reason: null,
      detail: 'Clicking 3 (91%).',
      target_badge: '3',
      target_label: 'Parcel Tax Summary',
      can_scroll: true,
      candidates_count: 8,
      top_candidates: [{ badge: '3', label: 'Parcel Tax Summary', probability: 0.91 }],
      probabilities: {
        goal_reached: 0.1,
        risk_stop: 0.01,
        blocked: 0.05,
        dismiss: 0.1,
        target_visible: 0.88,
        next_action: 0.91,
      },
      latency_ms: 280,
      input_tokens: 720,
      request_id: 'req_abc',
    },
  ]);
  assert.match(fallback, /step 1: Clicking 3 \(91%\)\.\s+\[280 ms, 720 tokens, req_abc\]/);
  assert.match(fallback, /top candidates: 3 'Parcel Tax Summary' 91%/);
});

test('buildBrowserFollowupPrompts includes address, APN, value, and principal details', () => {
  const followups = buildBrowserFollowupPrompts({
    start_url: 'https://mcassessor.maricopa.gov',
    final_url: 'https://mcassessor.maricopa.gov/parcel/301-12-044',
    extracted_data: {
      page_title: 'Maricopa County Assessor Parcel 301-12-044',
      summary: 'Delinquent 2024 tax lien parcel owned by Cactus Desert Holdings LLC.',
      property_address: '4412 E Cactus Rd, Phoenix, AZ 85032',
      parcel_apn: '301-12-044',
      owner_or_entity: 'Cactus Desert Holdings LLC',
      registered_agent_or_principal: 'Elena Morales',
      assessed_or_list_value: 285000,
      tax_or_distress_status: 'Tax Delinquent (2 yrs)',
      zoning_or_use: 'R1-6 Single Family',
      key_facts: ['Built 1979', '1,740 sqft livable'],
    },
  });

  assert.match(followups.underwritePrompt, /4412 E Cactus Rd, Phoenix, AZ 85032/);
  assert.match(followups.underwritePrompt, /301-12-044/);
  assert.match(followups.underwritePrompt, /\$285,000/);
  assert.match(followups.pipelinePrompt, /Cactus Desert Holdings LLC/);
  assert.ok(followups.skipTracePrompt);
  assert.match(followups.skipTracePrompt, /Elena Morales/);
});

test('AgentArtifactCard, AgentQuickActions, and agent-stream wire browser_agent_run and preserve seafoam brand invariants', () => {
  const streamSrc = read('src/lib/agent-stream.ts');
  const cardSrc = read('src/components/agent/AgentArtifactCard.tsx');
  const quickSrc = read('src/components/agent/AgentQuickActions.tsx');

  assert.ok(streamSrc.includes("'browser_agent_run'"));
  assert.ok(streamSrc.includes('browser_decision_agent'));

  assert.match(cardSrc, /artifact\.kind === "browser_agent_run"/);
  assert.match(cardSrc, /#observed-output/);
  assert.match(cardSrc, /Underwrite extracted property/);
  assert.match(cardSrc, /Save findings to Pipeline/);
  assert.match(cardSrc, /Blocked \/ CAPTCHA Gate|formatBrowserRunStatusBadge/);

  assert.match(quickSrc, /Browser Agent/);
  assert.match(quickSrc, /county assessor|LLC/i);

  const legacyHex = new RegExp(['#06b' + '6d4', '#22d' + '3ee', '#089' + '1b2'].join('|'), 'i');
  for (const [name, content] of [
    ['src/lib/agent-stream.ts', streamSrc],
    ['src/components/agent/AgentArtifactCard.tsx', cardSrc],
    ['src/components/agent/AgentQuickActions.tsx', quickSrc],
  ]) {
    assert.doesNotMatch(content, legacyHex, `${name} must not contain legacy cyan hex codes`);
  }
});
