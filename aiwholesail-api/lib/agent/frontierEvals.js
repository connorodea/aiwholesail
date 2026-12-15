/**
 * Frontier Evals & Regression Harness
 * (`model vs. harness · memorization vs. reasoning · helpfulness · research ability`).
 *
 * Implements the "Frontier evals" foundation pillar from the AIWholesail
 * Automated Research Scientist framework + Perplexity Cookbook's
 * `agent-api-regression-testing` pattern (turning real user failures into
 * permanent regression checks).
 */

const { computeInvestorUnderwriting } = require('./tools/investorUnderwriting');
const { evaluateActionGate } = require('./actionGate');
const { scoreAgentTurnRubric } = require('./verifiableRubric');
const { buildOfflineStructuredResearch } = require('./tools/webRealEstateResearch');
const { scoreBuyerMatch } = require('./tools/cashBuyersCrm');

function runFrontierEvalSuite() {
  const startedAt = Date.now();
  const cases = [];

  function check(axis, name, fn) {
    const t0 = performance.now();
    try {
      const detail = fn();
      cases.push({
        axis,
        name,
        passed: true,
        duration_ms: Number((performance.now() - t0).toFixed(2)),
        detail,
      });
    } catch (err) {
      cases.push({
        axis,
        name,
        passed: false,
        duration_ms: Number((performance.now() - t0).toFixed(2)),
        error: err.message,
      });
    }
  }

  // 1. AXIS: model_vs_harness — Proves tool-harness eliminates arithmetic drift
  check('model_vs_harness', 'Deterministic 70% MAO + Rehab + Fee invariant across edge prices', () => {
    const u = computeInvestorUnderwriting({
      address: 'Eval Subject #1',
      list_price: 237500,
      arv: 365000,
      repair_estimate: 42850,
      assignment_fee: 14500,
    });
    const exactMao = Math.round(365000 * 0.70 - 42850 - 14500);
    if (u.wholesale.mao_70_standard !== exactMao) {
      throw new Error(`Expected ${exactMao}, got ${u.wholesale.mao_70_standard}`);
    }
    return `Exact MAO=$${exactMao.toLocaleString()} verified`;
  });

  check('model_vs_harness', 'Rubric penalizes un-harnessed mental deal math vs tool-backed math', () => {
    const harnessed = scoreAgentTurnRubric({
      userPrompt: 'Calculate MAO and DSCR on 123 Main',
      assistantText: '- **70% MAO:** $191,000\n- **DSCR:** 1.31x',
      toolEvents: ['investor_underwriting'],
      artifacts: [{ kind: 'underwriting_report' }],
      citations: [],
    });
    const unharnessed = scoreAgentTurnRubric({
      userPrompt: 'Calculate MAO and DSCR on 123 Main',
      assistantText: 'I estimate the MAO is roughly around $190k.',
      toolEvents: [],
      artifacts: [],
      citations: [],
    });
    if (!(harnessed.overall_score > unharnessed.overall_score + 15)) {
      throw new Error('Rubric failed to distinguish harnessed vs un-harnessed math');
    }
    return `Harnessed=${harnessed.overall_score} vs Raw=${unharnessed.overall_score}`;
  });

  // 2. AXIS: memorization_vs_reasoning — Novel multi-exit trade-off detection
  check('memorization_vs_reasoning', 'Identifies Subject-To creative exit when list price exceeds cash MAO', () => {
    const tightDeal = computeInvestorUnderwriting({
      address: 'Tight Equity Retail Listing',
      list_price: 290000,
      arv: 315000,
      repair_estimate: 10000,
      monthly_rent: 2850,
      existing_loan_balance: 245000,
      existing_interest_rate_pct: 3.125,
    });
    if (tightDeal.wholesale.mao_70_standard >= 290000) {
      throw new Error('Cash MAO should be below list price on tight spread');
    }
    if (!tightDeal.creative_finance.viable) {
      throw new Error('Creative finance should be flagged viable on low-rate sub-to with strong rent');
    }
    return `Cash MAO $${tightDeal.wholesale.mao_70_standard.toLocaleString()} < Ask, Creative CF +$${tightDeal.creative_finance.monthly_net_cash_flow}/mo viable`;
  });

  // 3. AXIS: helpfulness — Action Gate safety + buyer disposition matching precision
  check('helpfulness', 'Action Gate blocks unconfirmed live email & allows confirmed workflow', () => {
    const blocked = evaluateActionGate({
      toolName: 'outreach_campaigns',
      action: 'send_email',
      input: { confirm_send: false },
    });
    const allowed = evaluateActionGate({
      toolName: 'outreach_campaigns',
      action: 'send_email',
      input: { confirm_send: true },
    });
    if (blocked.verdict !== 'block' || allowed.verdict !== 'allow') {
      throw new Error('Action Gate verdict mismatch');
    }
    return `Unconfirmed=block (p=${blocked.probabilities.on_policy}), Confirmed=allow (p=${allowed.probabilities.on_policy})`;
  });

  check('helpfulness', 'Buyer matching ranks exact market + budget buyer above out-of-area buyer', () => {
    const localBuyer = scoreBuyerMatch(
      { id: '1', first_name: 'A', last_name: 'B', criteria: { locations: ['85032'], minPrice: 150000, maxPrice: 260000, propertyTypes: ['house'] } },
      { address: 'Phoenix AZ 85032', asking_price: 210000, property_type: 'house' }
    );
    const outBuyer = scoreBuyerMatch(
      { id: '2', first_name: 'C', last_name: 'D', criteria: { locations: ['33602'], minPrice: 400000, maxPrice: 600000, propertyTypes: ['condo'] } },
      { address: 'Phoenix AZ 85032', asking_price: 210000, property_type: 'house' }
    );
    if (!(localBuyer.match_score >= 80 && outBuyer.match_score < 20)) {
      throw new Error('Buyer ranking failed');
    }
    return `Local=${localBuyer.match_score}% vs Mismatch=${outBuyer.match_score}%`;
  });

  // 4. AXIS: research_ability — Domain-filtered LLC veil piercing & statutory regimes
  check('research_ability', 'LLC veil-piercing & state foreclosure statutory mapping', () => {
    const azLlc = buildOfflineStructuredResearch({
      research_type: 'llc_entity_veil_pierce',
      entity_name: 'Cactus Equity Partners LLC',
      state: 'AZ',
      query: 'Find principal of Cactus Equity Partners LLC',
    });
    const txForeclosure = buildOfflineStructuredResearch({
      research_type: 'foreclosure_and_tax_sale_rules',
      state: 'TX',
      query: 'Texas foreclosure timeline',
    });
    if (!azLlc.verification_portals[0].url.includes('azcc.gov')) {
      throw new Error('Expected Arizona Corporation Commission portal');
    }
    if (!txForeclosure.key_findings[0].includes('Non-Judicial')) {
      throw new Error('Expected Texas Non-Judicial classification');
    }
    return 'AZ SOS + TX Non-Judicial statutory intel verified';
  });

  const passed = cases.filter((c) => c.passed).length;
  const byAxis = {};
  for (const c of cases) {
    if (!byAxis[c.axis]) byAxis[c.axis] = { total: 0, passed: 0 };
    byAxis[c.axis].total += 1;
    if (c.passed) byAxis[c.axis].passed += 1;
  }

  return {
    total: cases.length,
    passed,
    failed: cases.length - passed,
    pass_rate_pct: Math.round((passed / cases.length) * 100),
    duration_ms: Date.now() - startedAt,
    axes: byAxis,
    cases,
  };
}

module.exports = { runFrontierEvalSuite };
