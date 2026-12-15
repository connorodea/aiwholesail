// Deterministic underwriting (PRD §11). Independent of model output: every
// input is an explicit USD value the investor entered or accepted.
export const FORMULA_VERSION = 'underwriting-v2';
export const SCENARIO_ARV_SHIFT = 0.1;
export const SCENARIO_REHAB_SHOCK = 0.2;

const MAX = 1e9;
const round2 = n => Math.round(n * 100) / 100;

/**
 * @param {object} input USD amounts. `wholesaleCosts` may be null, meaning
 * "unknown"; it is then treated as $0 and reported as an assumption.
 * @returns {{ ok: true, version: string, assumptions: string[], flip: object, wholesale: object } | { ok: false, errors: string[] }}
 */
export function underwrite({ arv, acquisition, rehab, holding, selling, targetProfit = 0, assignment = 0, wholesaleCosts = null }) {
  const errors = [];
  const required = { arv, acquisition, rehab, holding, selling, targetProfit, assignment };
  for (const [key, value] of Object.entries(required)) {
    if (typeof value !== 'number' || !Number.isFinite(value)) errors.push(`${key} is missing or not a number.`);
    else if (value < 0 || value > MAX) errors.push(`${key} must be between $0 and $1,000,000,000.`);
  }
  if (wholesaleCosts !== null && (typeof wholesaleCosts !== 'number' || !Number.isFinite(wholesaleCosts) || wholesaleCosts < 0 || wholesaleCosts > MAX)) {
    errors.push('wholesaleCosts must be empty (unknown) or between $0 and $1,000,000,000.');
  }
  if (!errors.length && arv === 0) errors.push('arv must be greater than $0.');
  if (errors.length) return { ok: false, errors };

  const assumptions = [];
  const wsCosts = wholesaleCosts === null ? 0 : wholesaleCosts;
  if (wholesaleCosts === null) assumptions.push('Wholesaler transaction costs are unknown and treated as $0.');

  const projectCost = acquisition + rehab + holding + selling;
  const profitAt = (value, rehabCost = rehab) => value - (acquisition + rehabCost + holding + selling);
  const net = profitAt(arv);
  const roi = projectCost > 0 ? (net / projectCost) * 100 : null;
  const shockedRehab = rehab * (1 + SCENARIO_REHAB_SHOCK);
  const flip = {
    projectCost: round2(projectCost),
    net: round2(net),
    roi,
    scenarios: {
      downside: round2(profitAt(arv * (1 - SCENARIO_ARV_SHIFT))),
      base: round2(net),
      upside: round2(profitAt(arv * (1 + SCENARIO_ARV_SHIFT))),
      rehabShock: round2(profitAt(arv, shockedRehab)),
      worstCase: round2(profitAt(arv * (1 - SCENARIO_ARV_SHIFT), shockedRehab)),
    },
  };

  const buyerMax = arv - rehab - holding - selling - targetProfit;
  const maxContract = buyerMax - assignment - wsCosts;
  const wholesale = {
    buyerMax: round2(buyerMax),
    maxContract: round2(maxContract),
    // Spread if an end buyer pays their maximum and you contract at `acquisition`.
    potentialAssignment: round2(buyerMax - acquisition - wsCosts),
    wholesaleCosts: round2(wsCosts),
    feasible: maxContract > 0,
    contractWithinMax: acquisition <= maxContract,
  };
  return { ok: true, version: FORMULA_VERSION, assumptions, flip, wholesale };
}

// Back-compat shape used by the original PR #517 worksheet tests.
export function calculateInvestment(input) {
  const r = underwrite({ ...input, wholesaleCosts: input.wholesaleCosts ?? 0 });
  if (!r.ok) return null;
  return {
    projectCost: r.flip.projectCost, net: r.flip.net, roi: r.flip.roi,
    downside: r.flip.scenarios.downside, upside: r.flip.scenarios.upside,
    buyerMax: r.wholesale.buyerMax, maxContract: r.wholesale.maxContract, potentialAssignment: r.wholesale.potentialAssignment,
  };
}
