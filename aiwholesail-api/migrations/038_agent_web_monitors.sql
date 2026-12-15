-- 038_agent_web_monitors.sql
-- Standing Real-Estate Web & Public-Record Monitors (adapted from Perplexity Cookbook:
--   1. `page-monitor-changelog`: County foreclosure/probate/tax dockets, zoning agendas & listing URLs
--   2. `search-monitor-news`: Grounded market catalysts, zoning/STR law shifts & employer relocations)

CREATE TABLE IF NOT EXISTS agent_web_monitors (
  id                  UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  user_id             UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  monitor_type        VARCHAR(32) NOT NULL CHECK (monitor_type IN ('page_changelog', 'search_news')),
  name                VARCHAR(200) NOT NULL,
  target_url_or_query TEXT NOT NULL,
  domain_filter       JSONB NOT NULL DEFAULT '[]'::jsonb,
  schedule            VARCHAR(24) NOT NULL DEFAULT 'daily' CHECK (schedule IN ('hourly', 'daily', 'weekly')),
  is_active           BOOLEAN NOT NULL DEFAULT TRUE,
  last_snapshot_hash  VARCHAR(128),
  last_summary        TEXT,
  last_run_at         TIMESTAMP WITH TIME ZONE,
  created_at          TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
  updated_at          TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_agent_web_monitors_user
  ON agent_web_monitors (user_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_agent_web_monitors_active_schedule
  ON agent_web_monitors (is_active, schedule)
  WHERE is_active = TRUE;

CREATE TABLE IF NOT EXISTS agent_web_monitor_runs (
  id         UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  monitor_id UUID NOT NULL REFERENCES agent_web_monitors(id) ON DELETE CASCADE,
  changed    BOOLEAN NOT NULL DEFAULT FALSE,
  findings   TEXT,
  citations  JSONB NOT NULL DEFAULT '[]'::jsonb,
  created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_agent_web_monitor_runs_monitor
  ON agent_web_monitor_runs (monitor_id, created_at DESC);

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'aiwholesail_staging') THEN
    GRANT ALL ON agent_web_monitors TO aiwholesail_staging;
    GRANT ALL ON agent_web_monitor_runs TO aiwholesail_staging;
  END IF;

  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'aiwholesail') THEN
    GRANT ALL ON agent_web_monitors TO aiwholesail;
    GRANT ALL ON agent_web_monitor_runs TO aiwholesail;
  END IF;
END $$;
