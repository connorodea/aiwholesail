/**
 * investor_memory — Continual Learning & Personalization Tool
 * (`curiosity · memory · persistence · personalization`).
 *
 * Allows the AI agent to persist and recall each investor's Buy-Box, preferred
 * ZIPs/markets, target assignment fees, rehab comfort, LLC entity name, and
 * investment thesis across sessions.
 */

const { z } = require('zod/v4');
const { betaZodTool } = require('@anthropic-ai/sdk/helpers/beta/zod');
const { requireAgentUser } = require('../context');
const {
  loadInvestorMemories,
  saveInvestorMemory,
  deleteInvestorMemory,
} = require('../investorMemory');

const inputSchema = z.object({
  action: z.enum(['remember', 'recall', 'forget']).default('recall'),
  category: z.enum(['buy_box', 'market', 'strategy', 'entity', 'preference', 'fact']).optional(),
  key: z.string().optional().describe('Short snake_case key, e.g. "target_markets", "min_assignment_fee", "buyer_entity_llc".'),
  value: z.string().optional().describe('Concise preference or fact to persist across sessions.'),
});

const investorMemoryTool = betaZodTool({
  name: 'investor_memory',
  description:
    'Persist or recall durable preferences about this real-estate investor across conversations (Continual Learning memory): target ZIPs/markets, preferred exit strategies (wholesale, flip, BRRRR, sub-to), target assignment fee, minimum spread, max rehab tier, or buying entity LLC name.',
  inputSchema,
  run: async (input) => {
    const user = requireAgentUser();

    if (input.action === 'recall') {
      const memories = await loadInvestorMemories(user.id, 30);
      return [{ type: 'text', text: JSON.stringify({ count: memories.length, memories }, null, 2) }];
    }

    if (input.action === 'remember') {
      if (!input.key || !input.value) {
        return [{ type: 'text', text: 'Error: key and value are required for action=remember.' }];
      }
      const saved = await saveInvestorMemory(user.id, {
        category: input.category || 'buy_box',
        key: input.key,
        value: input.value,
        source: 'agent_explicit',
      });
      return [{ type: 'text', text: JSON.stringify({ remembered: Boolean(saved), memory: saved }, null, 2) }];
    }

    if (input.action === 'forget') {
      if (!input.key) {
        return [{ type: 'text', text: 'Error: key is required for action=forget.' }];
      }
      const removed = await deleteInvestorMemory(user.id, input.key);
      return [{ type: 'text', text: JSON.stringify({ deleted: removed, key: input.key }, null, 2) }];
    }

    return [{ type: 'text', text: 'Unsupported investor_memory action.' }];
  },
});

module.exports = { investorMemoryTool };
