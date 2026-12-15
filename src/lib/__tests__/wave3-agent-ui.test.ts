import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  TOOL_LABELS,
  formatToolLabel,
  MAX_CSV_LEAD_ROWS,
  MAX_INSPECTION_CHARS,
  MAX_VISION_PHOTO_URLS,
  parseLeadCsvOrTsv,
  parseInspectionScopeDocument,
  validateHttpsPhotoUrl,
  parseHttpsPhotoUrls,
  formatAttachmentChipLabel,
  buildPromptWithAttachments,
  buildDealMemoAssignmentContractPrompt,
  createDealMemoMarkdownBlob,
  fetchAgentMonitors,
  runAgentMonitorNow,
  sweepDueAgentMonitors,
  setAgentFetchOverride,
  type ComposerAttachment,
} from '../agent-stream.ts';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '..', '..', '..');

function read(rel: string): string {
  return fs.readFileSync(path.join(REPO_ROOT, rel), 'utf8');
}

test('TOOL_LABELS registers deal_memo_generator with human-readable label', () => {
  assert.ok(TOOL_LABELS.deal_memo_generator, 'missing TOOL_LABELS.deal_memo_generator');
  assert.equal(TOOL_LABELS.deal_memo_generator.category, 'tool');
  const formatted = formatToolLabel('deal_memo_generator');
  assert.equal(formatted.label, '3-Option Offer & Dispo Memo');
  assert.equal(formatted.isSubagent, false);
});

test('parseLeadCsvOrTsv smartly extracts address + LLC/owner columns and enforces 20-row cap', () => {
  const csvSample = [
    'Property Address,City,State,Zip,Owner LLC,Assessed Value',
    '"4512 E Cactus Rd, Apt 2",Phoenix,AZ,85032,"Desert Sun Holdings, LLC",285000',
    '108 N Central Ave,Phoenix,AZ,85004,Red Rock Equity LLC,340000',
  ].join('\r\n');

  const parsed = parseLeadCsvOrTsv(csvSample, 'maricopa_leads.csv');
  assert.equal(parsed.totalRows, 2);
  assert.equal(parsed.items.length, 2);
  assert.equal(
    parsed.items[0],
    '4512 E Cactus Rd, Apt 2, Phoenix, AZ 85032 — Desert Sun Holdings, LLC'
  );
  assert.equal(parsed.items[1], '108 N Central Ave, Phoenix, AZ 85004 — Red Rock Equity LLC');

  // TSV support + 20-row cap
  const tsvLines = ['street_address\tentity_name'];
  for (let i = 1; i <= 25; i++) {
    tsvLines.push(`${100 + i} Main St, Tampa, FL 33604\tBayshore Trust #${i} LLC`);
  }
  const tsvParsed = parseLeadCsvOrTsv(tsvLines.join('\n'), 'tampa.tsv');
  assert.equal(tsvParsed.totalRows, 25);
  assert.equal(tsvParsed.items.length, MAX_CSV_LEAD_ROWS);
  assert.equal(tsvParsed.items[0], '101 Main St, Tampa, FL 33604 — Bayshore Trust #1 LLC');
});

test('parseInspectionScopeDocument caps inspection text cleanly at 6,000 characters', () => {
  const longInspection = `Roof: 24-year shingles with active flashing leak.\n${'x'.repeat(6500)}`;
  const doc = parseInspectionScopeDocument(longInspection, 'home_inspection.md');
  assert.equal(doc.filename, 'home_inspection.md');
  assert.equal(doc.truncated, true);
  assert.equal(doc.content.length, MAX_INSPECTION_CHARS);
  assert.match(doc.content, /^Roof: 24-year shingles/);
});

test('validateHttpsPhotoUrl and parseHttpsPhotoUrls enforce https://, SSRF host rules, and 6-photo limit', () => {
  assert.equal(validateHttpsPhotoUrl('http://photos.zillowstatic.com/fp/a.jpg').ok, false);
  assert.equal(validateHttpsPhotoUrl('https://localhost:8080/a.jpg').ok, false);
  assert.equal(validateHttpsPhotoUrl('https://169.254.169.254/latest/meta-data').ok, false);
  assert.equal(validateHttpsPhotoUrl('https://192.168.1.10/a.jpg').ok, false);

  const validCheck = validateHttpsPhotoUrl('https://photos.zillowstatic.com/fp/kitchen-1.jpg');
  assert.equal(validCheck.ok, true);

  const manyUrls = Array.from(
    { length: 8 },
    (_, i) => `https://photos.zillowstatic.com/fp/room-${i + 1}.jpg`
  ).join('\n');
  const batch = parseHttpsPhotoUrls(manyUrls, 0);
  assert.equal(batch.urls.length, MAX_VISION_PHOTO_URLS);
  assert.ok(batch.errors.length > 0);
});

