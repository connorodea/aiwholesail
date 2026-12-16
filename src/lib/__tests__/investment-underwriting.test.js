import test from 'node:test';
import assert from 'node:assert/strict';
import { calculateInvestment } from '../investment-underwriting.js';
const input = {arv:200000,acquisition:100000,rehab:30000,holding:10000,selling:15000,targetProfit:25000,assignment:10000};
test('flip profit, project cost and scenario arithmetic', () => {
  const r=calculateInvestment(input);
  assert.equal(r.projectCost,155000); assert.equal(r.net,45000);
  assert.ok(Math.abs(r.roi - (45000/155000*100))<1e-8);
  assert.equal(r.downside,25000); assert.ok(Math.abs(r.upside-65000)<1e-8);
});
test('wholesale maximum offer and buyer spread', () => {
  const r=calculateInvestment(input);
  assert.equal(r.buyerMax,120000); assert.equal(r.maxContract,110000); assert.equal(r.potentialAssignment,20000);
});
test('invalid or unknown arithmetic inputs do not produce results', () => {
  for (const arv of [0, NaN, Infinity, -1, undefined]) assert.equal(calculateInvestment({...input,arv}), null);
  assert.equal(calculateInvestment({...input,rehab:-1}), null);
});

import { underwrite, FORMULA_VERSION } from '../investment-underwriting.js';
const base = { arv:200000, acquisition:100000, rehab:30000, holding:10000, selling:15000, targetProfit:25000, assignment:10000, wholesaleCosts:0 };

test('FIN-01: PRD §11 base vectors', () => {
  const r = underwrite(base);
  assert.equal(r.ok, true); assert.equal(r.version, FORMULA_VERSION);
  assert.equal(r.flip.projectCost, 155000); assert.equal(r.flip.net, 45000);
  assert.ok(Math.abs(r.flip.roi - 29.032258064516128) < 1e-9);
  assert.equal(r.flip.scenarios.downside, 25000); assert.equal(r.flip.scenarios.upside, 65000);
  assert.equal(r.wholesale.buyerMax, 120000); assert.equal(r.wholesale.maxContract, 110000);
  assert.equal(r.wholesale.potentialAssignment, 20000);
  assert.deepEqual(r.assumptions, []);
});

test('FIN-02: unknown vs zero wholesaler costs, missing values, zero ROI denominator', () => {
  const unknown = underwrite({ ...base, wholesaleCosts: null });
  assert.equal(unknown.wholesale.maxContract, 110000);
  assert.match(unknown.assumptions[0], /unknown and treated as \$0/);
  const missing = underwrite({ ...base, rehab: undefined });
  assert.equal(missing.ok, false); assert.match(missing.errors[0], /rehab/);
  for (const bad of [NaN, Infinity, -5, 2e9, '100']) assert.equal(underwrite({ ...base, selling: bad }).ok, false);
  assert.equal(underwrite({ ...base, wholesaleCosts: -1 }).ok, false);
  assert.equal(underwrite({ ...base, arv: 0 }).ok, false);
  const free = underwrite({ ...base, acquisition: 0, rehab: 0, holding: 0, selling: 0 });
  assert.equal(free.flip.roi, null, 'ROI not applicable with zero project cost');
});

test('FIN-03: transaction costs, cost shock and negative outcomes are explicit', () => {
  const r = underwrite({ ...base, wholesaleCosts: 2500 });
  assert.equal(r.wholesale.maxContract, 107500);
  assert.equal(r.wholesale.potentialAssignment, 17500);
  assert.equal(r.flip.scenarios.rehabShock, 39000);
  assert.equal(r.flip.scenarios.worstCase, 19000);
  const bad = underwrite({ ...base, arv: 80000 });
  assert.equal(bad.wholesale.maxContract, -10000);
  assert.ok(bad.flip.net < 0);
  assert.equal(bad.wholesale.feasible, false, 'negative max offer is not a feasible offer');
  assert.equal(bad.wholesale.contractWithinMax, false);
  assert.equal(r.flip.projectCost, 155000, 'wholesaler costs never enter the flip cost stack');
});

test('rounding is to cents and inputs drive outputs monotonically', () => {
  const r = underwrite({ ...base, arv: 200000.005, rehab: 30000.333 });
  assert.equal(r.flip.net, Math.round((200000.005 - 155000.333) * 100) / 100);
  let previous = -Infinity;
  for (let arv = 150000; arv <= 260000; arv += 10000) {
    const net = underwrite({ ...base, arv }).flip.net;
    assert.ok(net > previous); previous = net;
  }
});
