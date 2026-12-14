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
