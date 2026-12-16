'use strict';

// Tenant-scoped persistence for the investment workspace. Every statement
// filters by the authenticated user_id; a foreign id behaves like a missing row.
const { ResearchError, normalizeAddressKey } = require('./research');

const STALE_RUN_SECONDS = 120;
const CACHE_SECONDS = 300;
const marketKey = location => location.toLowerCase().replace(/\s+/g, ' ').trim();
const cents = dollars => (typeof dollars === 'number' && Number.isFinite(dollars) && dollars > 0 ? Math.round(dollars * 100) : null);
const dollars = value => (value == null ? null : Number(value) / 100);

function workspaceRow(row) {
  return { id: row.id, location: row.location, criteria: row.criteria, property: row.property, created_at: row.created_at, updated_at: row.updated_at, run_count: row.run_count == null ? undefined : Number(row.run_count), lead_count: row.lead_count == null ? undefined : Number(row.lead_count) };
}

function createStore(db) {
  const { query, getClient } = db;

  async function listWorkspaces(userId, { limit = 50 } = {}) {
    const { rows } = await query(
      `SELECT w.*, (SELECT COUNT(*) FROM investment_research_runs r WHERE r.workspace_id = w.id AND r.user_id = w.user_id AND r.status IN ('completed', 'insufficient_evidence')) AS run_count,
              (SELECT COUNT(*) FROM investment_saved_leads l WHERE l.workspace_id = w.id AND l.user_id = w.user_id) AS lead_count
         FROM investment_workspaces w WHERE w.user_id = $1 ORDER BY w.updated_at DESC LIMIT $2`, [userId, limit]);
    return rows.map(workspaceRow);
  }

  // Opening a market reuses the account's existing workspace for that market.
  async function openWorkspace(userId, { location, criteria = '', property = '' }) {
    const key = marketKey(location);
    const existing = await query('SELECT * FROM investment_workspaces WHERE user_id = $1 AND market_key = $2 ORDER BY updated_at DESC LIMIT 1', [userId, key]);
    if (existing.rows.length) {
      const { rows } = await query('UPDATE investment_workspaces SET updated_at = NOW() WHERE id = $1 AND user_id = $2 RETURNING *', [existing.rows[0].id, userId]);
      return { workspace: workspaceRow(rows[0]), created: false };
    }
    const { rows } = await query(
      'INSERT INTO investment_workspaces (user_id, market_key, location, criteria, property) VALUES ($1, $2, $3, $4, $5) RETURNING *',
      [userId, key, location, criteria, property]);
    return { workspace: workspaceRow(rows[0]), created: true };
  }

  async function getWorkspace(userId, id) {
    const { rows } = await query('SELECT * FROM investment_workspaces WHERE id = $1 AND user_id = $2', [id, userId]);
    return rows.length ? workspaceRow(rows[0]) : null;
  }

  async function updateWorkspace(userId, id, patch) {
    const fields = [];
    const values = [id, userId];
    for (const key of ['criteria', 'property']) {
      if (typeof patch[key] === 'string') { values.push(patch[key]); fields.push(`${key} = $${values.length}`); }
    }
    if (!fields.length) return getWorkspace(userId, id);
    const { rows } = await query(`UPDATE investment_workspaces SET ${fields.join(', ')}, updated_at = NOW() WHERE id = $1 AND user_id = $2 RETURNING *`, values);
    return rows.length ? workspaceRow(rows[0]) : null;
  }

  async function deleteWorkspace(userId, id) {
    const { rowCount } = await query('DELETE FROM investment_workspaces WHERE id = $1 AND user_id = $2', [id, userId]);
    return rowCount > 0;
  }

  function runView(row) {
    const result = row.result || {};
    return {
      run_id: row.id, workspace_id: row.workspace_id, agent: row.agent, location: row.location,
      question: row.question, origin: row.origin, state: row.status, error_code: row.error_code,
      answer: row.answer || '', researched_at: (row.finished_at || row.started_at).toISOString?.() || row.finished_at || row.started_at,
      opportunities: result.opportunities || [], recommendations: result.recommendations || [], sources: result.sources || [],
      unknowns: result.unknowns || [], assumptions: result.assumptions || [], warnings: result.warnings || [],
      provider: row.provider, model: row.model,
    };
  }

  async function listRuns(userId, workspaceId, { limit = 50, before = null } = {}) {
    const values = [workspaceId, userId, limit];
    let cursor = '';
    if (before) { values.push(before); cursor = `AND started_at < $${values.length}`; }
    const { rows } = await query(
      `SELECT * FROM (SELECT * FROM investment_research_runs WHERE workspace_id = $1 AND user_id = $2 AND status IN ('completed', 'insufficient_evidence') ${cursor}
         ORDER BY started_at DESC LIMIT $3) recent ORDER BY started_at ASC`, values);
    return rows.map(runView);
  }

  async function getRun(userId, runId) {
    const { rows } = await query('SELECT * FROM investment_research_runs WHERE id = $1 AND user_id = $2', [runId, userId]);
    return rows.length ? runView(rows[0]) : null;
  }

  // Server-owned follow-up context from this workspace's latest finished runs.
  async function recentContext(userId, workspaceId) {
    const { rows } = await query(
      `SELECT agent, question, answer FROM investment_research_runs WHERE workspace_id = $1 AND user_id = $2 AND status = 'completed'
        ORDER BY started_at DESC LIMIT 3`, [workspaceId, userId]);
    return rows.reverse().map(r => `${r.agent}: ${r.question}\n${(r.answer || '').slice(0, 700)}`).join('\n').slice(-2400);
  }

  // Returns { run } for a fresh admission, or { replay } for an identical
  // completed request (same idempotency key, or same request within the cache
  // window). Concurrent requests from one account fail with 429 across instances.
  async function beginRun(userId, { workspaceId, agent, location, question, origin, requestHash, idempotencyKey }) {
    const byKey = await query('SELECT * FROM investment_research_runs WHERE user_id = $1 AND idempotency_key = $2', [userId, idempotencyKey]);
    if (byKey.rows.length) {
      const row = byKey.rows[0];
      if (row.status === 'running') throw new ResearchError(409, 'This research request is already running.', 'duplicate_in_progress');
      if (row.status === 'completed' || row.status === 'insufficient_evidence') return { replay: runView(row) };
      throw new ResearchError(409, 'This request already finished without a result. Start a new request.', 'duplicate_failed');
    }
    const cached = await query(
      `SELECT * FROM investment_research_runs WHERE user_id = $1 AND workspace_id = $2 AND request_hash = $3
         AND status IN ('completed', 'insufficient_evidence') AND finished_at > NOW() - make_interval(secs => $4)
       ORDER BY finished_at DESC LIMIT 1`, [userId, workspaceId, requestHash, CACHE_SECONDS]);
    if (cached.rows.length) return { replay: runView(cached.rows[0]) };
    // A crashed worker must not block the account forever.
    await query(`UPDATE investment_research_runs SET status = 'failed', error_code = 'stale', finished_at = NOW()
                  WHERE user_id = $1 AND status = 'running' AND started_at < NOW() - make_interval(secs => $2)`, [userId, STALE_RUN_SECONDS]);
    try {
      const { rows } = await query(
        `INSERT INTO investment_research_runs (workspace_id, user_id, agent, location, question, origin, request_hash, idempotency_key)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING *`,
        [workspaceId, userId, agent, location, question, origin, requestHash, idempotencyKey]);
      return { run: rows[0] };
    } catch (error) {
      if (error?.code === '23505') {
        if (String(error.constraint || '').includes('one_running')) throw new ResearchError(429, 'A research request is already in progress.', 'account_busy');
        return beginRun(userId, { workspaceId, agent, location, question, origin, requestHash, idempotencyKey });
      }
      throw error;
    }
  }

  async function finishRunError(userId, runId, status, errorCode) {
    await query(`UPDATE investment_research_runs SET status = $3, error_code = $4, finished_at = NOW()
                  WHERE id = $1 AND user_id = $2 AND status = 'running'`, [runId, userId, status, errorCode]);
  }

  async function completeRun(userId, runId, result, { provider }) {
    const client = await getClient();
    try {
      await client.query('BEGIN');
      const candidateIds = [];
      for (const o of result.opportunities) {
        const { rows } = await client.query(
          `INSERT INTO investment_candidates (run_id, user_id, address, price_cents, price_kind, listing_status, verification, observation_date, reasoning, source_url)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) RETURNING id`,
          [runId, userId, o.address, cents(o.price), o.price_kind, o.listing_status, o.verification, o.observation_date, o.reasoning, o.source_url]);
        candidateIds.push(rows[0].id);
      }
      for (const s of result.sources) {
        await client.query(
          `INSERT INTO investment_sources (run_id, user_id, source_key, url, title, source_date, source_kind, retrieved_at)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8) ON CONFLICT (run_id, url) DO NOTHING`,
          [runId, userId, s.source_id, s.url, s.title, s.date, s.source_kind, s.retrieved_at]);
      }
      const stored = {
        opportunities: result.opportunities.map((o, i) => ({ ...o, candidate_id: candidateIds[i] })),
        recommendations: result.recommendations, sources: result.sources,
        unknowns: result.unknowns, assumptions: result.assumptions, warnings: result.warnings,
      };
      const { rows } = await client.query(
        `UPDATE investment_research_runs SET status = $3, provider = $4, model = $5, answer = $6, result = $7,
                cost_usd = $8, input_tokens = $9, output_tokens = $10, finished_at = $11
          WHERE id = $1 AND user_id = $2 AND status = 'running' RETURNING *`,
        [runId, userId, result.state, provider, result.model, result.answer, JSON.stringify(stored),
          result.usage.cost_usd, result.usage.input_tokens, result.usage.output_tokens, result.researched_at]);
      if (!rows.length) throw new ResearchError(409, 'Research was cancelled.', 'cancelled');
      await client.query('UPDATE investment_workspaces SET updated_at = NOW() WHERE id = $1 AND user_id = $2', [rows[0].workspace_id, userId]);
      await client.query('COMMIT');
      return runView(rows[0]);
    } catch (error) {
      await client.query('ROLLBACK').catch(() => {});
      throw error;
    } finally { client.release(); }
  }

  async function hasActivated(userId) {
    const { rows } = await query(`SELECT 1 FROM investment_research_runs WHERE user_id = $1 AND status = 'completed' LIMIT 2`, [userId]);
    return rows.length;
  }

  function leadView(row) {
    return { id: row.id, workspace_id: row.workspace_id, candidate_id: row.candidate_id, address: row.address, price: dollars(row.price_cents), source_url: row.source_url, observation_date: row.observation_date, notes: row.notes, created_at: row.created_at };
  }

  async function listLeads(userId, workspaceId) {
    const { rows } = await query('SELECT * FROM investment_saved_leads WHERE workspace_id = $1 AND user_id = $2 ORDER BY created_at DESC', [workspaceId, userId]);
    return rows.map(leadView);
  }

  // A saved lead keeps provenance from a candidate this user owns. Address and
  // price come from the stored candidate, not from the client.
  async function saveLead(userId, workspaceId, { candidateId = null, address = '', notes = '' }) {
    let lead = { address, price_cents: null, source_url: null, observation_date: null };
    if (candidateId) {
      const { rows } = await query(
        `SELECT c.* FROM investment_candidates c JOIN investment_research_runs r ON r.id = c.run_id AND r.user_id = c.user_id
          WHERE c.id = $1 AND c.user_id = $2 AND r.workspace_id = $3`, [candidateId, userId, workspaceId]);
      if (!rows.length) return null;
      lead = rows[0];
    }
    if (!lead.address) throw new ResearchError(400, 'Choose a lead to save.', 'invalid_input');
    const { rows } = await query(
      `INSERT INTO investment_saved_leads (workspace_id, user_id, candidate_id, address, address_key, price_cents, source_url, observation_date, notes)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
       ON CONFLICT (workspace_id, address_key) DO UPDATE SET notes = CASE WHEN EXCLUDED.notes = '' THEN investment_saved_leads.notes ELSE EXCLUDED.notes END
       RETURNING *`,
      [workspaceId, userId, candidateId, lead.address, normalizeAddressKey(lead.address), lead.price_cents, lead.source_url, lead.observation_date, notes]);
    return leadView(rows[0]);
  }

  async function deleteLead(userId, workspaceId, leadId) {
    const { rowCount } = await query('DELETE FROM investment_saved_leads WHERE id = $1 AND workspace_id = $2 AND user_id = $3', [leadId, workspaceId, userId]);
    return rowCount > 0;
  }

  async function getUnderwriting(userId, workspaceId, subjectKey) {
    const { rows } = await query('SELECT * FROM investment_underwriting WHERE workspace_id = $1 AND user_id = $2 AND subject_key = $3', [workspaceId, userId, subjectKey]);
    return rows[0] ? { inputs: rows[0].inputs, formula_version: rows[0].formula_version, outputs: rows[0].outputs, updated_at: rows[0].updated_at } : null;
  }

  async function saveUnderwriting(userId, workspaceId, { subjectKey, inputs, formulaVersion, outputs }) {
    const { rows } = await query(
      `INSERT INTO investment_underwriting (workspace_id, user_id, subject_key, inputs, formula_version, outputs)
       VALUES ($1, $2, $3, $4, $5, $6)
       ON CONFLICT (workspace_id, subject_key) DO UPDATE SET inputs = EXCLUDED.inputs, formula_version = EXCLUDED.formula_version, outputs = EXCLUDED.outputs, updated_at = NOW()
       WHERE investment_underwriting.user_id = EXCLUDED.user_id
       RETURNING *`,
      [workspaceId, userId, subjectKey, JSON.stringify(inputs), formulaVersion, outputs == null ? null : JSON.stringify(outputs)]);
    return rows[0] ? { inputs: rows[0].inputs, formula_version: rows[0].formula_version, outputs: rows[0].outputs, updated_at: rows[0].updated_at } : null;
  }

  return {
    listWorkspaces, openWorkspace, getWorkspace, updateWorkspace, deleteWorkspace,
    listRuns, getRun, recentContext, beginRun, finishRunError, completeRun, hasActivated,
    listLeads, saveLead, deleteLead, getUnderwriting, saveUnderwriting,
  };
}

module.exports = { createStore, marketKey, CACHE_SECONDS, STALE_RUN_SECONDS };
