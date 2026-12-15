import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '..', '..', '..');

function read(rel) {
  return fs.readFileSync(path.join(REPO_ROOT, rel), 'utf8');
}

test('AgentWorkspace route is wired in App.tsx and DashboardNav.tsx', () => {
  const appSrc = read('src/App.tsx');
  assert.match(appSrc, /path="\/app\/agent"/);
  assert.match(appSrc, /AgentWorkspace/);

  const navSrc = read('src/components/DashboardNav.tsx');
  assert.match(navSrc, /href:\s*['"]\/app\/agent['"]/);
  assert.match(navSrc, /label:\s*['"]AI Agent['"]/);
});

test('AgentWorkspace, AgentArtifactCard, AgentMessageStream, and agent-stream support all framework pillars', () => {
  const streamSrc = read('src/lib/agent-stream.ts');
  for (const kind of [
    'underwriting_report',
    'deal_cards',
    'skip_trace_result',
    'buyer_matches',
    'contract_pdf',
    'pipeline_lead',
    'pipeline_summary',
    'outreach_kit',
    'alert_card',
  ]) {
    assert.ok(streamSrc.includes(`'${kind}'`), `agent-stream.ts missing artifact kind ${kind}`);
  }
  assert.match(streamSrc, /fetchAgentContextSummary/);
  assert.match(streamSrc, /downloadAgentContractPdf/);
  assert.match(streamSrc, /submitAgentFeedback/);
  assert.match(streamSrc, /fetchFrontierEvals/);

  const cardSrc = read('src/components/agent/AgentArtifactCard.tsx');
  assert.match(cardSrc, /5-Strategy Matrix/);
  assert.match(cardSrc, /Download PDF/);

  const msgSrc = read('src/components/agent/AgentMessageStream.tsx');
  assert.match(msgSrc, /ReactMarkdown/);
  assert.match(msgSrc, /Verifiable Rubric/);

  const workspaceSrc = read('src/pages/AgentWorkspace.tsx');
  assert.match(workspaceSrc, /Automated Real Estate Research Scientist/);
  assert.match(workspaceSrc, /Continual Memory/);
  assert.match(workspaceSrc, /Frontier Evals/);
});
