/**
 * Per-request Agent Execution Context (AsyncLocalStorage).
 *
 * Allows singleton betaZodTool definitions and nested subagents (`runSubagent`)
 * to access the authenticated user (`id`, `email`, `fullName`), subscription
 * tier, and the live SSE event emitter (`emitArtifact`, `emitEvent`) without
 * global mutable state or cross-request leakage.
 */

const { AsyncLocalStorage } = require('node:async_hooks');

const agentContextStorage = new AsyncLocalStorage();

/**
 * Run `fn` inside a request-scoped agent context.
 *
 * @param {object} ctx
 * @param {{ id: string, email?: string, fullName?: string }} [ctx.user]
 * @param {string} [ctx.tier]
 * @param {(ev: object) => void} [ctx.onEvent]
 * @param {() => Promise<any>} fn
 */
function runWithAgentContext(ctx, fn) {
  return agentContextStorage.run(ctx || {}, fn);
}

/**
 * Read the current agent context (returns `{}` when called outside a request,
 * e.g. unit tests or standalone scripts).
 */
function getAgentContext() {
  return agentContextStorage.getStore() || {};
}

/**
 * Require an authenticated user ID inside user-scoped CRM/database tools.
 */
function requireAgentUser() {
  const ctx = getAgentContext();
  if (!ctx.user || !ctx.user.id) {
    throw new Error('Authenticated user context required for this tool');
  }
  return ctx.user;
}

/**
 * Emit a rich structured UI artifact down the active SSE stream (if present).
 *
 * @param {object} artifact - `{ kind, title, subtitle?, data, persistedData? }`
 */
function emitAgentArtifact(artifact) {
  const ctx = getAgentContext();
  if (typeof ctx.onEvent === 'function' && artifact && artifact.kind) {
    ctx.onEvent({
      type: 'artifact',
      artifact: {
        id: artifact.id || `art_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
        kind: artifact.kind,
        title: artifact.title || artifact.kind,
        subtitle: artifact.subtitle || null,
        data: artifact.data || {},
        // Optional stripped payload for DB persistence (e.g. omitting large base64 PDFs)
        persistedData: artifact.persistedData || undefined,
      },
    });
  }
}

/**
 * Emit a generic agent progress/tool event down the active SSE stream.
 */
function emitAgentEvent(ev) {
  const ctx = getAgentContext();
  if (typeof ctx.onEvent === 'function' && ev && ev.type) {
    ctx.onEvent(ev);
  }
}

module.exports = {
  runWithAgentContext,
  getAgentContext,
  requireAgentUser,
  emitAgentArtifact,
  emitAgentEvent,
};
