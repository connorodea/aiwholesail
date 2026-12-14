'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { parseRequest, normalizeResponse, research } = require('../../../lib/investment/research');
const { reserveAttempt, positiveLimit } = require('../../../lib/investment/quota');
const req = {agent:'flip', location:' Detroit, MI ', question:'Find leads', criteria:'Under $120k'};
const source = 'https://example.com/listing/1';
const output = {status:'completed', model:'openai/gpt-6-luna', output:[{type:'search_results',results:[{url:source,title:'Property listing',date:'2026-12-01'},{url:'javascript:alert(1)',title:'Bad'}]}, {type:'message',content:[{type:'output_text',text:JSON.stringify({answer:'Review the sources.',opportunities:[{address:'1 Example St',price:100000,source_url:source,observation_date:'2026-12-01',reasoning:'Check independently'},{address:'Unverified',price:1,source_url:'https://example.com/fabricated'}],recommendations:[{label:'Underwrite',question:'Review rehab in Detroit',agent:'flip'},{label:'Invalid',question:'Invalid',agent:'arbitrary'}]})}]}],usage:{input_tokens:500,output_tokens:200,cost:{currency:'USD',total_cost:0.003}}};
test('rejects unsupported agent, invalid request, and long context; trims fields', () => {
  assert.equal(parseRequest(req).location,'Detroit, MI');
  for(const body of [null,{...req,agent:'__proto__'},{...req,location:' '},{...req,context:'a'.repeat(2401)},{...req,question:[] }]) assert.throws(()=>parseRequest(body),{status:400});
});
test('normalizes evidence and excludes hallucinated URLs and unrecognized agents', () => {
  const r=normalizeResponse(output); assert.equal(r.sources.length,1);assert.equal(r.opportunities.length,1);assert.equal(r.recommendations.length,1);assert.equal(r.usage.cost_usd,0.003);
});
test('rejects absent evidence, failed responses, and malformed structured output', () => {
  assert.throws(()=>normalizeResponse({...output,output:[output.output[1]]}),{status:502});
  assert.throws(()=>normalizeResponse({...output,status:'incomplete'}),{status:502});
  assert.throws(()=>normalizeResponse({...output,output:[{type:'message',content:[{type:'output_text',text:'invalid'}]}]}),{status:502});
});
test('provider request is read-only, bounded and uses current responses format', async () => {
  const r=await research(parseRequest(req),{apiKey:'test-placeholder',fetchImpl:async (url,init)=>{
    assert.equal(url,'https://api.perplexity.ai/v1/agent'); const body=JSON.parse(init.body);
    assert.equal(body.store,false);assert.equal(body.max_tool_calls,3);assert.equal(body.tools.length,1);assert.equal(body.tools[0].type,'web_search');assert.equal(body.response_format.type,'json_schema');return {ok:true,json:async()=>output};
  }}); assert.equal(r.provider,'perplexity');
});
test('provider failure does not leak error or credentials; 429 and abort are surfaced', async () => {
  await assert.rejects(research(parseRequest(req), {apiKey:'test',fetchImpl:async()=>({ok:false,status:401})}),{status:502});
  await assert.rejects(research(parseRequest(req), {apiKey:'test',fetchImpl:async()=>({ok:false,status:429})}),{status:429});
  await assert.rejects(research(parseRequest(req), {apiKey:'test',fetchImpl:async()=>{throw new DOMException('Aborted','AbortError')}}),{status:504});
  await assert.rejects(research(parseRequest(req), {}),{status:503});
});
function fakeClient({trial=false,blocked=false}={}) {
  const calls=[]; let release=false;
  const client={query:async(sql,params)=>{calls.push([sql,params]); if(sql.startsWith('SELECT is_trial'))return {rows:[{is_trial:trial}]}; if(sql.startsWith('INSERT'))return blocked && params[0].startsWith('user:') ? {rowCount:0,rows:[]} : {rowCount:1,rows:[{attempts:1}]};return {rows:[]};},release(){release=true;}};
  return {get:async()=>client,calls,released:()=>release};
}
test('quota reserves global then account in a transaction and forces trial allowance',async()=>{
  const c=fakeClient({trial:true});const r=await reserveAttempt(c.get,'user1','Elite',300);assert.equal(r.remaining_today,2);assert.deepEqual(c.calls[2][1],['global','month',300]);assert.deepEqual(c.calls[3][1],['user:user1','day',3]);assert.equal(c.calls[4][0],'COMMIT'); assert.ok(c.released());
});
test('quota rejection rolls back both attempts and releases connection',async()=>{
  const c=fakeClient({blocked:true});await assert.rejects(reserveAttempt(c.get,'user1','Pro',300),{status:429});assert.equal(c.calls.at(-1)[0],'ROLLBACK');assert.ok(c.released());assert.equal(positiveLimit('invalid',300),300);
});
