/**
 * Continual Learning Pillar (`curiosity · memory · persistence · personalization`).
 *
 * Persists each investor's buy-box, preferred markets/ZIPs, target assignment
 * fees, entity name, and strategy preferences across sessions, injects a
 * compact personalization packet into the Router system prompt, and generates
 * Curiosity-driven follow-up explorations after every turn.
 */

const { query } = require('../../config/database');

async function loadInvestorMemories(userId, limit = 20) {
  if (!userId) return [];
  try {
    const res = await query(
      `SELECT category, memory_key, memory_value, confidence, updated_at
         FROM agent_investor_memories
        WHERE user_id = $1
        ORDER BY updated_at DESC
        LIMIT $2`,
      [userId, limit]
    );
    return res.rows;
  } catch {
    return [];
  }
}

async function saveInvestorMemory(userId, { category = 'buy_box', key, value, source = 'conversation' }) {
  if (!userId || !key || value == null) return null;
  const cleanKey = String(key).trim().toLowerCase().replace(/[^a-z0-9_:-]+/g, '_').slice(0, 100);
  const cleanVal = String(value).trim().slice(0, 1000);
  if (!cleanKey || !cleanVal) return null;

  try {
    const res = await query(
      `INSERT INTO agent_investor_memories (user_id, category, memory_key, memory_value, source, updated_at)
       VALUES ($1, $2, $3, $4, $5, NOW())
       ON CONFLICT (user_id, memory_key)
       DO UPDATE SET category = EXCLUDED.category,
                     memory_value = EXCLUDED.memory_value,
                     source = EXCLUDED.source,
                     updated_at = NOW()
       RETURNING category, memory_key, memory_value, updated_at`,
      [userId, category, cleanKey, cleanVal, source]
    );
    return res.rows[0];
  } catch {
    return null;
  }
}

async function deleteInvestorMemory(userId, key) {
  if (!userId || !key) return false;
  try {
    const res = await query(
      'DELETE FROM agent_investor_memories WHERE user_id = $1 AND memory_key = $2',
      [userId, key]
    );
    return res.rowCount > 0;
  } catch {
    return false;
  }
}

/**
 * Lightweight heuristic extractor that captures explicit durable investor facts
 * from user messages without burning extra LLM latency (e.g. ZIP codes searched
 * repeatedly, assignment fee preferences, entity LLC names).
 */
async function autoCaptureImplicitMemories(userId, userText = '') {
  if (!userId || !userText) return;
  const text = String(userText);

  const zipMatch = text.match(/\b(\d{5})\b/);
  if (zipMatch) {
    await saveInvestorMemory(userId, {
      category: 'market',
      key: 'recent_target_zip',
      value: zipMatch[1],
      source: 'implicit_curiosity',
    });
  }

  const llcMatch = text.match(/\b([A-Z][A-Za-z0-9&\s]{2,40}\s+(?:LLC|Holdings|Capital|Investments|Properties|Ventures))\b/);
  if (llcMatch && /\b(my|our|buyer|entity|for)\b/i.test(text)) {
    await saveInvestorMemory(userId, {
      category: 'entity',
      key: 'investor_entity_name',
      value: llcMatch[1].trim(),
      source: 'implicit_curiosity',
    });
  }
}

function formatMemoriesForSystemPrompt(memories = []) {
  if (!Array.isArray(memories) || memories.length === 0) return '';
  const lines = memories.map((m) => `- [${m.category}] ${m.memory_key}: ${m.memory_value}`);
  return `\n\n# Continual Learning — Personal Investor Memory\nUse these persisted preferences for this investor unless they specify otherwise:\n${lines.join('\n')}`;
}

/**
 * Curiosity Engine: generates 3 context-aware exploratory follow-ups based on
 * what tools/artifacts ran in the current turn.
 */
function generateCuriosityPrompts({ userPrompt = '', toolEvents = [], artifacts = [] }) {
  const tools = new Set(toolEvents || []);
  const kinds = new Set((artifacts || []).map((a) => a.kind));

  if (kinds.has('deal_cards') || tools.has('run_deal_hunter') || tools.has('zillow_search')) {
    return [
      'Underwrite the #1 spread property across all 5 exit strategies (Wholesale, Flip, BRRRR, DSCR, Sub-To)',
      'Skip-trace the owner of the top deal and build a cold-call + 3-step SMS kit',
      'Research municipal short-term rental & zoning rules for this ZIP code',
    ];
  }
  if (kinds.has('underwriting_report') || tools.has('investor_underwriting')) {
    return [
      'Generate a branded Letter of Intent (LOI) PDF at the 70% MAO price',
      'Match this deal against my Cash Buyers database and write a buyer SMS blast',
      'What if list price won\'t budge — structure a Subject-To / Seller Carry offer script',
    ];
  }
  if (kinds.has('skip_trace_result') || tools.has('skip_trace_owner')) {
    return [
      'Save this owner & property to my Pipeline and enroll in the 5-step Initial Outreach sequence',
      'If owned by an LLC, pierce the corporate veil to find the managing member',
      'Generate an AS-IS Real Estate Purchase Agreement PDF ready to send',
    ];
  }
  if (kinds.has('contract_pdf')) {
    return [
      'Generate a $300,000 Proof of Funds PDF letter to attach with this offer',
      'Draft the Listing Agent cover email to submit this offer cleanly',
      'Move this deal to Negotiating in my Pipeline CRM',
    ];
  }
  return [
    'Hunt top 5 undervalued wholesale spreads in my target ZIP code',
    'Scan distressed & absentee-owner off-market opportunities',
    'Review my Deal Pipeline and prioritize today\'s highest-ROI follow-ups',
  ];
}

module.exports = {
  loadInvestorMemories,
  saveInvestorMemory,
  deleteInvestorMemory,
  autoCaptureImplicitMemories,
  formatMemoriesForSystemPrompt,
  generateCuriosityPrompts,
};
