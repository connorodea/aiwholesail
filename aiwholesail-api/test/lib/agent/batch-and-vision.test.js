const { test, after } = require('node:test');
const assert = require('node:assert/strict');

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
  batchLeadEnrichment,
  executeBatchLeadEnrichment,
  setBatchEnrichmentTestOverrides,
  makeCustomId,
  truncateUtf8Bytes,
  buildBatchJsonlLines,
  toRfc4180Csv,
} = require('../../../lib/agent/tools/batchLeadEnrichment');
const {
  visionRehabAnalyzer,
  executeVisionRehabAnalyzer,
  validateVisionImageUrl,
  assertSafeImageUrls,
  buildDeterministicVisionRehabReport,
} = require('../../../lib/agent/tools/visionRehabAnalyzer');

after(async () => {
  global.setInterval = origSetInterval;
  for (const handle of trackedIntervals) {
    handle?.unref?.();
  }
  await pool.end().catch(() => {});
});

test('makeCustomId and truncateUtf8Bytes enforce <=64-byte UTF-8 boundary and build valid Batch JSONL', () => {
  const longName =
    'Desert Sun Portfolio Acquisition & Distressed Residential Holdings Group of Maricopa County LLC';
  const cid = makeCustomId(3, longName);
  assert.ok(cid.startsWith('row-003-desert-sun-portfolio'));
  assert.ok(Buffer.byteLength(cid, 'utf8') <= 64);

  // Multi-byte UTF-8 safety check (e.g. 3-byte euro/CJK or 2-byte accented chars)
  const unicodeSliced = truncateUtf8Bytes('café-résumé-über-€€€€€', 12);
  assert.ok(Buffer.byteLength(unicodeSliced, 'utf8') <= 12);
  assert.ok(!unicodeSliced.includes('\uFFFD'), 'Should never produce replacement characters');

  const lines = buildBatchJsonlLines([
    {
      custom_id: cid,
      input: '4512 E Cactus Rd, Phoenix, AZ 85032 — Desert Sun Holdings LLC',
      address_hint: '4512 E Cactus Rd, Phoenix, AZ 85032',
      entity_hint: 'Desert Sun Holdings LLC',
      state: 'AZ',
    },
  ]);
  assert.equal(lines.length, 1);
  assert.equal(lines[0].custom_id, cid);
  assert.equal(lines[0].method, 'POST');
  assert.equal(lines[0].url, '/v1/responses');
  assert.equal(lines[0].body.response_format.type, 'json_schema');
});

