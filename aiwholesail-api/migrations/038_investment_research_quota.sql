-- Durable admission counters: count attempted provider calls before spending.
-- Global monthly and per-account daily counters share a transaction; no reset
-- job or client-controlled identifier is needed. Scope is server-generated.
CREATE TABLE IF NOT EXISTS investment_research_quota (
  scope TEXT NOT NULL,
  window_start DATE NOT NULL,
  attempts INTEGER NOT NULL CHECK (attempts >= 0),
  PRIMARY KEY (scope, window_start)
);
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'aiwholesail') THEN
    GRANT SELECT, INSERT, UPDATE, DELETE ON investment_research_quota TO aiwholesail;
  END IF;
END$$;
