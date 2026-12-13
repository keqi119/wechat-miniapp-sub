import assert from 'node:assert/strict';
import test from 'node:test';
import {attemptInput,observationInput,transferKey,transferSummary,requestLines,assertQuerySequence} from '../src/partners/statement-transfer-policy';

const revision={revision:3,idempotencyKey:'synthetic-key'};
const draft={...revision,applicant:'经办人',requestedAt:'2026-11-05T12:00:00+08:00',channel:'银行',transactionId:'X-508',
 allocations:[{lineId:'a',amountFen:10000,dueOn:'2026-11-18',dueBasis:'签约原件第 3 条'}],evidenceFileIds:['file']};
const paid={...revision,outcome:'PAID',queriedAt:'2026-11-05T12:00:00+08:00',queryRef:'查询 01',note:'核对回单',
 amountFen:10000,paidAt:'2026-11-05T12:00:00+08:00',receipt:'RX-100',evidenceFileIds:['proof']};
const lines=[{id:'a',payableAmount:20000},{id:'b',payableAmount:1}];
const code=(value:string)=>(error:any)=>error?.getResponse?.().error?.code===value;
test('C04 normalized transfer and receipt references collide across case, spaces and full-width digits',()=>{
 assert.equal(transferKey(' Ａb\u3000-１２３  '),transferKey('AB-123'));
 assert.notEqual(transferKey('XV-123'),transferKey('XV123'));
 for(const bad of ['', ' A\u200b-B ','A\nB','\ufeffAB'])assert.throws(()=>transferKey(bad));
});
test('draft requires real reference, line due basis, amount in fen and +08:00 timestamp; no caller-controlled paid state',()=>{
 assert.ok(attemptInput.safeParse(draft).success);
 for(const body of [{...draft,channel:''},{...draft,status:'PAID'},{...draft,requestedAt:'2026-11-05T04:00:00Z'},
  {...draft,allocations:[]},...[{dueOn:'2026-02-29'},{dueBasis:''},{amountFen:0},{amountFen:0.01},{amountFen:2147483648}]
  .map(diff=>({...draft,allocations:[{...draft.allocations[0],...diff}]}))])assert.equal(attemptInput.safeParse(body).success,false);
});
test('reports separate actual bank payment from failure, unknown result and recipient not credited',()=>{
 assert.ok(observationInput.safeParse(paid).success);
 const {amountFen,receipt,paidAt,...rest}=paid;
 for(const outcome of ['UNKNOWN','NOT_CREDITED','FAILED']){
  assert.ok(observationInput.safeParse({...rest,outcome}).success);
  assert.equal(observationInput.safeParse({...paid,outcome}).success,false);
 }
 assert.equal(observationInput.safeParse(rest).success,false);
 assert.equal(observationInput.safeParse({...paid,evidenceFileIds:[]}).success,false);
 assert.equal(observationInput.safeParse({...paid,amountFen:0}).success,false);
});
test('actual amounts are summed only after independent confirmation, at the line and statement levels',()=>{
 const settled={state:'CONFIRMED_PAID',amountFen:10000,allocations:draft.allocations};
 const failed={...settled,state:'CONFIRMED_FAILED'};
 const open={...settled,state:'UNKNOWN'};
 const partial=transferSummary(lines,[failed,settled,open]);
 assert.deepEqual([partial.totalFen,partial.paidFen,partial.unpaidFen,partial.inFlightFen],[20001,10000,10001,10000]);
 assert.equal(partial.phase,'IN_FLIGHT');assert.equal(partial.lines[0].unpaidFen,10000);assert.equal(partial.lines[1].unpaidFen,1);
 for(const state of ['REQUESTED','UNKNOWN','NOT_CREDITED','RETURNED','PAID','FAILED']){
  const pending=transferSummary(lines,[{...open,state}]);assert.equal(pending.paidFen,0);assert.equal(pending.inFlightFen,10000);
  assert.equal(pending.phase,['PAID','FAILED'].includes(state)?'IN_REVIEW':'IN_FLIGHT');
 }
 assert.equal(transferSummary(lines,[settled,failed]).phase,'PARTIAL');
 assert.equal(transferSummary(lines,[failed]).phase,'FAILED');
 assert.equal(transferSummary([{id:'empty',payableAmount:0}],[]).phase,'NO_PAYMENT');
 const all=transferSummary(lines,[settled,settled,{...settled,amountFen:1,allocations:[{...draft.allocations[0],lineId:'b',amountFen:1}]}]);
 assert.equal(all.phase,'PAID');assert.equal(all.paidFen,20001);
 for(const data of [[open,open],[settled,settled,settled],[{...settled,amountFen:1}],[{...settled,state:'GUESSED'}]])
  assert.throws(()=>transferSummary(lines,data),code('C04_LEDGER_INVALID'));
});
test('over-allocation to a single vehicle, duplicates and stale due date cannot pass even when the total fits',()=>{
 const summary=transferSummary(lines,[{state:'CONFIRMED_PAID',amountFen:10000,allocations:draft.allocations}]);
 assert.equal(requestLines(summary,draft.allocations),10000);
 for(const body of [[...draft.allocations,...draft.allocations],...[{lineId:'other'},{lineId:'b',amountFen:2},{amountFen:10001},{dueOn:'2026-11-19'}]
  .map(diff=>[{...draft.allocations[0],...diff}])])assert.throws(()=>requestLines(summary,body),code('C04_ALLOCATION'));
});
test('timeline keeps the original instruction, payment result and bank query in order',()=>{
 const at=Date.parse(draft.requestedAt);
 const report=observationInput.parse(paid);
 assert.doesNotThrow(()=>assertQuerySequence(at,at,report,at));
 for(const [request,last,now] of [[at+1,at,at+10],[at,at+1,at+10],[at,at,at-1]])
  assert.throws(()=>assertQuerySequence(request,last,report,now),code('C04_QUERY_TIME'));
 assert.throws(()=>assertQuerySequence(at,at,{...report,paidAt:'2026-11-05T12:00:01+08:00'} as any,at+10000),code('C04_QUERY_TIME'));
});