test('batch_lead_enrichment enforces concurrency=4, joins by custom_id, emits batch_enrichment_table & RFC4180 CSV', async () => {
  let activeInFlight = 0;
  let peakInFlight = 0;

  const items = [
    '4512 E Cactus Rd, Phoenix, AZ 85032 — Desert Sun Holdings LLC',
    'Lone Star Distressed Homes LLC, Austin, TX 78702',
    '901 Bayshore Blvd, Tampa, FL 33606 — Sunshine Revocable Living Trust',
    '2214 Peachtree Rd, Atlanta, GA 30309',
    ' Cactus Valley Equity Partners LLC, Scottsdale, AZ 85251',
    '718 Oakwood Ave, Columbus, OH 43205 — Buckeye Property Group LLC',
    '1402 Music Row, Nashville, TN 37212',
    '3309 Tryon St, Charlotte, NC 28203 — Queen City Rentals, Inc.',
    '512 Elm St, Dallas, TX 75201',
    '8840 Biscayne Blvd, Miami, FL 33138 — Coral Reef Ventures LLC',
  ];

  const mockedGroundedLookup = async ({ prompt, domainFilter }) => {
    assert.deepEqual(domainFilter, ['-pinterest.com', '-reddit.com', '-tiktok.com']);
    activeInFlight += 1;
    peakInFlight = Math.max(peakInFlight, activeInFlight);
    // Jitter completion order to prove custom_id join preserves exact input order
    await new Promise((r) => setTimeout(r, 8 + (activeInFlight % 3) * 6));
    activeInFlight -= 1;

    // Simulate one transient upstream failure on Columbus OH to verify per-row fallback resilience
    if (prompt.includes('Columbus')) {
      throw new Error('upstream_rate_limit');
    }

    return {
      configured: true,
      model: 'sonar-pro',
      answer: JSON.stringify({
        property_address: prompt.includes('4512 E Cactus')
          ? '4512 E Cactus Rd, Phoenix, AZ 85032'
          : 'Verified Subject Parcel',
        entity_or_owner: prompt.includes('Desert Sun')
          ? 'Desert Sun Holdings, "Series A" LLC'
          : 'Verified Entity LLC',
        likely_principal: 'Marcus Vance, Managing Member',
        distress_tags: ['Corporate Absentee', 'High Equity'],
        suggested_strategy: '70% MAO Cash Offer or Seller Carry',
        confidence: 'high',
      }),
      citations: ['https://ecorp.azcc.gov/EntitySearch/Index'],
    };
  };

  const capturedEvents = [];
  let result;
  await runWithAgentContext(
    { user: { id: 'u-batch-1', email: 'investor@aiwholesail.com' }, onEvent: (ev) => capturedEvents.push(ev) },
    async () => {
      result = await executeBatchLeadEnrichment(
        { source: 'items', items },
        { groundedLookupFn: mockedGroundedLookup }
      );
    }
  );

  assert.ok(peakInFlight <= 4, `Expected peak concurrency <= 4, got ${peakInFlight}`);
  assert.ok(peakInFlight >= 2, 'Expected parallel execution across worker pool');
  assert.equal(result.count, 10);
  assert.equal(result.rows.length, 10);

  // Verify input order preserved via custom_id join despite jitter & row #6 fallback
  assert.match(result.rows[0].custom_id, /^row-001-/);
  assert.equal(result.rows[0].likely_principal, 'Marcus Vance, Managing Member');
  assert.equal(result.rows[0].confidence, 'high');
  // Row #6 (Columbus OH) fell back cleanly without dropping from the output
  assert.match(result.rows[5].custom_id, /^row-006-/);
  assert.equal(result.rows[5].confidence, 'baseline');
  assert.match(result.rows[5].state_sos_portal, /ohiosos\.gov/);

  // RFC4180 CSV check (escaped quotes + commas + CRLF line breaks)
  assert.ok(result.csv_text.includes('\r\n'));
  assert.ok(
    result.csv_text.startsWith(
      'custom_id,input,property_address,entity_or_owner,likely_principal,state_sos_portal,distress_tags,suggested_strategy,confidence\r\n'
    )
  );
  // Embedded quotes in 'Desert Sun Holdings, "Series A" LLC' must be RFC4180-escaped as ""Series A""
  assert.ok(result.csv_text.includes('"Desert Sun Holdings, ""Series A"" LLC"'));

  // SSE Artifact check
  assert.equal(capturedEvents.length, 1);
  assert.equal(capturedEvents[0].type, 'artifact');
  assert.equal(capturedEvents[0].artifact.kind, 'batch_enrichment_table');
  assert.equal(capturedEvents[0].artifact.data.count, 10);
});

