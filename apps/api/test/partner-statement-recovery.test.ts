import assert from 'node:assert/strict';
import {test} from 'node:test';
import {applyOffsets,assertRecoveryTime,recoveryInput,recoveryProgress,returnCapacity} from '../src/partners/statement-recovery-policy';
import {requestLines,transferSummary} from '../src/partners/statement-transfer-policy';

const code=(key:string)=>(e:any)=>e.getResponse?.().error?.code===key;
const common={revision:3,idempotencyKey:'test-recovery-1',statementHash:'a'.repeat(64),amountFen:2000,
 basis:'BILATERAL',basisRef:'ABC',basisAt:'2026-12-02T10:00:01+08:00',dueOn:'2026-12-03',
 basisFileIds:['bilateral'],reference:'R1',executedAt:'2026-12-03T08:00:00+08:00',evidenceFileIds:['clearing'],note:'合成依据'};
const refund={...common,kind:'RETURN',paymentId:'p',paymentLineId:'s'};
const offset={...common,kind:'OFFSET',targetId:'other',targetLineId:'b',targetRevision:2,targetHash:'3'.repeat(64),targetDueOn:'2026-12-03',targetDueBasis:'签署文件'};
const now=Date.parse(common.executedAt);
test('only exact positive fen and the applicable original receipt or counterparty leg can be supplied',()=>{
 for(const v of [refund,offset])assert.deepEqual(recoveryInput.parse(v),v);
 for(const v of [{...refund,paymentLineId:undefined},{...refund,targetId:'other'},{...offset,targetHash:undefined},
  {...offset,paymentId:'p'},{...offset,kind:'RETURN'},{...offset,ownerId:'alien'},{...refund,status:'RECOVERED'},
  {...refund,executedAt:'2026-12-03T00:00:00Z'},{...refund,basis:'SILENCE'},{...refund,basis:'OFFSET_NOTICE'},
  ...[0,0.9,-1,2147483648].map(amountFen=>({...offset,amountFen}))])assert.equal(recoveryInput.safeParse(v).success,false);
});
test('executed recovery must be supported by the actual decision, cannot be in the future or predate source confirmation',()=>{
 const at=(x:unknown,earliest=now,through=now)=>assertRecoveryTime(recoveryInput.parse(x),earliest,through);
 for(const v of [refund,offset,{...offset,basis:'OFFSET_NOTICE'}])at(v);
 for(const v of [{...offset,basisAt:'2026-12-03T08:00:01+08:00'},{...offset,basis:'OFFSET_NOTICE',dueOn:'2026-12-04'},
  {...offset,basis:'OFFSET_NOTICE',targetDueOn:'2026-12-04'}])assert.throws(()=>at(v),code('C04_RECOVERY_TIME'));
 assert.throws(()=>at(refund,now+1),code('C04_RECOVERY_TIME'));
 assert.throws(()=>at(offset,now,now-1),code('C04_RECOVERY_TIME'));
});
test('a rejected application releases its limit, a pending one is visible but never counted as paid or cleared',()=>{
 const returned={kind:'RETURN',amount:800,decision:'APPROVE'};
 const rejected={...returned,amount:400,decision:'REJECT'};
 const applied={kind:'OFFSET',amount:1200,decision:'APPROVE'};
 const pending={...applied,decision:null};
 assert.equal(recoveryProgress(-2000,[]).phase,'OPEN');
 assert.equal(recoveryProgress(-2000,[returned]).phase,'PARTIAL');
 assert.deepEqual(recoveryProgress(-2000,[returned,rejected,pending]),{phase:'IN_REVIEW',returnedFen:800,offsetFen:0,outstandingFen:1200,reviewFen:1200});
 assert.deepEqual(recoveryProgress(-2000,[returned,rejected,applied]),{phase:'RECOVERED',returnedFen:800,offsetFen:1200,outstandingFen:0,reviewFen:0});
 assert.equal(returnCapacity(1600,[returned,rejected,{...returned,amount:400,decision:null}]),400);
 for(const entries of [[pending,returned],[returned,pending,pending],[applied,returned,returned],[{...returned,kind:'UNKNOWN'}],[{...returned,amount:-1}]])
  assert.throws(()=>recoveryProgress(-2000,entries),code('C04_RECOVERY_LEDGER'));
 assert.throws(()=>returnCapacity(1,[returned]),code('C04_RECOVERY_LEDGER'));
});
test('cash and a verified offset affect only the selected line and combine without inflating a bank receipt',()=>{
 const a={lineId:'a',amountFen:3000,dueOn:common.dueOn,dueBasis:'确认'};
 const paid={state:'CONFIRMED_PAID',amountFen:3000,allocations:[a]};
 const ledger=transferSummary([{id:'a',payableAmount:7000},{id:'b',payableAmount:6000}],[paid]);
 const op={amount:4000,targetLineId:'a',targetDueOn:common.dueOn,targetDueBasis:'独立合同',decision:'APPROVE'};
 const seen=applyOffsets(ledger,[op]);
 assert.equal(seen.paidFen,3000);assert.equal(seen.unpaidFen,6000);assert.equal(seen.offsetFen,4000);
 assert.equal(seen.phase,'PARTIAL');assert.equal(seen.lines[0].unpaidFen,0);
 assert.equal(seen.lines[0].paidFen,3000);assert.equal(seen.lines[1].unpaidFen,6000);
 assert.equal(ledger.lines[0].unpaidFen,4000);
 assert.throws(()=>requestLines(seen,[a]),code('C04_ALLOCATION'));
 const pending=applyOffsets(ledger,[{...op,decision:null}]);
 assert.equal(pending.phase,'OFFSET_REVIEW');assert.equal(pending.pendingOffsetFen,4000);assert.equal(pending.unpaidFen,10000);
 assert.throws(()=>requestLines(pending,[a]),code('C04_OFFSET_PENDING'));
 const full=applyOffsets(ledger,[op,{...op,targetLineId:'b',amount:6000}]);
 assert.equal(full.phase,'SETTLED');assert.equal(full.unpaidFen,0);assert.equal(full.paidFen,3000);
 assert.equal(full.offsetFen,10000);
 for(const change of [{targetLineId:'unknown'},{amount:4100},{targetDueOn:'2026-10-25'}]){
  assert.throws(()=>applyOffsets(ledger,[{...op,...change}]),code('C04_RECOVERY_LEDGER'));
 }
});
