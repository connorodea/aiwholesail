import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  TOOL_LABELS,
  formatToolLabel,
  formatWebMonitorTypeBadge,
  formatWebMonitorScheduleBadge,
  buildWebMonitorRunPrompt,
  buildBatchEnrichmentCsvText,
  createBatchEnrichmentCsvBlob,
  buildBatchSkipTracePrompt,
  formatVisionConditionBadge,
  buildVisionUnderwritingPrompt,
} from '../agent-stream.ts';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '..', '..', '..');

function read(rel) {
  return fs.readFileSync(path.join(REPO_ROOT, rel), 'utf8');
}

test('TOOL_LABELS registers web_monitors, batch_lead_enrichment, and vision_rehab_analyzer', () => {
  for (const [key, expectedLabel] of [
    ['web_monitors', 'Web & Docket Monitor'],
    ['batch_lead_enrichment', 'Batch LLC & Lead Enrichment'],
    ['vision_rehab_analyzer', 'Vision & Rehab Scope Analyzer'],
  ]) {
    assert.ok(TOOL_LABELS[key], `missing TOOL_LABELS.${key}`);
    assert.equal(TOOL_LABELS[key].category, 'tool');
    const formatted = formatToolLabel(key);
    assert.equal(formatted.label, expectedLabel);
    assert.equal(formatted.isSubagent, false);
  }
});

test('web_monitor_card helpers format Page Changelog vs Search News, schedule badges, and run prompt', () => {
  assert.deepEqual(formatWebMonitorTypeBadge('page_changelog'), {
    label: 'Page Changelog',
    tone: 'cyan',
  });
  assert.deepEqual(formatWebMonitorTypeBadge('search_news'), {
    label: 'Search News',
    tone: 'emerald',
  });

  assert.deepEqual(formatWebMonitorScheduleBadge('hourly', true), {
    label: 'Hourly · Active',
    tone: 'cyan',
  });
  assert.deepEqual(formatWebMonitorScheduleBadge('weekly', false), {
    label: 'Weekly · Paused',
    tone: 'amber',
  });

  assert.equal(buildWebMonitorRunPrompt(null), 'Run monitor check now');
  const withMonitor = buildWebMonitorRunPrompt({
    id: 'mon_123',
    name: 'Maricopa Probate Docket',
  });
  assert.match(withMonitor, /^Run monitor check now/);
  assert.match(withMonitor, /Maricopa Probate Docket/);
  assert.match(withMonitor, /mon_123/);
});

test('batch_enrichment_table helpers create text/csv Blob from csv_text and build top-principal skip-trace prompt', async () => {
  const sampleCsv = [
    'custom_id,input,property_address,entity_or_owner,likely_principal,state_sos_portal,distress_tags,suggested_strategy,confidence',
    'row-001,"Desert Sun Holdings LLC","4412 E Cactus Rd, Phoenix, AZ","Desert Sun Holdings LLC","Elena Morales","https://ecorp.azcc.gov","Corporate / LLC Absentee; Tax Lien","70% MAO Cash Offer",high',
  ].join('\r\n');

  const blob = createBatchEnrichmentCsvBlob({
    count: 1,
    rows: [],
    csv_text: sampleCsv,
  });
  assert.equal(blob.type, 'text/csv');
  const blobText = await blob.text();
  assert.equal(blobText, sampleCsv);

  // Fallback synthesizer when csv_text is omitted
  const synthesized = buildBatchEnrichmentCsvText({
    count: 1,
    rows: [
      {
        custom_id: 'row-002',
        input: 'Red Rock Equity, LLC',
        property_address: '108 N Central Ave, Phoenix, AZ',
        entity_or_owner: 'Red Rock Equity, LLC',
        likely_principal: 'Marcus Vance',
        state_sos_portal: 'https://ecorp.azcc.gov',
        distress_tags: ['Pre-Foreclosure', 'Out-of-State Member'],
        suggested_strategy: 'Subject-To / Seller Carry',
        confidence: 'medium',
      },
    ],
  });
  assert.match(synthesized, /"Red Rock Equity, LLC"/);
  assert.match(synthesized, /Marcus Vance/);
  assert.match(synthesized, /Pre-Foreclosure; Out-of-State Member/);

  const skipPrompt = buildBatchSkipTracePrompt([
    {
      custom_id: 'row-000',
      input: 'Unknown Trust',
      property_address: '—',
      entity_or_owner: 'Unknown Trust',
      likely_principal: '—',
      suggested_strategy: 'Direct Mail',
    },
    {
      custom_id: 'row-001',
      input: 'Desert Sun Holdings LLC',
      property_address: '4412 E Cactus Rd, Phoenix, AZ',
      entity_or_owner: 'Desert Sun Holdings LLC',
      likely_principal: 'Elena Morales',
      suggested_strategy: '70% MAO Cash Offer',
    },
  ]);
  assert.match(skipPrompt, /Skip-trace top principal "Elena Morales"/);
  assert.match(skipPrompt, /Desert Sun Holdings LLC/);
  assert.match(skipPrompt, /4412 E Cactus Rd, Phoenix, AZ/);
});

