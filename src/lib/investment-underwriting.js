// Deterministic worksheet, independent of model outputs. USD inputs.
export function calculateInvestment({ arv, acquisition, rehab, holding, selling, targetProfit, assignment }) {
  const values = [arv, acquisition, rehab, holding, selling, targetProfit, assignment];
  if (values.some(n => !Number.isFinite(n) || n < 0 || n > 1e9) || arv === 0) return null;
  const projectCost = acquisition + rehab + holding + selling;
  const net = arv - projectCost;
  const buyerMax = arv - rehab - holding - selling - targetProfit;
  return {
    projectCost, net, roi: projectCost > 0 ? net / projectCost * 100 : null,
    downside: arv * 0.9 - projectCost,
    upside: arv * 1.1 - projectCost,
    buyerMax, maxContract: buyerMax - assignment,
    potentialAssignment: buyerMax - acquisition,
  };
}
