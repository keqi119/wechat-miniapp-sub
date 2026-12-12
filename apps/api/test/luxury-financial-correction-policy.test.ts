import test from 'node:test';
import assert from 'node:assert/strict';
import {settlementJournal} from '../src/luxury-scenarios/settlement-amounts-backend';

test('mixed response to a recut or reclassified interval holds its dependent postings while a separate accepted fact executes',async()=>{
 const basis={kind:'NO_VEHICLE_COMPENSATION',evidenceId:'old',startAt:10,endAt:20,numerator:'-100',denominator:'1'};
 const old={...basis,key:'old-line'};
 const a={...basis,key:'accept',kind:'TEMPORARY_COMPENSATION',evidenceId:'new',startAt:11};
 const b={...a,key:'dispute',kind:'TEMPORARY_PRICE_DIFFERENCE'};
 const other={...basis,key:'other',evidenceId:'other'};
 const tx={luxuryExceptionFact:{findMany:async()=>[{id:'old',sourceJson:{}},{id:'new',sourceJson:{replaces:{id:'old'}}},{id:'other',sourceJson:{}}]},luxurySettlementLine:{findMany:async()=>[{id:'original',kind:basis.kind,lineKey:old.key,amount:100,direction:1,adjustments:[],settlement:{calculationJson:{lines:[old]}}}]},compensationPayout:{findMany:async()=>[]},billCredit:{findMany:async()=>[]}};
 const j=await settlementJournal(tx,{caseId:'c',calculationJson:{lines:[a,b,other]},disputedLineKeys:[b.key]});
 assert.deepEqual(j.reversals,[]);
 assert.deepEqual(j.executable.map(l=>l.key),[other.key]);
});
test('disputing a corrected responsibility interval preserves its previously executed compensation',async()=>{
 const old={key:'old',kind:'NO_VEHICLE_COMPENSATION',evidenceId:'fact-old',startAt:100,endAt:200,numerator:'-10000',denominator:'1'};
 const changed={...old,key:'new',evidenceId:'fact-new',startAt:120,numerator:'-8000'};
 const tx={
  luxuryExceptionFact:{findMany:async()=>[{id:'fact-old',sourceJson:{}},{id:'fact-new',sourceJson:{replaces:{id:'fact-old'}}}]},
  luxurySettlementLine:{findMany:async()=>[{id:'paid-line',lineKey:'old',kind:old.kind,amount:10000,direction:1,settlement:{calculationJson:{lines:[old]}},adjustments:[]}]},
  compensationPayout:{findMany:async()=>[{id:'pending',status:'RESERVED',amount:10000,cancelledAmount:0}]},
  billCredit:{findMany:async()=>[]},
 };
 const journal=await settlementJournal(tx,{caseId:'case',calculationJson:{lines:[changed]},disputedLineKeys:['new']});
 assert.deepEqual(journal.reversals,[],'disputed replacement must not cancel any old payout or create recovery debt');
});
