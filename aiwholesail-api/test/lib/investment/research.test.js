'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { parseRequest, normalizeResponse, research, createFixtureProvider, providerFromEnv, NO_EVIDENCE_ANSWER } = require('../../../lib/investment/research');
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
test('absent evidence is a typed result that hides model claims; failed and malformed output still error', () => {
  const none=normalizeResponse({...output,output:[output.output[1]]});
  assert.equal(none.state,'insufficient_evidence'); assert.equal(none.answer,NO_EVIDENCE_ANSWER);
  assert.deepEqual([none.opportunities,none.recommendations,none.sources],[[],[],[]]);
  assert.throws(()=>normalizeResponse({...output,status:'incomplete'}),{status:502});
  assert.throws(()=>normalizeResponse({...output,output:[output.output[0],{type:'message',content:[{type:'output_text',text:'invalid'}]}]}),{status:502});
});
test('provider request is read-only, bounded and uses current responses format', async () => {
  const r=await research(parseRequest(req),{apiKey:'test-placeholder',fetchImpl:async (url,init)=>{
    assert.equal(url,'https://api.perplexity.ai/v1/agent'); const body=JSON.parse(init.body);
    assert.equal(body.store,false);assert.equal(body.max_tool_calls,undefined);assert.equal(body.max_steps,4);assert.ok(!init.body.includes('test-placeholder'));assert.equal(body.tools.length,1);assert.equal(body.tools[0].type,'web_search');assert.equal(body.response_format.type,'json_schema');return {ok:true,json:async()=>output};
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
  const c=fakeClient({trial:true});const r=await reserveAttempt(c.get,'user1','Elite',300);assert.equal(r.remaining_today,9);assert.deepEqual(c.calls[2][1],['global','month',300]);assert.deepEqual(c.calls[3][1],['user:user1','day',10],'trial allowance applies even when trialling Elite');assert.equal(c.calls[4][0],'COMMIT'); assert.ok(c.released());
});
test('quota rejection rolls back both attempts and releases connection',async()=>{
  const c=fakeClient({blocked:true});await assert.rejects(reserveAttempt(c.get,'user1','Pro',300),{status:429});assert.equal(c.calls.at(-1)[0],'ROLLBACK');assert.ok(c.released());assert.equal(positiveLimit('invalid',300),300);
});

test('typed contract: source ids link leads to evidence, dropped leads are disclosed, recommendation leads must exist', () => {
  const text=JSON.stringify({answer:'A',opportunities:[{address:'1 Example St',price:100000,price_type:'asking',source_url:source,observation_date:'2026-12-01',reasoning:'r'},{address:'1 example st.',price:5,source_url:source,observation_date:'',reasoning:''},{address:'Ghost',price:1,source_url:'https://evil.test/x',observation_date:'',reasoning:''}],
    recommendations:[{label:'Comps',question:'Q1',agent:'flip',basis:'gap',candidate_address:'1 Example St'},{label:'X',question:'Q2',agent:'market',basis:'b',candidate_address:'Not a lead'}],unknowns:['u','u',''],assumptions:['a']});
  const r=normalizeResponse({...output,output:[output.output[0],{type:'message',content:[{type:'output_text',text}]}]});
  assert.equal(r.state,'completed'); assert.equal(r.opportunities.length,1,'duplicate address collapsed, fabricated link dropped');
  const lead=r.opportunities[0]; assert.deepEqual(lead.source_ids,['s1']); assert.equal(r.sources[0].source_id,'s1'); assert.ok(r.sources[0].retrieved_at);
  assert.equal(lead.price_kind,'observed_asking_price'); assert.equal(lead.listing_status,'unknown'); assert.equal(lead.verification,'unverified_web_lead');
  assert.equal(r.warnings.length,1); assert.match(r.warnings[0],/1 property lead was removed/);
  assert.equal(r.recommendations[0].candidate_address,'1 Example St'); assert.equal(r.recommendations[1].candidate_address,null);
  assert.deepEqual(r.unknowns,['u']); assert.deepEqual(r.assumptions,['a']);
});
test('unknown provider cost stays null, never zero', () => {
  const r=normalizeResponse({...output,usage:{input_tokens:1,output_tokens:1}}); assert.equal(r.usage.cost_usd,null);
  assert.equal(normalizeResponse({...output,usage:{cost:{total_cost:1,currency:'EUR'}}}).usage.cost_usd,null);
});
test('fixture provider refuses production and is opt-in only', async () => {
  assert.throws(()=>createFixtureProvider({env:{NODE_ENV:'production'}}),/not allowed in production/);
  assert.throws(()=>providerFromEnv({NODE_ENV:'production',INVESTMENT_RESEARCH_PROVIDER:'fixture',PERPLEXITY_API_KEY:'k'}));
  assert.equal(providerFromEnv({}),null);
  assert.equal(providerFromEnv({PERPLEXITY_API_KEY:'k'}).id,'perplexity');
  assert.equal(providerFromEnv({PERPLEXITY_API_KEY:'k',INVESTMENT_RESEARCH_MODEL:'bad model; drop'}).model,'openai/gpt-6-luna');
  const f=createFixtureProvider({env:{INVESTMENT_FIXTURE_DELAY_MS:'1'}});
  const r=await f.research({...parseRequest(req),context:''},{});
  assert.ok(r.sources.every(s=>/FIXTURE/.test(s.title)));
  assert.equal((await f.research({...parseRequest({...req,question:'no evidence'}),context:''},{})).state,'insufficient_evidence');
});
test('parseRequest validates workspace id, idempotency key and origin', () => {
  const ok=parseRequest({...req,workspace_id:'0b6c8f3e-1d2a-4c3b-9e8f-1a2b3c4d5e6f',idempotency_key:'k_12345678',origin:'follow_up'});
  assert.equal(ok.origin,'follow_up'); assert.equal(parseRequest({...req,origin:'evil'}).origin,'custom');
  assert.throws(()=>parseRequest({...req,workspace_id:"1' OR 1=1"}),{status:400});
  assert.throws(()=>parseRequest({...req,idempotency_key:'short'}),{status:400});
});

test('closed sales are labelled as sold, not as asking prices', () => {
  const text=JSON.stringify({answer:'A',opportunities:[{address:'9 Sold Ave',price:59900,price_type:'sold',source_url:source,observation_date:'2026-10-26',reasoning:'r'},{address:'8 Odd Rd',price:70000,price_type:'bogus',source_url:source,observation_date:'',reasoning:''}],recommendations:[],unknowns:[],assumptions:[]});
  const r=normalizeResponse({...output,output:[output.output[0],{type:'message',content:[{type:'output_text',text}]}]});
  assert.equal(r.opportunities[0].price_kind,'recorded_sale_price'); assert.equal(r.opportunities[0].listing_status,'sold');
  assert.equal(r.opportunities[1].price_kind,'other_reported_price','unknown price_type never defaults to asking');
});
