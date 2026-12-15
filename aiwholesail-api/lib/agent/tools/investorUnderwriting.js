/**
 * investor_underwriting — Institutional Multi-Strategy Real Estate Underwriting
 * & Rehab Cost Estimator.
 *
 * Computes deterministic numbers across all major real estate investor exit
 * strategies in one shot:
 *   1. Wholesale / Assignment (65% / 70% / 75% / custom ARV MAO ladder + end-buyer ROI check)
 *   2. Fix & Flip (purchase + rehab + holding + buy/sell closing -> net profit, ROI, annualized ROI)
 *   3. BRRRR (Buy, Rehab, Rent, Refinance, Repeat -> refi proceeds, cash left in deal, post-refi cash flow & DSCR)
 *   4. Buy & Hold Rental (NOI, Cap Rate, Cash-on-Cash, DSCR, 1% rule, break-even occupancy)
 *   5. Creative Finance / Subject-To / Seller Carry (entry fee, cash-on-cash on entry, monthly spread)
 *   6. Itemized Rehab Cost Estimator (by sqft, year built, and scope tier)
 */

const { z } = require('zod/v4');
const { betaZodTool } = require('@anthropic-ai/sdk/helpers/beta/zod');
const { emitAgentArtifact } = require('../context');

const REHAB_TIERS = {
  cosmetic: { ratePerSqft: 20, label: 'Cosmetic (paint, carpet/LVP, fixtures, cleanup)' },
  light_moderate: { ratePerSqft: 35, label: 'Light-Moderate (kitchen/bath refresh, flooring, minor systems)' },
  heavy_gut: { ratePerSqft: 65, label: 'Heavy / Full Rehab (kitchen, baths, roof/HVAC, electrical/plumbing)' },
  structural: { ratePerSqft: 95, label: 'Structural / Major Gut (foundation, layout, all mechanicals, envelope)' },
};

function round2(n) {
  return Math.round((Number(n) || 0) * 100) / 100;
}

function round0(n) {
  return Math.round(Number(n) || 0);
}

function monthlyPrincipalAndInterest(loanAmount, annualRatePct, termYears = 30) {
  if (!loanAmount || loanAmount <= 0) return 0;
  const r = (annualRatePct / 100) / 12;
  const n = termYears * 12;
  if (r === 0) return loanAmount / n;
  return (loanAmount * r * Math.pow(1 + r, n)) / (Math.pow(1 + r, n) - 1);
}

function computeRehabBreakdown({ sqft = 1500, year_built = 1985, rehab_tier = 'light_moderate', explicit_rehab }) {
  const tierInfo = REHAB_TIERS[rehab_tier] || REHAB_TIERS.light_moderate;
  const ageMultiplier =
    year_built && year_built < 1960 ? 1.2 :
    year_built && year_built < 1980 ? 1.1 :
    year_built && year_built > 2005 ? 0.9 : 1.0;

  const base = explicit_rehab != null && explicit_rehab >= 0
    ? explicit_rehab
    : round0(sqft * tierInfo.ratePerSqft * ageMultiplier);

  // Itemized allocation across standard trade buckets (sums to `base`)
  const contingency = round0(base * 0.10);
  const netTrades = Math.max(0, base - contingency);
  const breakdown = {
    kitchen_and_appliances: round0(netTrades * 0.24),
    bathrooms: round0(netTrades * 0.16),
    flooring_and_paint: round0(netTrades * 0.20),
    roof_and_exterior: round0(netTrades * 0.14),
    hvac_plumbing_electrical: round0(netTrades * 0.18),
    windows_doors_misc: round0(netTrades * 0.08),
    contingency_10pct: contingency,
  };

  return {
    total_rehab: base,
    rehab_tier,
    tier_label: tierInfo.label,
    sqft_used: sqft,
    year_built_used: year_built,
    cost_per_sqft: sqft > 0 ? round2(base / sqft) : 0,
    line_items: breakdown,
  };
}

