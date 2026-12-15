-- 032_agent_chat_artifacts.sql
-- Persist structured interactive UI artifacts (underwriting cards, deal cards,
-- contract PDF metadata, buyer matches, skip-trace dossiers, pipeline actions)
-- alongside assistant messages in agent_chat_messages.

ALTER TABLE agent_chat_messages
  ADD COLUMN IF NOT EXISTS artifacts JSONB;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'aiwholesail') THEN
    GRANT SELECT, INSERT, UPDATE, DELETE ON agent_chat_sessions TO aiwholesail;
    GRANT SELECT, INSERT, UPDATE, DELETE ON agent_chat_messages TO aiwholesail;
  END IF;
END$$;
