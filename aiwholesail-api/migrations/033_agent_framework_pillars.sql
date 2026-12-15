-- 033_agent_framework_pillars.sql
-- Supports the Automated Research Scientist Agentic Architecture:
--   1. Continual Learning (curiosity · memory · persistence · personalization)
--   2. Reinforcement Learning & Frontier Evals (verifiable & rubric rewards · environments from real usage)

CREATE TABLE IF NOT EXISTS agent_investor_memories (
  id           UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  user_id      UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  category     VARCHAR(64) NOT NULL DEFAULT 'buy_box', -- buy_box | market | strategy | entity | preference | fact
  memory_key   VARCHAR(120) NOT NULL,
  memory_value TEXT NOT NULL,
  confidence   NUMERIC DEFAULT 0.95,
  source       VARCHAR(64) DEFAULT 'conversation',
  created_at   TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
  updated_at   TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
  UNIQUE (user_id, memory_key)
);

CREATE INDEX IF NOT EXISTS idx_agent_investor_memories_user
  ON agent_investor_memories (user_id, updated_at DESC);

CREATE TABLE IF NOT EXISTS agent_feedback_trajectories (
  id               UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  user_id          UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  session_id       UUID REFERENCES agent_chat_sessions(id) ON DELETE SET NULL,
  prompt_text      TEXT,
  response_text    TEXT,
  effort_level     VARCHAR(32) DEFAULT 'balanced',
  model_used       VARCHAR(80),
  tools_invoked    JSONB DEFAULT '[]'::jsonb,
  rubric_score     NUMERIC,
  rubric_breakdown JSONB,
  user_rating      VARCHAR(32), -- up | down | deal_closed | saved_time
  outcome_tag      VARCHAR(64),
  notes            TEXT,
  is_regression    BOOLEAN DEFAULT FALSE,
  created_at       TIMESTAMP WITH TIME ZONE DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_agent_feedback_trajectories_user
  ON agent_feedback_trajectories (user_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_agent_feedback_trajectories_regression
  ON agent_feedback_trajectories (is_regression)
  WHERE is_regression = TRUE;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'aiwholesail') THEN
    GRANT SELECT, INSERT, UPDATE, DELETE ON agent_investor_memories TO aiwholesail;
    GRANT SELECT, INSERT, UPDATE, DELETE ON agent_feedback_trajectories TO aiwholesail;
  END IF;
END$$;
