-- Durable, tenant-scoped state for the investment agent workspace (PRD §10).
-- Additive only. Every row carries user_id so each read can be scoped with
-- "WHERE user_id = $auth" even when joined through a parent row.

CREATE TABLE IF NOT EXISTS investment_workspaces (
  id           UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  user_id      UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  market_key   TEXT NOT NULL CHECK (char_length(market_key) BETWEEN 1 AND 160),
  location     TEXT NOT NULL CHECK (char_length(location) BETWEEN 1 AND 160),
  criteria     TEXT NOT NULL DEFAULT '' CHECK (char_length(criteria) <= 600),
  property     TEXT NOT NULL DEFAULT '' CHECK (char_length(property) <= 240),
  created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at   TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_investment_workspaces_user_updated
  ON investment_workspaces (user_id, updated_at DESC);

-- One row per admitted research attempt. status: running | completed |
-- insufficient_evidence | failed | rejected | cancelled.
CREATE TABLE IF NOT EXISTS investment_research_runs (
  id               UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  workspace_id     UUID NOT NULL REFERENCES investment_workspaces(id) ON DELETE CASCADE,
  user_id          UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  agent            TEXT NOT NULL CHECK (agent IN ('flip', 'wholesale', 'market')),
  location         TEXT NOT NULL,
  question         TEXT NOT NULL,
  origin           TEXT NOT NULL DEFAULT 'custom' CHECK (origin IN ('starter', 'follow_up', 'custom', 'handoff')),
  request_hash     TEXT NOT NULL,
  idempotency_key  TEXT NOT NULL CHECK (char_length(idempotency_key) BETWEEN 8 AND 80),
  status           TEXT NOT NULL DEFAULT 'running',
  provider         TEXT,
  model            TEXT,
  answer           TEXT,
  result           JSONB,
  error_code       TEXT,
  cost_usd         NUMERIC(12, 6),
  input_tokens     INTEGER,
  output_tokens    INTEGER,
  started_at       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  finished_at      TIMESTAMPTZ,
  UNIQUE (user_id, idempotency_key)
);
CREATE INDEX IF NOT EXISTS idx_investment_runs_workspace
  ON investment_research_runs (workspace_id, started_at);
CREATE INDEX IF NOT EXISTS idx_investment_runs_cache
  ON investment_research_runs (user_id, request_hash, finished_at DESC);
-- At most one in-flight research call per account across every API instance.
CREATE UNIQUE INDEX IF NOT EXISTS uq_investment_runs_one_running
  ON investment_research_runs (user_id) WHERE status = 'running';

CREATE TABLE IF NOT EXISTS investment_sources (
  id            UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  run_id        UUID NOT NULL REFERENCES investment_research_runs(id) ON DELETE CASCADE,
  user_id       UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  source_key    TEXT NOT NULL,
  url           TEXT NOT NULL,
  title         TEXT NOT NULL,
  source_date   TEXT,
  source_kind   TEXT NOT NULL DEFAULT 'web_search',
  retrieved_at  TIMESTAMPTZ NOT NULL,
  UNIQUE (run_id, url)
);

CREATE TABLE IF NOT EXISTS investment_candidates (
  id                 UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  run_id             UUID NOT NULL REFERENCES investment_research_runs(id) ON DELETE CASCADE,
  user_id            UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  address            TEXT NOT NULL,
  price_cents        BIGINT CHECK (price_cents IS NULL OR price_cents > 0),
  price_kind         TEXT NOT NULL DEFAULT 'unknown',
  listing_status     TEXT NOT NULL DEFAULT 'unknown',
  verification       TEXT NOT NULL DEFAULT 'unverified_web_lead',
  observation_date   TEXT,
  reasoning          TEXT NOT NULL DEFAULT '',
  source_url         TEXT NOT NULL,
  created_at         TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_investment_candidates_run ON investment_candidates (run_id);

CREATE TABLE IF NOT EXISTS investment_saved_leads (
  id            UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  workspace_id  UUID NOT NULL REFERENCES investment_workspaces(id) ON DELETE CASCADE,
  user_id       UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  candidate_id  UUID REFERENCES investment_candidates(id) ON DELETE SET NULL,
  address       TEXT NOT NULL CHECK (char_length(address) BETWEEN 1 AND 240),
  address_key   TEXT NOT NULL,
  price_cents   BIGINT,
  source_url    TEXT,
  observation_date TEXT,
  notes         TEXT NOT NULL DEFAULT '' CHECK (char_length(notes) <= 2000),
  created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (workspace_id, address_key)
);
CREATE INDEX IF NOT EXISTS idx_investment_saved_leads_user ON investment_saved_leads (user_id, created_at DESC);

-- User-approved underwriting snapshot per workspace + subject property.
CREATE TABLE IF NOT EXISTS investment_underwriting (
  id               UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  workspace_id     UUID NOT NULL REFERENCES investment_workspaces(id) ON DELETE CASCADE,
  user_id          UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  subject_key      TEXT NOT NULL DEFAULT '',
  inputs           JSONB NOT NULL,
  formula_version  TEXT NOT NULL,
  outputs          JSONB,
  updated_at       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (workspace_id, subject_key)
);

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'aiwholesail') THEN
    GRANT SELECT, INSERT, UPDATE, DELETE ON investment_workspaces TO aiwholesail;
    GRANT SELECT, INSERT, UPDATE, DELETE ON investment_research_runs TO aiwholesail;
    GRANT SELECT, INSERT, UPDATE, DELETE ON investment_sources TO aiwholesail;
    GRANT SELECT, INSERT, UPDATE, DELETE ON investment_candidates TO aiwholesail;
    GRANT SELECT, INSERT, UPDATE, DELETE ON investment_saved_leads TO aiwholesail;
    GRANT SELECT, INSERT, UPDATE, DELETE ON investment_underwriting TO aiwholesail;
  END IF;
END$$;