function computeInvestorUnderwriting(input) {
  const address = input.address || 'Subject Property';
  const zpid = input.zpid || null;
  const listPrice = Number(input.list_price || input.purchase_price || 0);
  const arv = Number(input.arv || input.zestimate || listPrice);
  const sqft = Number(input.sqft || 1500);
  const yearBuilt = Number(input.year_built || 1985);
  const rehabTier = input.rehab_tier || 'light_moderate';

  const rehab = computeRehabBreakdown({
    sqft,
    year_built: yearBuilt,
    rehab_tier: rehabTier,
    explicit_rehab: input.repair_estimate,
  });
  const repairCost = rehab.total_rehab;

  const purchasePrice = Number(input.purchase_price || listPrice);
  const assignmentFee = input.assignment_fee != null ? Number(input.assignment_fee) : 12000;
  const arvRulePct = input.arv_rule_pct != null ? Number(input.arv_rule_pct) : 0.70;
  const holdingMonths = input.holding_months != null ? Number(input.holding_months) : 5;
  const buyClosingPct = input.buy_closing_pct != null ? Number(input.buy_closing_pct) : 0.02;
  const sellClosingPct = input.sell_closing_pct != null ? Number(input.sell_closing_pct) : 0.07; // 5-6% agent + 1-2% closing
  const hardMoneyRatePct = input.hard_money_rate_pct != null ? Number(input.hard_money_rate_pct) : 11.0;
  const hardMoneyPointsPct = input.hard_money_points_pct != null ? Number(input.hard_money_points_pct) : 2.0;
  const annualTaxes = input.annual_taxes != null ? Number(input.annual_taxes) : round0(arv * 0.012);
  const annualInsurance = input.annual_insurance != null ? Number(input.annual_insurance) : round0(Math.max(1200, arv * 0.005));

  // 1. WHOLESALE / ASSIGNMENT
  const mao65 = round0(arv * 0.65 - repairCost - assignmentFee);
  const mao70 = round0(arv * 0.70 - repairCost - assignmentFee);
  const mao75 = round0(arv * 0.75 - repairCost - assignmentFee);
  const maoCustom = round0(arv * arvRulePct - repairCost - assignmentFee);
  const anchorOffer = round0(maoCustom * 0.88); // Opening anchor ~12% below walk-away MAO
  const rawSpread = round0(arv - listPrice);
  const wholesaleSpreadAtMao = round0(maoCustom - listPrice);

  const wholesaleGrade =
    mao70 >= listPrice ? 'A (Works at 70% Rule at Ask!)' :
    mao75 >= listPrice ? 'B (Works at 75% Rule / Light Negotiation)' :
    mao70 >= listPrice * 0.85 ? 'C (Requires ~10-15% Discount)' :
    'D (Deep Discount / Creative Finance Needed)';

  const wholesale = {
    arv,
    list_price: listPrice,
    raw_spread: rawSpread,
    repair_estimate: repairCost,
    target_assignment_fee: assignmentFee,
    mao_65_conservative: mao65,
    mao_70_standard: mao70,
    mao_75_aggressive: mao75,
    mao_custom: maoCustom,
    opening_anchor_offer: anchorOffer,
    end_buyer_price_at_mao70: round0(mao70 + assignmentFee),
    discount_needed_from_list: round0(Math.max(0, listPrice - mao70)),
    discount_needed_pct: listPrice > 0 ? round2((Math.max(0, listPrice - mao70) / listPrice) * 100) : 0,
    grade: wholesaleGrade,
  };

  // 2. FIX & FLIP (at `purchasePrice`)
  const hmLoan = round0((purchasePrice + repairCost) * 0.85);
  const downPaymentCash = round0((purchasePrice + repairCost) - hmLoan);
  const loanPoints = round0(hmLoan * (hardMoneyPointsPct / 100));
  const monthlyHolding = round0(
    (hmLoan * (hardMoneyRatePct / 100)) / 12 +
    annualTaxes / 12 +
    annualInsurance / 12 +
    250 // utilities/lawn
  );
  const totalHoldingCost = round0(monthlyHolding * holdingMonths);
  const buyClosingCost = round0(purchasePrice * buyClosingPct);
  const sellClosingCost = round0(arv * sellClosingPct);
  const totalProjectCost = round0(
    purchasePrice + repairCost + buyClosingCost + loanPoints + totalHoldingCost + sellClosingCost
  );
  const netFlipProfit = round0(arv - totalProjectCost);
  const cashRequiredFlip = round0(downPaymentCash + buyClosingCost + loanPoints + totalHoldingCost);
  const flipCashOnCashPct = cashRequiredFlip > 0 ? round2((netFlipProfit / cashRequiredFlip) * 100) : 0;
  const flipMarginPct = arv > 0 ? round2((netFlipProfit / arv) * 100) : 0;
  const flipAnnualizedRoiPct = holdingMonths > 0 ? round2(flipCashOnCashPct * (12 / holdingMonths)) : 0;

  const fix_and_flip = {
    purchase_price: purchasePrice,
    repair_estimate: repairCost,
    arv,
    holding_months: holdingMonths,
    buy_closing_cost: buyClosingCost,
    loan_points_cost: loanPoints,
    total_holding_cost: totalHoldingCost,
    sell_closing_and_commissions: sellClosingCost,
    total_all_in_cost: totalProjectCost,
    net_profit: netFlipProfit,
    profit_margin_pct: flipMarginPct,
    cash_required: cashRequiredFlip,
    cash_on_cash_roi_pct: flipCashOnCashPct,
    annualized_roi_pct: flipAnnualizedRoiPct,
    viable: netFlipProfit >= 25000 && flipMarginPct >= 10,
  };

  // 3. BUY & HOLD RENTAL + DSCR
  const monthlyRent = input.monthly_rent != null
    ? Number(input.monthly_rent)
    : round0(Math.max(950, arv * 0.0075)); // conservative 0.75% of ARV fallback when rent estimate not supplied
  const vacancyPct = input.vacancy_pct != null ? Number(input.vacancy_pct) : 0.06;
  const maintenanceCapexPct = input.maintenance_capex_pct != null ? Number(input.maintenance_capex_pct) : 0.10;
  const managementPct = input.management_pct != null ? Number(input.management_pct) : 0.08;
  const rentalRatePct = input.long_term_rate_pct != null ? Number(input.long_term_rate_pct) : 6.75;
  const rentalLtv = input.rental_ltv != null ? Number(input.rental_ltv) : 0.75;

  const effectiveGrossMonthly = monthlyRent * (1 - vacancyPct);
  const operatingExpensesMonthly =
    annualTaxes / 12 +
    annualInsurance / 12 +
    monthlyRent * maintenanceCapexPct +
    monthlyRent * managementPct;
  const monthlyNoi = effectiveGrossMonthly - operatingExpensesMonthly;
  const annualNoi = round0(monthlyNoi * 12);

  const rentalBasis = purchasePrice + repairCost;
  const rentalLoan = round0(purchasePrice * rentalLtv);
  const rentalMonthlyPI = monthlyPrincipalAndInterest(rentalLoan, rentalRatePct, 30);
  const monthlyCashFlow = round0(monthlyNoi - rentalMonthlyPI);
  const rentalCashDown = round0(purchasePrice * (1 - rentalLtv) + repairCost + buyClosingCost);
  const capRatePct = rentalBasis > 0 ? round2((annualNoi / rentalBasis) * 100) : 0;
  const rentalCocPct = rentalCashDown > 0 ? round2(((monthlyCashFlow * 12) / rentalCashDown) * 100) : 0;
  // Lender DSCR = Gross Rent / PITIA (standard DSCR loan formula)
  const monthlyPITIA = rentalMonthlyPI + annualTaxes / 12 + annualInsurance / 12;
  const dscr = monthlyPITIA > 0 ? round2(monthlyRent / monthlyPITIA) : 0;
  const onePercentRule = rentalBasis > 0 ? round2((monthlyRent / rentalBasis) * 100) : 0;

  const rental = {
    estimated_monthly_rent: monthlyRent,
    annual_noi: annualNoi,
    monthly_pi_debt_service: round0(rentalMonthlyPI),
    monthly_pitia: round0(monthlyPITIA),
    monthly_net_cash_flow: monthlyCashFlow,
    annual_net_cash_flow: round0(monthlyCashFlow * 12),
    cap_rate_pct: capRatePct,
    cash_on_cash_pct: rentalCocPct,
    dscr,
    dscr_qualifies_1_25: dscr >= 1.25,
    rent_to_cost_ratio_pct: onePercentRule,
    total_cash_invested: rentalCashDown,
  };

  // 4. BRRRR (Refinance at 75% of ARV after rehab)
  const refiLtv = input.refi_ltv != null ? Number(input.refi_ltv) : 0.75;
  const refiClosingPct = 0.025;
  const refiNewLoan = round0(arv * refiLtv);
  const refiClosingCost = round0(refiNewLoan * refiClosingPct);
  const brrrrAllInBeforeRefi = round0(purchasePrice + repairCost + buyClosingCost + round0(monthlyHolding * 4));
  const cashLeftInDeal = round0(brrrrAllInBeforeRefi + refiClosingCost - refiNewLoan);
  const brrrrPostRefiPI = monthlyPrincipalAndInterest(refiNewLoan, rentalRatePct, 30);
  const brrrrMonthlyCashFlow = round0(monthlyNoi - brrrrPostRefiPI);
  const brrrrPITIA = brrrrPostRefiPI + annualTaxes / 12 + annualInsurance / 12;
  const brrrrDscr = brrrrPITIA > 0 ? round2(monthlyRent / brrrrPITIA) : 0;
  const brrrrCocPct =
    cashLeftInDeal <= 0
      ? (brrrrMonthlyCashFlow > 0 ? 'INFINITE (100%+ capital recycled)' : '0% (negative cash flow)')
      : round2(((brrrrMonthlyCashFlow * 12) / cashLeftInDeal) * 100);

  const brrrr = {
    all_in_cost_pre_refi: brrrrAllInBeforeRefi,
    refi_ltv_pct: round0(refiLtv * 100),
    new_refi_loan: refiNewLoan,
    cash_left_in_deal: cashLeftInDeal,
    cash_pulled_out: cashLeftInDeal < 0 ? Math.abs(cashLeftInDeal) : 0,
    post_refi_monthly_cash_flow: brrrrMonthlyCashFlow,
    post_refi_dscr: brrrrDscr,
    cash_on_cash_return: brrrrCocPct,
    viable: cashLeftInDeal <= arv * 0.10 && brrrrMonthlyCashFlow >= 100,
  };

  // 5. CREATIVE FINANCE (Subject-To / Seller Finance)
  const existingLoanBalance = input.existing_loan_balance != null
    ? Number(input.existing_loan_balance)
    : round0(purchasePrice * 0.70);
  const existingRatePct = input.existing_interest_rate_pct != null
    ? Number(input.existing_interest_rate_pct)
    : 3.75;
  const sellerCarryAmount = Math.max(0, round0(purchasePrice - existingLoanBalance - round0(purchasePrice * 0.05)));
  const sellerCarryRatePct = input.seller_carry_rate_pct != null ? Number(input.seller_carry_rate_pct) : 4.0;
  const arrearsAndEntry = round0(
    (input.arrears_amount != null ? Number(input.arrears_amount) : 0) +
    round0(purchasePrice * 0.05) + // seller cash at close
    repairCost +
    assignmentFee +
    3500 // closing/sub-to docs
  );
  const subToPI =
    monthlyPrincipalAndInterest(existingLoanBalance, existingRatePct, 27) +
    monthlyPrincipalAndInterest(sellerCarryAmount, sellerCarryRatePct, 30);
  const creativeMonthlyCashFlow = round0(monthlyNoi - subToPI);
  const creativeCocPct = arrearsAndEntry > 0 ? round2(((creativeMonthlyCashFlow * 12) / arrearsAndEntry) * 100) : 0;

  const creative_finance = {
    assumed_loan_balance: existingLoanBalance,
    assumed_rate_pct: existingRatePct,
    seller_carry_second: sellerCarryAmount,
    total_entry_fee: arrearsAndEntry,
    monthly_debt_service: round0(subToPI),
    monthly_net_cash_flow: creativeMonthlyCashFlow,
    entry_cash_on_cash_pct: creativeCocPct,
    viable: creativeMonthlyCashFlow >= 250 && creativeCocPct >= 12,
  };

  // Recommended Best Exit Strategy
  const strategiesRanked = [];
  if (mao70 >= listPrice) {
    strategiesRanked.push(`Wholesale Assignment at Ask (70% MAO ${mao70.toLocaleString()} >= List $${listPrice.toLocaleString()})`);
  } else if (mao70 > 0) {
    strategiesRanked.push(`Wholesale Offer at $${mao70.toLocaleString()} (Anchor at $${anchorOffer.toLocaleString()})`);
  }
  if (fix_and_flip.viable) {
    strategiesRanked.push(`Fix & Flip ($${netFlipProfit.toLocaleString()} net profit, ${flipCashOnCashPct}% CoC ROI)`);
  }
  if (brrrr.viable) {
    strategiesRanked.push(`BRRRR ($${cashLeftInDeal.toLocaleString()} left in deal, $${brrrrMonthlyCashFlow}/mo post-refi)`);
  }
  if (rental.dscr_qualifies_1_25 && rental.monthly_net_cash_flow > 150) {
    strategiesRanked.push(`Buy & Hold DSCR Rental (${rental.dscr}x DSCR, ${rental.cap_rate_pct}% Cap Rate)`);
  }
  if (creative_finance.viable && mao70 < listPrice) {
    strategiesRanked.push(`Subject-To / Seller Finance ($${creativeMonthlyCashFlow}/mo cash flow, ${creativeCocPct}% CoC on entry)`);
  }

  return {
    property: {
      address,
      zpid,
      list_price: listPrice,
      purchase_price: purchasePrice,
      arv,
      sqft,
      year_built: yearBuilt,
    },
    rehab,
    wholesale,
    fix_and_flip,
    brrrr,
    rental,
    creative_finance,
    recommended_strategies: strategiesRanked.length > 0
      ? strategiesRanked
      : ['Negotiate deep discount to 70% MAO ($' + mao70.toLocaleString() + ') or pitch Subject-To / Seller Financing'],
  };
}

