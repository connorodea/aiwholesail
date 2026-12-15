#!/usr/bin/env node
/**
 * CLI Runner for AIWholesail Frontier Evals
 * (`model vs. harness · memorization vs. reasoning · helpfulness · research ability`).
 */

const { runFrontierEvalSuite } = require('../lib/agent/frontierEvals');

const report = runFrontierEvalSuite();
console.log(JSON.stringify(report, null, 2));
if (report.failed > 0) {
  process.exit(1);
}
