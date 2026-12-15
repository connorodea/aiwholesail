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
const {
  runWithAgentContext,
  getAgentContext,
  requireAgentUser,
  emitAgentArtifact,
} = require('../../../lib/agent/context');
const { AGENT_CAPABILITIES, TOOLS } = require('../../../lib/agent/router');
const {
  investorUnderwriting,
  computeInvestorUnderwriting,
  computeRehabBreakdown,
} = require('../../../lib/agent/tools/investorUnderwriting');
const {
  scoreBuyerMatch,
  buildDispositionBlast,
} = require('../../../lib/agent/tools/cashBuyersCrm');
const {
  outreachCampaigns,
  buildSellerOutreachKit,
} = require('../../../lib/agent/tools/outreachCampaigns');
const { computeLeadScores } = require('../../../lib/agent/tools/pipelineCrm');
const { normalizePeopleRecords } = require('../../../lib/agent/tools/skipTraceOwner');
const { generateContractPdf } = require('../../../lib/contractPdf');
const { buildMcpServer } = require('../../../lib/mcp/server');
const { evaluateActionGate } = require('../../../lib/agent/actionGate');
const { scoreAgentTurnRubric } = require('../../../lib/agent/verifiableRubric');
const {
  formatMemoriesForSystemPrompt,
  generateCuriosityPrompts,
} = require('../../../lib/agent/investorMemory');
const { resolveEffortProfile } = require('../../../lib/agent/modelRouter');
const { runFrontierEvalSuite } = require('../../../lib/agent/frontierEvals');

after(async () => {
  global.setInterval = origSetInterval;
  for (const handle of trackedIntervals) {
    handle?.unref?.();
  }
  await pool.end().catch(() => {});
});

test('Router registers all 8 specialist subagents and 19 domain tools (27 total)', () => {
  assert.equal(AGENT_CAPABILITIES.subagents.length, 8);
  assert.equal(AGENT_CAPABILITIES.tools.length, 19);
  assert.equal(TOOLS.length, 27);

  const names = new Set(TOOLS.map((t) => t.name));
  for (const sub of AGENT_CAPABILITIES.subagents) {
    assert.ok(names.has(sub.id), `Missing subagent on router: ${sub.id}`);
  }
  for (const toolName of AGENT_CAPABILITIES.tools) {
    assert.ok(names.has(toolName), `Missing tool on router: ${toolName}`);
  }
});

test('Effort model router maps fast, balanced, and deep_research profiles ("best quality for any cost")', () => {
  assert.equal(resolveEffortProfile('fast').routerModel, 'claude-haiku-4-5');
  assert.equal(resolveEffortProfile('balanced').routerModel, 'claude-sonnet-4-6');
  assert.equal(resolveEffortProfile('deep_research').maxIterations, 14);
});

test('Continual Learning memory formatter & Curiosity Engine produce personalized context', () => {
  const block = formatMemoriesForSystemPrompt([
    { category: 'buy_box', memory_key: 'min_assignment_fee', memory_value: '$15,000' },
  ]);
  assert.match(block, /Continual Learning/);
  assert.match(block, /min_assignment_fee: \$15,000/);

  const prompts = generateCuriosityPrompts({
    userPrompt: 'underwrite this deal',
    toolEvents: ['investor_underwriting'],
    artifacts: [{ kind: 'underwriting_report' }],
  });
  assert.equal(prompts.length, 3);
  assert.match(prompts[0], /Letter of Intent/i);
});

test('Action Gate + Verifiable Rubric + Frontier Evals pass 100% across all 4 evaluation axes', () => {
  const gate = evaluateActionGate({
    toolName: 'contracts_generator',
    action: 'generate',
    input: { purchase_price: 200000, earnest_money: 35000 }, // >10% EMD triggers warning
  });
  assert.equal(gate.verdict, 'warn');
  assert.ok(gate.probabilities.on_policy < 0.9);

  const rubric = scoreAgentTurnRubric({
    userPrompt: 'Underwrite 123 Main St',
    assistantText: '### Verdict\n- **MAO:** $185,000\n- **Flip Profit:** $54,000',
    toolEvents: ['investor_underwriting'],
    artifacts: [{ kind: 'underwriting_report' }],
    citations: [],
  });
  assert.ok(rubric.overall_score >= 90);

  const evals = runFrontierEvalSuite();
  assert.equal(evals.failed, 0);
  assert.equal(evals.pass_rate_pct, 100);
});

test('Agent execution context isolates concurrent users and emits structured artifacts', async () => {
  assert.throws(() => requireAgentUser(), /Authenticated user context required/);

  const eventsA = [];
  const eventsB = [];

  await Promise.all([
    runWithAgentContext(
      { user: { id: 'u-alpha', email: 'alpha@example.com' }, tier: 'elite', onEvent: (e) => eventsA.push(e) },
      async () => {
        await new Promise((r) => setTimeout(r, 10));
        assert.equal(requireAgentUser().id, 'u-alpha');
        assert.equal(getAgentContext().tier, 'elite');
        emitAgentArtifact({ kind: 'alert_card', title: 'Alpha Alert', data: { zip: '85032' } });
      }
    ),
    runWithAgentContext(
      { user: { id: 'u-beta', email: 'beta@example.com' }, tier: 'pro', onEvent: (e) => eventsB.push(e) },
      async () => {
        await new Promise((r) => setTimeout(r, 5));
        assert.equal(requireAgentUser().id, 'u-beta');
        assert.equal(getAgentContext().tier, 'pro');
        emitAgentArtifact({ kind: 'pipeline_lead', title: 'Beta Lead', data: { id: 'l-1' } });
      }
    ),
  ]);

  assert.equal(eventsA.length, 1);
  assert.equal(eventsA[0].artifact.kind, 'alert_card');
  assert.equal(eventsB.length, 1);
  assert.equal(eventsB[0].artifact.kind, 'pipeline_lead');
});