test('formatAttachmentChipLabel and buildPromptWithAttachments format CSV leads, inspection docs, and photo URLs', () => {
  const attachments: ComposerAttachment[] = [
    {
      id: 'csv-1',
      kind: 'csv_leads',
      filename: 'phoenix_llc_leads.csv',
      items: [
        '4512 E Cactus Rd, Phoenix, AZ 85032 — Desert Sun Holdings LLC',
        '819 W Camelback Rd, Phoenix, AZ 85013 — Canyon Creek Ventures LLC',
      ],
      totalRows: 2,
    },
    {
      id: 'doc-1',
      kind: 'inspection_doc',
      filename: 'walkthrough_scope.txt',
      content: 'Federal Pacific electrical panel, 22-year roof shingles, cast iron sewer lateral.',
    },
    {
      id: 'photo-1',
      kind: 'photo_url',
      url: 'https://photos.zillowstatic.com/fp/exterior-front.jpg',
    },
    {
      id: 'photo-2',
      kind: 'photo_url',
      url: 'https://photos.zillowstatic.com/fp/kitchen-dated.jpg',
    },
  ];

  assert.equal(
    formatAttachmentChipLabel(attachments[0]),
    'phoenix_llc_leads.csv · 2 rows ready for Batch LLC Enrichment'
  );
  assert.equal(formatAttachmentChipLabel(attachments[1]), 'walkthrough_scope.txt · Inspection Scope');
  assert.equal(formatAttachmentChipLabel(attachments[2], 1), 'Photo 1');
  assert.equal(formatAttachmentChipLabel(attachments[3], 2), 'Photo 2');

  const prompt = buildPromptWithAttachments(
    'Analyze 4512 E Cactus Rd and enrich my Phoenix CSV leads.',
    attachments
  );

  assert.match(prompt, /^Analyze 4512 E Cactus Rd and enrich my Phoenix CSV leads\./);
  assert.match(prompt, /batch_lead_enrichment/);
  assert.match(prompt, /items:\s*\["4512 E Cactus Rd, Phoenix, AZ 85032 — Desert Sun Holdings LLC"/);
  assert.match(prompt, /vision_rehab_analyzer/);
  assert.match(
    prompt,
    /image_urls:\s*\["https:\/\/photos\.zillowstatic\.com\/fp\/exterior-front\.jpg","https:\/\/photos\.zillowstatic\.com\/fp\/kitchen-dated\.jpg"\]/
  );
  assert.match(prompt, /inspection_notes:/);
  assert.match(prompt, /Federal Pacific electrical panel/);

  // Works cleanly even when userText is empty (attachment-only send)
  const attachmentOnlyPrompt = buildPromptWithAttachments('', [attachments[0]]);
  assert.match(attachmentOnlyPrompt, /batch_lead_enrichment/);
  assert.match(attachmentOnlyPrompt, /phoenix_llc_leads\.csv/);
});

test('deal_memo_card helpers build Assignment Contract PDF prompt and markdown Blob', async () => {
  const sampleMemo = {
    property_address: '4512 E Cactus Rd, Phoenix, AZ 85032',
    arv: 395000,
    estimated_rehab: 38000,
    target_assignment_fee: 15000,
    buyer_ask_price: 238500,
    projected_flip_profit: 82950,
    projected_buyer_roi_pct: 29.9,
    gross_rent_yield_pct: 12.8,
    executive_summary: 'Strong 85032 single-family value-add spread with 3 seller exit anchors.',
    seller_options: [
      {
        id: 'cash_close',
        label: 'Cash Close',
        offer_price: 223500,
        timeline: '7–14 days',
        terms_summary: 'As-is cash close, zero seller repairs or commissions.',
        best_for: 'Speed & certainty',
      },
    ],
    markdown_memo: '# 3-Option Deal Memo\n\n- Cash MAO: $223,500\n',
  };

  const contractPrompt = buildDealMemoAssignmentContractPrompt(sampleMemo);
  assert.match(contractPrompt, /Assignment of Contract PDF/);
  assert.match(contractPrompt, /4512 E Cactus Rd, Phoenix, AZ 85032/);
  assert.match(contractPrompt, /\$223,500/);
  assert.match(contractPrompt, /\$15,000/);
  assert.match(contractPrompt, /\$238,500/);

  const blob = createDealMemoMarkdownBlob(sampleMemo);
  assert.match(blob.type, /^text\/markdown/);
  const text = await blob.text();
  assert.match(text, /# 3-Option Deal Memo/);
});

test('fetchAgentMonitors, runAgentMonitorNow, and sweepDueAgentMonitors call exact Wave 3 REST endpoints', async () => {
  const calls: Array<{ url: string; method: string; token?: string }> = [];
  setAgentFetchOverride(async (url, init, fallbackToken) => {
    calls.push({ url, method: init?.method || 'GET', token: fallbackToken });
    if (url.endsWith('/api/ai/agent/monitors')) {
      return new Response(
        JSON.stringify({
          monitors: [
            {
              id: 'mon-phx',
              monitor_type: 'search_news',
              name: 'Phoenix 85032 Distressed & Rezoning Pulse',
              target_url_or_query: 'Phoenix 85032 zoning',
              schedule: 'daily',
              is_active: true,
              is_due: true,
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }
    if (url.endsWith('/api/ai/agent/monitors/mon-phx/run')) {
      return new Response(
        JSON.stringify({
          run_result: { latest_run: { changed: true } },
          monitors: [
            {
              id: 'mon-phx',
              monitor_type: 'search_news',
              name: 'Phoenix 85032 Distressed & Rezoning Pulse',
              target_url_or_query: 'Phoenix 85032 zoning',
              schedule: 'daily',
              is_active: true,
              is_due: false,
              latest_changed: true,
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }
    return new Response(
      JSON.stringify({
        swept_count: 1,
        results: [{ monitor_id: 'mon-phx' }],
        monitors: [],
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } }
    );
  });

  try {
    const listed = await fetchAgentMonitors('http://127.0.0.1:3203', 'tok-123');
    assert.equal(listed.length, 1);
    assert.equal(listed[0].id, 'mon-phx');

    const ran = await runAgentMonitorNow('http://127.0.0.1:3203', 'tok-123', 'mon-phx');
    assert.equal(ran.run_result?.latest_run?.changed, true);
    assert.equal(ran.monitors[0].latest_changed, true);

    const swept = await sweepDueAgentMonitors('http://127.0.0.1:3203', 'tok-123');
    assert.equal(swept.swept_count, 1);

    assert.deepEqual(
      calls.map((c) => `${c.method} ${c.url}`),
      [
        'GET http://127.0.0.1:3203/api/ai/agent/monitors',
        'POST http://127.0.0.1:3203/api/ai/agent/monitors/mon-phx/run',
        'POST http://127.0.0.1:3203/api/ai/agent/monitors/sweep-due',
      ]
    );
  } finally {
    setAgentFetchOverride(null);
  }
});

test('Wave 3 UI files wire attachments, monitors drawer, deal_memo_card, fetchWithAuth, and seafoam brand invariants', () => {
  const streamSrc = read('src/lib/agent-stream.ts');
  const attachSrc = read('src/components/agent/AgentWorkspaceAttachments.tsx');
  const cardSrc = read('src/components/agent/AgentArtifactCard.tsx');
  const workspaceSrc = read('src/pages/AgentWorkspace.tsx');
  const quickSrc = read('src/components/agent/AgentQuickActions.tsx');

  // Re-export check on AgentWorkspaceAttachments.tsx
  assert.match(attachSrc, /buildPromptWithAttachments/);
  assert.match(attachSrc, /Attach CSV \/ Inspection/);
  assert.match(attachSrc, /Add Photo URL/);

  // deal_memo_card UI contract checks
  assert.ok(streamSrc.includes("'deal_memo_card'"));
  assert.match(streamSrc, /fetchWithAuth/);
  assert.match(cardSrc, /artifact\.kind === "deal_memo_card"/);
  assert.match(cardSrc, /Copy Cash-Buyer Blast/);
  assert.match(cardSrc, /Copied!/);
  assert.match(cardSrc, /Download Deal Memo \(\.md\)/);
  assert.match(cardSrc, /Generate Assignment Contract PDF/);

  // AgentWorkspace monitors drawer & drag-and-drop composer
  assert.match(workspaceSrc, /Web &amp; Docket Monitors|Web & Docket Monitors/);
  assert.match(workspaceSrc, /Sweep Due/);
  assert.match(workspaceSrc, /fetchAgentMonitors/);
  assert.match(workspaceSrc, /runAgentMonitorNow/);
  assert.match(workspaceSrc, /sweepDueAgentMonitors/);
  assert.match(workspaceSrc, /handleComposerDrop/);

  // AgentQuickActions 3-Option Offer & Dispo Packet starter
  assert.match(quickSrc, /3-Option Offer & Dispo Packet/);

  // Strict seafoam brand invariant check across all Wave 3 files
  const forbiddenPatterns = [
    new RegExp('#06b' + '6d4', 'i'),
    new RegExp('#22d' + '3ee', 'i'),
    new RegExp('#089' + '1b2', 'i'),
    new RegExp('rgba\\(\\s*6\\s*,\\s*182\\s*,\\s*212', 'i'),
    new RegExp('hsl\\(\\s*187\\s+85%\\s+53%', 'i'),
  ];

  for (const [name, content] of [
    ['src/lib/agent-stream.ts', streamSrc],
    ['src/components/agent/AgentWorkspaceAttachments.tsx', attachSrc],
    ['src/components/agent/AgentArtifactCard.tsx', cardSrc],
    ['src/pages/AgentWorkspace.tsx', workspaceSrc],
    ['src/components/agent/AgentQuickActions.tsx', quickSrc],
  ] as const) {
    for (const pat of forbiddenPatterns) {
      assert.doesNotMatch(content, pat, `${name} violated seafoam brand invariant ${pat}`);
    }
  }
});