const inputSchema = z.object({
  action: z.enum([
    'full_matrix',
    'wholesale',
    'fix_and_flip',
    'brrrr',
    'rental_dscr',
    'creative_finance',
    'rehab_estimate',
  ]).default('full_matrix').describe('Which underwriting analysis to run. Prefer full_matrix to compare Wholesale, Fix & Flip, BRRRR, Rental DSCR, Creative Finance, and Rehab side-by-side.'),
  address: z.string().optional().describe('Property address for labeling the underwriting card.'),
  zpid: z.string().optional().describe('Optional Zillow property ID.'),
  list_price: z.number().positive().optional().describe('Current asking / list price.'),
  purchase_price: z.number().positive().optional().describe('Target acquisition price (defaults to list_price).'),
  arv: z.number().positive().describe('After Repair Value (ARV) or Zestimate.'),
  repair_estimate: z.number().min(0).optional().describe('Explicit repair budget in USD. Omit to auto-estimate from sqft + year_built + rehab_tier.'),
  rehab_tier: z.enum(['cosmetic', 'light_moderate', 'heavy_gut', 'structural']).default('light_moderate').describe('Scope of rehab when auto-estimating repairs.'),
  sqft: z.number().positive().optional().describe('Living area square footage (default 1500).'),
  year_built: z.number().int().optional().describe('Year property was built (adjusts age multiplier on rehab).'),
  assignment_fee: z.number().min(0).optional().describe('Target wholesale assignment fee (default $12,000).'),
  arv_rule_pct: z.number().min(0.5).max(0.9).optional().describe('Custom ARV multiplier, e.g. 0.70 for 70% rule.'),
  monthly_rent: z.number().positive().optional().describe('Projected monthly market rent for BRRRR / Rental / DSCR / Creative Finance.'),
  annual_taxes: z.number().min(0).optional(),
  annual_insurance: z.number().min(0).optional(),
  holding_months: z.number().min(1).max(24).optional().describe('Fix & flip rehab + marketing duration in months (default 5).'),
  existing_loan_balance: z.number().min(0).optional().describe('Estimated existing mortgage balance for Subject-To creative finance.'),
  existing_interest_rate_pct: z.number().min(0).max(20).optional().describe('Existing mortgage rate % for Subject-To analysis.'),
});