test('vision_rehab_report helpers format condition grade badges and 5-strategy underwriting handoff prompt', () => {
  assert.deepEqual(formatVisionConditionBadge('A', 'turnkey'), {
    grade: 'A',
    label: 'Grade A · Turnkey',
    tone: 'emerald',
  });
  assert.deepEqual(formatVisionConditionBadge('B', 'light_cosmetic'), {
    grade: 'B',
    label: 'Grade B · Light Cosmetic',
    tone: 'cyan',
  });
  assert.deepEqual(formatVisionConditionBadge(null, 'dated_livable'), {
    grade: 'C',
    label: 'Grade C · Dated Livable',
    tone: 'amber',
  });
  assert.deepEqual(formatVisionConditionBadge('D', 'distressed_heavy'), {
    grade: 'D',
    label: 'Grade D · Distressed Heavy',
    tone: 'rose',
  });

  const prompt = buildVisionUnderwritingPrompt({
    property_address: '742 Evergreen Ter, Phoenix, AZ 85016',
    sqft: 1820,
    year_built: 1974,
    overall_condition: 'distressed_heavy',
    condition_grade: 'D',
    recommended_rehab_tier: 'heavy_gut',
    total_estimated_rehab: 68500,
    cost_per_sqft: 37.64,
    red_flags: ['Federal Pacific panel', 'Active roof leak near chimney'],
    trade_breakdown: [],
  });
  assert.match(prompt, /5-strategy investor underwriting/i);
  assert.match(prompt, /742 Evergreen Ter, Phoenix, AZ 85016/);
  assert.match(prompt, /1,820 sqft/);
  assert.match(prompt, /built 1974/);
  assert.match(prompt, /\$68,500/);
  assert.match(prompt, /heavy gut tier/);
  assert.match(prompt, /Federal Pacific panel/);
});

test('Wave 2 UI files wire all 3 artifacts, playbook starters, and preserve strict seafoam brand invariants', () => {
  const streamSrc = read('src/lib/agent-stream.ts');
  const cardSrc = read('src/components/agent/AgentArtifactCard.tsx');
  const quickSrc = read('src/components/agent/AgentQuickActions.tsx');

  for (const kind of ['web_monitor_card', 'batch_enrichment_table', 'vision_rehab_report']) {
    assert.ok(streamSrc.includes(`'${kind}'`), `agent-stream.ts missing ${kind}`);
    assert.ok(cardSrc.includes(`artifact.kind === "${kind}"`), `AgentArtifactCard.tsx missing ${kind}`);
  }

  // web_monitor_card UI contract checks
  assert.match(cardSrc, /Run monitor check now/);
  assert.match(cardSrc, /Source Citations/);

  // batch_enrichment_table UI contract checks
  assert.match(cardSrc, /Address \/ Entity/);
  assert.match(cardSrc, /Principal \/ Decision Maker/);
  assert.match(cardSrc, /Distress Signals/);
  assert.match(cardSrc, /Strategy/);
  assert.match(cardSrc, /Download Enriched CSV/);
  assert.match(cardSrc, /type:\s*["']text\/csv["']/);
  assert.match(cardSrc, /Skip-trace top principal/);

  // vision_rehab_report UI contract checks
  assert.match(cardSrc, /Total Estimated Rehab/);
  assert.match(cardSrc, /Inspection Red Flags/);
  assert.match(cardSrc, /Itemized Trade Breakdown/);
  assert.match(cardSrc, /Send Rehab to 5-Strategy Underwriting/);

  // AgentQuickActions starters
  assert.match(quickSrc, /Monitors/);
  assert.match(quickSrc, /Batch LLC Enrichment/);
  assert.match(quickSrc, /Rehab Scope/);

  // Strict brand invariant check (zero legacy cyan literals)
  const forbiddenPatterns = [
    new RegExp('#06b' + '6d4', 'i'),
    new RegExp('#22d' + '3ee', 'i'),
    new RegExp('#089' + '1b2', 'i'),
    new RegExp('rgba\\(\\s*6\\s*,\\s*182\\s*,\\s*212', 'i'),
    new RegExp('hsl\\(\\s*187\\s+85%\\s+53%', 'i'),
  ];

  for (const [name, content] of [
    ['src/lib/agent-stream.ts', streamSrc],
    ['src/components/agent/AgentArtifactCard.tsx', cardSrc],
    ['src/components/agent/AgentQuickActions.tsx', quickSrc],
  ]) {
    for (const pat of forbiddenPatterns) {
      assert.doesNotMatch(content, pat, `${name} violated brand invariant ${pat}`);
    }
  }
});