test('batch_lead_enrichment source="pipeline" enriches authenticated user PostgreSQL leads', async () => {
  // Require authenticated user when source='pipeline'
  await assert.rejects(
    () => executeBatchLeadEnrichment({ source: 'pipeline' }),
    /Authenticated user context required/
  );

  const mockDbQuery = async (sql, params) => {
    assert.match(sql, /FROM leads/i);
    assert.equal(params[0], 'u-pipe-99');
    return {
      rows: [
        {
          id: 'lead-1',
          property_id: 'zpid-101',
          status: 'negotiating',
          notes: 'Vacant property with tax delinquency notice; owned by Cactus Horizon Trust',
          property_data: {
            address: '1820 N Central Ave, Phoenix, AZ 85004',
            ownerName: 'Cactus Horizon Trust',
            price: 195000,
            arv: 310000,
            daysOnMarket: 94,
          },
        },
      ],
    };
  };

  const directEvents = [];
  setBatchEnrichmentTestOverrides({
    dbQueryFn: mockDbQuery,
    groundedLookupFn: async () => ({ configured: false, answer: null, citations: [] }),
  });
  let res;
  try {
    res = await runWithAgentContext(
      { user: { id: 'u-pipe-99', email: 'ops@aiwholesail.com' }, onEvent: (e) => directEvents.push(e) },
      async () => {
        const blocks = await batchLeadEnrichment.run({ source: 'pipeline', limit: 5 });
        assert.equal(blocks[0].type, 'text');
        return JSON.parse(blocks[0].text);
      }
    );
  } finally {
    setBatchEnrichmentTestOverrides(null);
  }

  assert.equal(res.source, 'pipeline');
  assert.equal(res.count, 1);
  assert.equal(res.rows[0].entity_or_owner, 'Cactus Horizon Trust');
  assert.ok(res.rows[0].distress_tags.some((t) => /Probate \/ Trust/i.test(t)));
  assert.ok(res.rows[0].distress_tags.some((t) => /Vacant/i.test(t)));
  assert.equal(directEvents[0].artifact.kind, 'batch_enrichment_table');
});

test('vision_rehab_analyzer SSRF guard blocks HTTP, localhost, private RFC1918, loopback, IMDS & >6 URLs', async () => {
  const unsafeUrls = [
    'http://images.zillowstatic.com/fp/photo1.jpg',
    'https://localhost:8080/secret.png',
    'https://127.0.0.1/admin.jpg',
    'https://169.254.169.254/latest/meta-data/',
    'https://10.0.0.12/internal.webp',
    'https://192.168.1.50/router.png',
    'https://[::1]/loopback.jpg',
  ];

  for (const bad of unsafeUrls) {
    const check = await validateVisionImageUrl(bad);
    assert.equal(check.ok, false, `Expected SSRF guard to reject ${bad}`);
    await assert.rejects(
      () => executeVisionRehabAnalyzer({ property_address: '100 Main St', image_urls: [bad] }),
      /SSRF check blocked image URL/
    );
  }

  await assert.rejects(
    () =>
      assertSafeImageUrls(
        Array.from({ length: 7 }, (_, i) => `https://photos.example.com/p${i}.jpg`),
        { urlValidatorFn: async () => null }
      ),
    /maximum is 6/
  );

  const valid = await assertSafeImageUrls(
    ['https://photos.example.com/front.jpg', 'https://photos.example.com/kitchen.jpg'],
    { urlValidatorFn: async () => null }
  );
  assert.equal(valid.length, 2);
});

test('vision_rehab_analyzer deterministic inspection analyzer scores condition, hazards, and exact trade sums', async () => {
  const heavyReport = buildDeterministicVisionRehabReport({
    property_address: '742 Evergreen Terrace, Phoenix, AZ 85032',
    sqft: 1800,
    year_built: 1962,
    inspection_notes:
      'Active roof leak over master bedroom with rotted decking; Federal Pacific (FPE) electrical panel in garage; cast iron sewer belly noted on scope.',
  });

  assert.equal(heavyReport.overall_condition, 'distressed_heavy');
  assert.equal(heavyReport.condition_grade, 'D');
  assert.equal(heavyReport.recommended_rehab_tier, 'heavy_gut');
  assert.ok(heavyReport.red_flags.some((f) => /Roof membrane/i.test(f)));
  assert.ok(heavyReport.red_flags.some((f) => /electrical panel/i.test(f)));
  assert.ok(heavyReport.red_flags.some((f) => /Pre-1978/i.test(f)));

  const tradeSum = heavyReport.trade_breakdown.reduce((s, t) => s + t.estimated_cost, 0);
  assert.equal(tradeSum, heavyReport.total_estimated_rehab);
  assert.equal(
    heavyReport.cost_per_sqft,
    Math.round((heavyReport.total_estimated_rehab / 1800) * 100) / 100
  );

  const structuralReport = buildDeterministicVisionRehabReport({
    property_address: '19 Oak St, Dallas, TX 75201',
    sqft: 1600,
    year_built: 1974,
    inspection_notes: 'Differential foundation settling with 3/4-inch stair-step cracks; engineer recommends 11 piers.',
  });
  assert.equal(structuralReport.overall_condition, 'severe_structural');
  assert.equal(structuralReport.condition_grade, 'F');
  assert.equal(structuralReport.recommended_rehab_tier, 'structural');
});

