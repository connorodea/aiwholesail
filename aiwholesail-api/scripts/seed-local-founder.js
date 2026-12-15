#!/usr/bin/env node
/**
 * Seeds a verified Elite-tier Founder account + starter Deal Room records
 * in the local PostgreSQL database so local login & full multi-agent testing
 * work immediately out-of-the-box.
 */

require('dotenv').config();
const bcrypt = require('bcryptjs');
const { pool, query } = require('../config/database');

async function main() {
  const email = 'cpodea5@gmail.com';
  const passwordHash = await bcrypt.hash('Wholesail2026!', 12);

  const userRes = await query(
    `INSERT INTO users (email, password_hash, full_name, email_verified)
     VALUES ($1, $2, 'Connor O''Dea', TRUE)
     ON CONFLICT (email)
     DO UPDATE SET password_hash = EXCLUDED.password_hash, email_verified = TRUE, updated_at = NOW()
     RETURNING id, email, full_name`,
    [email, passwordHash]
  );
  const user = userRes.rows[0];

  // Ensure active Elite subscription for 1 year
  await query(
    `INSERT INTO subscribers (email, user_id, subscribed, subscription_tier, subscription_end, is_trial)
     VALUES ($1, $2, TRUE, 'elite', NOW() + INTERVAL '365 days', FALSE)
     ON CONFLICT (email)
     DO UPDATE SET user_id = EXCLUDED.user_id,
                   subscribed = TRUE,
                   subscription_tier = 'elite',
                   subscription_end = NOW() + INTERVAL '365 days',
                   is_trial = FALSE,
                   updated_at = NOW()`,
    [email, user.id]
  );

  // Seed sample Cash Buyers if empty
  const existingBuyers = await query('SELECT COUNT(*)::int AS cnt FROM buyers WHERE user_id = $1', [user.id]);
  if ((existingBuyers.rows[0]?.cnt || 0) === 0) {
    const sampleBuyers = [
      {
        first: 'Marcus',
        last: 'Vance',
        company: 'Desert Flip Capital LLC',
        email: 'marcus@desertflip.example.com',
        phone: '(602) 555-0184',
        criteria: { locations: ['85032', '85251', 'phoenix', 'scottsdale'], minPrice: 140000, maxPrice: 360000, propertyTypes: ['house'], minBedrooms: 3, minSqft: 1300 },
        tags: ['vip', 'flipper', 'cash-verified'],
      },
      {
        first: 'Elena',
        last: 'Rostova',
        company: 'Sunbelt BRRRR Holdings',
        email: 'elena@sunbeltbrrrr.example.com',
        phone: '(813) 555-0142',
        criteria: { locations: ['33604', 'tampa', '85032', 'phoenix'], minPrice: 120000, maxPrice: 290000, propertyTypes: ['house', 'multi_family'], minBedrooms: 2 },
        tags: ['brrrr', 'landlord'],
      },
      {
        first: 'Devon',
        last: 'Brooks',
        company: 'Midwest Cash Homes',
        email: 'devon@midwestcash.example.com',
        phone: '(248) 555-0191',
        criteria: { locations: ['48371', 'detroit', 'oxford'], minPrice: 80000, maxPrice: 280000, propertyTypes: ['house'], minBedrooms: 3 },
        tags: ['flipper', 'quick-close'],
      },
    ];
    for (const b of sampleBuyers) {
      await query(
        `INSERT INTO buyers (user_id, first_name, last_name, company, email, phone, criteria, tags, deal_count)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 2)`,
        [user.id, b.first, b.last, b.company, b.email, b.phone, JSON.stringify(b.criteria), b.tags]
      );
    }
  }

  // Seed Continual Learning starter preferences
  await query(
    `INSERT INTO agent_investor_memories (user_id, category, memory_key, memory_value, source)
     VALUES
       ($1, 'buy_box', 'target_assignment_fee', '$15,000 minimum wholesale fee', 'seed'),
       ($1, 'market', 'priority_markets', 'Phoenix AZ (85032), Tampa FL (33604), Oxford MI (48371)', 'seed'),
       ($1, 'strategy', 'preferred_exits', 'Wholesale Assignment, BRRRR, and Subject-To Creative Finance', 'seed')
     ON CONFLICT (user_id, memory_key) DO NOTHING`,
    [user.id]
  );

  // Seed 2 idempotent starter Standing Web Monitors (`agent_web_monitors`)
  const starterMonitors = [
    {
      monitor_type: 'search_news',
      name: 'Phoenix 85032 Distressed & Rezoning Pulse',
      target_url_or_query:
        'Phoenix 85032 residential zoning multifamily employer expansion housing inventory',
      domain_filter: ['-pinterest.com', '-reddit.com', '-tiktok.com'],
      schedule: 'daily',
    },
    {
      monitor_type: 'search_news',
      name: 'Tampa 33604 Foreclosure & Insurance Market Shift',
      target_url_or_query:
        'Hillsborough County Tampa 33604 foreclosure filings property insurance investor trends',
      domain_filter: ['-pinterest.com', '-reddit.com', '-tiktok.com'],
      schedule: 'daily',
    },
  ];

  for (const mon of starterMonitors) {
    const existingMon = await query(
      `SELECT id FROM agent_web_monitors WHERE user_id = $1 AND name = $2 LIMIT 1`,
      [user.id, mon.name]
    );
    if (existingMon.rows[0]?.id) {
      await query(
        `UPDATE agent_web_monitors
            SET monitor_type = $1,
                target_url_or_query = $2,
                domain_filter = $3::jsonb,
                schedule = $4,
                is_active = TRUE,
                updated_at = NOW()
          WHERE id = $5`,
        [
          mon.monitor_type,
          mon.target_url_or_query,
          JSON.stringify(mon.domain_filter),
          mon.schedule,
          existingMon.rows[0].id,
        ]
      );
    } else {
      await query(
        `INSERT INTO agent_web_monitors
           (user_id, monitor_type, name, target_url_or_query, domain_filter, schedule, is_active)
         VALUES ($1, $2, $3, $4, $5::jsonb, $6, TRUE)`,
        [
          user.id,
          mon.monitor_type,
          mon.name,
          mon.target_url_or_query,
          JSON.stringify(mon.domain_filter),
          mon.schedule,
        ]
      );
    }
  }

  console.log(`[seed] Ready! User ${user.email} (${user.id}) configured on ELITE tier with ${starterMonitors.length} active web monitors.`);
  await pool.end();
}

main().catch((err) => {
  console.error('[seed] ERROR:', err);
  process.exit(1);
});
