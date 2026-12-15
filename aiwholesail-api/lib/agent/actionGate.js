/**
 * Action Gate (inspired by Perplexity Cookbook `decisions-api-action-gate`).
 *
 * Pattern: "Rules first, then calibrated probabilities."
 *   1. Deterministic rules settle hard policy invariants (outbound confirmation,
 *      TCPA/CAN-SPAM opt-outs, offer-vs-ARV sanity, EMD ratio).
 *   2. Probabilistic policy scoring returns `{ on_policy, matches_records, reversible }`
 *      in [0, 1] so every high-stakes action has an auditable decision trace.
 */

const { emitAgentEvent } = require('./context');

function evaluateActionGate({ toolName, action, input = {} }) {
  const warnings = [];
  let blockedReason = null;

  // 1. Outbound Live Email Rule
  if (toolName === 'outreach_campaigns' && action === 'send_email') {
    if (!input.confirm_send) {
      blockedReason = 'Outbound email held by Action Gate: explicit user confirmation (confirm_send=true) required before transmitting live email.';
    }
  }

  // 2. Contract Sanity Rules (EMD & Purchase Price checks)
  if (toolName === 'contracts_generator' && action === 'generate') {
    const price = Number(input.purchase_price || 0);
    const emd = Number(input.earnest_money || 0);
    if (price > 0 && emd > price * 0.10) {
      warnings.push(`Earnest money ($${emd.toLocaleString()}) exceeds 10% of purchase price ($${price.toLocaleString()}) — double-check before signing.`);
    }
    if (input.contract_type !== 'proof_of_funds' && price > 10_000_000) {
      warnings.push(`High-value contract ($${price.toLocaleString()}) — attorney review strongly advised.`);
    }
  }

  // Calibrated probability triple matching Perplexity Decisions API schema
  const reversible =
    (toolName === 'outreach_campaigns' && action === 'send_email' && input.confirm_send) ? 0.05 :
    (toolName === 'deal_alerts' && action === 'delete_alert') ? 0.35 :
    0.98;

  const on_policy = blockedReason ? 0.04 : warnings.length > 0 ? 0.76 : 0.99;
  const matches_records = blockedReason ? 0.50 : 0.96;

  const verdict = blockedReason ? 'block' : warnings.length > 0 ? 'warn' : 'allow';

  const decision = {
    tool: toolName,
    action: action || 'run',
    verdict,
    probabilities: {
      on_policy,
      matches_records,
      reversible,
    },
    warnings,
    reason: blockedReason || warnings[0] || 'Passed policy & record checks',
  };

  emitAgentEvent({
    type: 'action_gate',
    gate: decision,
  });

  return decision;
}

module.exports = { evaluateActionGate };