test('vision_rehab_analyzer multimodal /v1/responses pipeline sends input_image + input_file and emits vision_rehab_report', async () => {
  let capturedRequest = null;
  const mockHttpPost = async (url, body) => {
    capturedRequest = { url, body };
    return {
      data: {
        status: 'completed',
        citations: ['https://www.phoenix.gov/pdd/permits'],
        output: [
          {
            type: 'message',
            content: [
              {
                type: 'output_text',
                text: JSON.stringify({
                  overall_condition: 'distressed_heavy',
                  recommended_rehab_tier: 'heavy_gut',
                  red_flags: ['Visible water staining on kitchen ceiling drywall', 'Original 1970s cabinetry'],
                  trade_breakdown: [
                    { trade: 'Roof & Exterior', condition: 'poor', estimated_cost: 16500, notes: 'Full shingle replacement' },
                    { trade: 'Kitchen & Appliances', condition: 'poor', estimated_cost: 24000, notes: 'Full gut kitchen remodel' },
                    { trade: 'Bathrooms', condition: 'fair', estimated_cost: 12000, notes: '2 bath refresh' },
                    { trade: 'HVAC, Plumbing & Electrical', condition: 'poor', estimated_cost: 18500, notes: '200A panel + condenser' },
                    { trade: 'Flooring & Paint', condition: 'fair', estimated_cost: 14000, notes: 'LVP + interior paint' },
                    { trade: 'Contingency (10%)', condition: 'fair', estimated_cost: 8500, notes: '10% reserve' },
                  ],
                }),
              },
            ],
          },
        ],
      },
    };
  };

  const capturedArtifacts = [];
  const report = await runWithAgentContext(
    { user: { id: 'u-vis-1' }, onEvent: (ev) => capturedArtifacts.push(ev) },
    async () =>
      executeVisionRehabAnalyzer(
        {
          property_address: '4512 E Cactus Rd, Phoenix, AZ 85032',
          sqft: 1870,
          year_built: 1976,
          image_urls: ['https://photos.example.com/kitchen.jpg', 'https://photos.example.com/roof.jpg'],
          inspection_notes: 'Seller disclosure notes prior ceiling leak in kitchen.',
        },
        {
          apiKey: 'pplx-test-key',
          urlValidatorFn: async () => null,
          httpPostFn: mockHttpPost,
        }
      )
  );

  assert.match(capturedRequest.url, /\/v1\/responses$/);
  const parts = capturedRequest.body.input[0].content;
  assert.equal(parts.filter((p) => p.type === 'input_image').length, 2);
  assert.equal(parts.filter((p) => p.type === 'input_file').length, 1);

  assert.equal(report.mode, 'perplexity_multimodal');
  assert.equal(report.condition_grade, 'D');
  assert.equal(report.recommended_rehab_tier, 'heavy_gut');
  assert.equal(report.total_estimated_rehab, 93500);
  assert.ok(report.red_flags.some((f) => /kitchen ceiling/i.test(f)));
  assert.ok(report.red_flags.some((f) => /Pre-1978/i.test(f)));

  assert.equal(capturedArtifacts.length, 1);
  assert.equal(capturedArtifacts[0].artifact.kind, 'vision_rehab_report');
  assert.equal(capturedArtifacts[0].artifact.data.total_estimated_rehab, 93500);

  // Also verify betaZodTool.run wrapper offline
  const toolBlocks = await visionRehabAnalyzer.run({
    property_address: '200 Commerce St, Fort Worth, TX 76102',
    sqft: 1500,
    year_built: 2015,
    inspection_notes: 'Turnkey newly renovated interior and move-in ready.',
  });
  const parsedTool = JSON.parse(toolBlocks[0].text);
  assert.equal(parsedTool.overall_condition, 'turnkey');
  assert.equal(parsedTool.condition_grade, 'A');
});