const investorUnderwriting = betaZodTool({
  name: 'investor_underwriting',
  description:
    'Run institutional real-estate investor underwriting across Wholesale (65%/70%/75% MAO ladder + anchor offer + assignment fee), Fix & Flip (all-in cost, holding, closing, net profit, ROI), BRRRR (75% ARV refinance, cash left in deal, post-refi cash flow & DSCR), Buy & Hold Rental (NOI, Cap Rate, DSCR, Cash-on-Cash), Subject-To / Seller Finance creative structure, and Itemized Rehab Cost Estimation. Also renders an interactive Underwriting Scorecard directly in the user\'s chat.',
  inputSchema,
  run: async (input) => {
    const report = computeInvestorUnderwriting(input);

    emitAgentArtifact({
      kind: 'underwriting_report',
      title: `Underwriting Matrix — ${report.property.address}`,
      subtitle: `ARV $${report.property.arv.toLocaleString()} · Rehab $${report.rehab.total_rehab.toLocaleString()} · 70% MAO $${report.wholesale.mao_70_standard.toLocaleString()}`,
      data: report,
    });

    if (input.action === 'rehab_estimate') {
      return [{ type: 'text', text: JSON.stringify({ property: report.property, rehab: report.rehab }, null, 2) }];
    }
    return [{ type: 'text', text: JSON.stringify(report, null, 2) }];
  },
});

module.exports = {
  investorUnderwriting,
  computeInvestorUnderwriting,
  computeRehabBreakdown,
};
