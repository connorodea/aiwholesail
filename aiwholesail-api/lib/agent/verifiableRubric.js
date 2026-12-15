/**
 * Verifiable & Rubric Rewards Scorer (Reinforcement Learning & Answer Gate Pillar).
 *
 * Implements the "verifiable & rubric rewards · environments from real usage"
 * pillar from the Automated Research Scientist architecture + Perplexity
 * Cookbook's `decisions-api-answer-gate`.
 *
 * Scores every completed assistant turn deterministically on [0..100] across
 * 4 verifiable dimensions:
 *   1. tool_grounding       — Did factual/CRM/property queries invoke real tools?
 *   2. math_verifiability   — Were deal numbers computed by deterministic engines?
 *   3. citation_fidelity    — Are property/market claims backed by citations or artifacts?
 *   4. action_completeness  — Did the turn deliver structured next steps / artifacts?
 */

const NUMERICAL_DEAL_REGEX = /\b(mao|arv|cap\s*rate|dscr|cash-on-cash|spread|rehab)\b/i;
const MATH_TOOLS = new Set([
  'investor_underwriting',
  'wholesale_deal_math',
  'run_underwriting_analyst',
  'run_deal_hunter',
]);

function scoreAgentTurnRubric({
  userPrompt = '',
  assistantText = '',
  citations = [],
  toolEvents = [],
  artifacts = [],
}) {
  const toolsSet = new Set(toolEvents || []);
  const hasTools = toolsSet.size > 0;
  const hasArtifacts = Array.isArray(artifacts) && artifacts.length > 0;
  const hasCitations = Array.isArray(citations) && citations.length > 0;
  const mentionsDealMath = NUMERICAL_DEAL_REGEX.test(userPrompt) || NUMERICAL_DEAL_REGEX.test(assistantText);
  const usedMathHarness = [...toolsSet].some((t) => MATH_TOOLS.has(t));

  // 1. Tool Grounding (0-1)
  const tool_grounding = hasTools ? 1.0 : assistantText.length > 80 ? 0.72 : 0.60;

  // 2. Deterministic Math Verifiability (0-1)
  const math_verifiability = !mentionsDealMath
    ? 0.95
    : usedMathHarness
    ? 1.0
    : 0.58; // Penalize un-harnessed mental math on financial figures

  // 3. Citation & Artifact Fidelity (0-1)
  const usedZillowOrWeb = [...toolsSet].some((t) =>
    t.includes('zillow') || t.includes('deal_hunter') || t.includes('comp_analyst') || t.includes('market_watcher') || t.includes('research')
  );
  const citation_fidelity = !usedZillowOrWeb
    ? (hasArtifacts || hasTools ? 0.96 : 0.85)
    : (hasCitations || hasArtifacts ? 0.98 : 0.65);

  // 4. Investor Actionability (0-1)
  const hasStructuredFormatting = /[-*•]|\||\*\*|#/.test(assistantText);
  const action_completeness =
    hasArtifacts && assistantText.length >= 60 ? 1.0 :
    hasStructuredFormatting && assistantText.length >= 60 ? 0.92 :
    assistantText.length > 20 ? 0.78 : 0.40;

  const weighted =
    tool_grounding * 0.30 +
    math_verifiability * 0.30 +
    citation_fidelity * 0.20 +
    action_completeness * 0.20;

  const overall_score = Math.round(weighted * 100);
  const grade =
    overall_score >= 92 ? 'verified_high' :
    overall_score >= 80 ? 'verified' :
    'review_suggested';

  return {
    overall_score,
    grade,
    breakdown: {
      tool_grounding: Number(tool_grounding.toFixed(2)),
      math_verifiability: Number(math_verifiability.toFixed(2)),
      citation_fidelity: Number(citation_fidelity.toFixed(2)),
      action_completeness: Number(action_completeness.toFixed(2)),
    },
    tools_count: toolsSet.size,
    citations_count: citations.length,
    artifacts_count: artifacts.length,
  };
}

module.exports = { scoreAgentTurnRubric };