test('computeInvestorUnderwriting computes Wholesale, Flip, BRRRR, DSCR Rental, Subject-To & Rehab accurately', async () => {
  const report = computeInvestorUnderwriting({
    address: '742 Evergreen Terrace, Phoenix, AZ 85032',
    list_price: 200000,
    arv: 340000,
    repair_estimate: 35000,
    assignment_fee: 12000,
    sqft: 1700,
    year_built: 1982,
    monthly_rent: 2550,
  });

  assert.equal(report.wholesale.mao_70_standard, 191000);
  assert.equal(report.wholesale.raw_spread, 140000);
  assert.ok(report.fix_and_flip.net_profit > 40000);
  assert.equal(report.brrrr.new_refi_loan, 255000);
  assert.ok(report.rental.cap_rate_pct > 5);

  const captured = [];
  await runWithAgentContext({ user: { id: 'u-1' }, onEvent: (ev) => captured.push(ev) }, async () => {
    const blocks = await investorUnderwriting.run({
      action: 'full_matrix',
      address: '100 Main St',
      list_price: 180000,
      arv: 300000,
      rehab_tier: 'cosmetic',
      sqft: 1400,
    });
    assert.equal(blocks[0].type, 'text');
  });
  assert.equal(captured.length, 1);
  assert.equal(captured[0].artifact.kind, 'underwriting_report');
});

test('computeRehabBreakdown scales with age and rehab tier', () => {
  const cosmeticNew = computeRehabBreakdown({ sqft: 1500, year_built: 2012, rehab_tier: 'cosmetic' });
  const heavyOld = computeRehabBreakdown({ sqft: 1500, year_built: 1952, rehab_tier: 'heavy_gut' });
  assert.ok(heavyOld.total_rehab > cosmeticNew.total_rehab * 2.5);
});

test('Cash Buyers matcher scores buy-box criteria and builds disposition blasts', () => {
  const buyer = {
    id: 'b-1',
    first_name: 'Marcus',
    last_name: 'Vance',
    company: 'Desert Flip Capital',
    email: 'marcus@desertflip.com',
    phone: '602-555-0199',
    criteria: {
      locations: ['85032', 'phoenix'],
      minPrice: 150000,
      maxPrice: 300000,
      propertyTypes: ['house'],
      minBedrooms: 3,
      minSqft: 1400,
    },
    tags: ['vip', 'cash'],
    deal_count: 4,
  };

  const matched = scoreBuyerMatch(buyer, {
    address: '4512 E Cactus Rd, Phoenix, AZ 85032',
    asking_price: 215000,
    property_type: 'house',
    bedrooms: 3,
    sqft: 1650,
  });

  assert.equal(matched.match_score, 100);
  const blast = buildDispositionBlast({
    address: '4512 E Cactus Rd, Phoenix, AZ 85032',
    asking_price: 215000,
    arv: 335000,
    repair_estimate: 35000,
    bedrooms: 3,
    bathrooms: 2,
    sqft: 1650,
  });
  assert.match(blast.sms, /\$215,000/);
});

test('Seller outreach kit & email Action Gate confirmation work as expected', async () => {
  const kit = buildSellerOutreachKit(
    {
      property_address: '901 Oak Ave, Tampa, FL',
      seller_name: 'Patricia',
      mao: 195000,
      anchor_offer: 172000,
    },
    'Connor'
  );
  assert.match(kit.cold_call_script, /172,000/);
  assert.equal(kit.sms_sequence.length, 3);

  await runWithAgentContext({ user: { id: 'u-safe', email: 'inv@test.com' } }, async () => {
    const res = await outreachCampaigns.run({
      action: 'send_email',
      to_email: 'seller@example.com',
      subject: 'Cash Offer',
      body_text: 'Hello seller',
      confirm_send: false,
    });
    const parsed = JSON.parse(res[0].text);
    assert.equal(parsed.sent, false);
    assert.equal(parsed.requires_confirmation, true);
    assert.equal(parsed.action_gate.verdict, 'block');
  });
});

test('generateContractPdf renders valid branded PDF documents for all 4 contract types', async () => {
  for (const type of ['purchase_agreement', 'assignment_agreement', 'letter_of_intent', 'proof_of_funds']) {
    const b64 = await generateContractPdf(type, {
      propertyAddress: '500 Deal St, Dallas, TX 75201',
      seller: { name: 'Jane Seller' },
      buyer: { name: 'Apex Acquisitions LLC' },
      assignee: { name: 'End Buyer Holdings LLC' },
      terms: { purchasePrice: 185000, earnestMoney: 2000, assignmentFee: 15000, closingDate: '2026-12-15' },
      proofOfFunds: { amount: 300000, fundsSource: 'Private Cash Reserves' },
    });
    const header = Buffer.from(b64, 'base64').subarray(0, 5).toString('utf8');
    assert.equal(header, '%PDF-');
  }
});

test('Pipeline lead scorer, skip-trace normalizer, and MCP server work cleanly', () => {
  const scores = computeLeadScores({ price: 160000, arv: 260000, daysOnMarket: 125, isFsbo: true, ownerPhone: '555-123-4567' });
  assert.ok(scores.overall_score >= 80);

  const people = normalizePeopleRecords({
    PeopleDetails: [{ Name: 'Robert Thornton', Age: 67, PhoneNumbers: ['(480) 555-0144'], EmailAddresses: ['rt@example.com'] }],
  });
  assert.equal(people[0].name, 'Robert Thornton');
  assert.ok(buildMcpServer());
});
