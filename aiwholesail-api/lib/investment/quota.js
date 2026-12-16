'use strict';

const { ResearchError } = require('./research');
// Trial raised from 3 to 10 on 2026-12-15 (owner decision): 3 ran out mid-journey; ~$0.006/run.
const LIMITS = Object.freeze({ trial: 10, Pro: 10, Elite: 20 });
const positiveLimit = (value, defaultValue) => {
  const n = Number(value);
  return Number.isSafeInteger(n) && n > 0 && n <= 100000 ? n : defaultValue;
};

// Database-side concurrency control: all workers share the same counter rows.
// Failed upstream requests still consume an attempt, as they may be billable.
async function reserveAttempt(getClient, userId, tier, globalLimit = 300) {
  if (!userId || !Object.hasOwn(LIMITS, tier)) throw new ResearchError(403, 'An active trial or subscription is required for research.', 'entitlement_required');
  const client = await getClient();
  try {
    await client.query('BEGIN');
    const sub = await client.query('SELECT is_trial FROM subscribers WHERE user_id = $1 AND subscribed = true AND (subscription_end IS NULL OR subscription_end > NOW()) AND (NOT is_trial OR trial_end > NOW()) LIMIT 1', [userId]);
    if (!sub.rows.length) throw new ResearchError(403, 'An active trial or subscription is required for research.', 'entitlement_required');
    const dayLimit = sub.rows[0].is_trial ? LIMITS.trial : LIMITS[tier];
    const increment = async (scope, window, limit) => client.query(`INSERT INTO investment_research_quota (scope, window_start, attempts)
      VALUES ($1, CASE WHEN $2 = 'month' THEN date_trunc('month', NOW() AT TIME ZONE 'UTC')::date ELSE (NOW() AT TIME ZONE 'UTC')::date END, 1)
      ON CONFLICT (scope, window_start) DO UPDATE SET attempts = investment_research_quota.attempts + 1
      WHERE investment_research_quota.attempts < $3 RETURNING attempts`, [scope, window, limit]);
    // Always lock global before user; a failed user gate rolls back both increments.
    const global = await increment('global', 'month', globalLimit);
    if (!global.rowCount) throw new ResearchError(429, 'Research is at capacity for this month. Please try again later or contact support.', 'platform_quota');
    const user = await increment(`user:${userId}`, 'day', dayLimit);
    if (!user.rowCount) throw new ResearchError(429, 'You have used all research credits for today. They reset at midnight UTC.', 'daily_quota');
    await client.query('COMMIT');
    return { remaining_today: dayLimit - Number(user.rows[0].attempts) };
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    throw error;
  } finally { client.release(); }
}
// Read-only allowance summary for the UI; reserveAttempt stays the only gate.
async function readAllowance(query, userId, tier) {
  if (!Object.hasOwn(LIMITS, tier)) return { is_trial: false, daily_limit: 0, remaining_today: 0 };
  const sub = await query('SELECT is_trial FROM subscribers WHERE user_id = $1 AND subscribed = true AND (subscription_end IS NULL OR subscription_end > NOW()) AND (NOT is_trial OR trial_end > NOW()) LIMIT 1', [userId]);
  const isTrial = Boolean(sub.rows[0]?.is_trial);
  const dailyLimit = isTrial ? LIMITS.trial : LIMITS[tier];
  const used = await query(`SELECT attempts FROM investment_research_quota WHERE scope = $1 AND window_start = (NOW() AT TIME ZONE 'UTC')::date`, [`user:${userId}`]);
  return { is_trial: isTrial, daily_limit: dailyLimit, remaining_today: Math.max(0, dailyLimit - Number(used.rows[0]?.attempts || 0)) };
}
module.exports = { reserveAttempt, positiveLimit, readAllowance, LIMITS };
