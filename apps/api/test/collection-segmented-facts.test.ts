import {test} from 'node:test';
import assert from 'node:assert/strict';
import {canonicalHash} from '../src/customers/types';
import {collectionBillFact,collectionSummary} from '../src/collections/facts';
import {frozenCollectionSummary,financialBillSelect} from '../src/collections/source';
const order={id:'o',customerId:'c'},day='2026-12-03';
const bill=(extra:any={})=>({id:'b',orderId:'o',customerId:'c',type:'SUBSCRIPTION',status:'PENDING',amount:10000,paidAmount:0,dueDate:'2026-12-01',payments:[],credits:[],adjustments:[],depositApplications:[],segmentReductions:[],...extra});
function application(amount=3000){const settled={orderId:'o',customerId:'c',amount};const settlementHash=canonicalHash(settled);const source={orderId:'o',customerId:'c',settlementId:'s',sourceDepositBillId:'deposit-bill',settlementHash,targetBillId:'b',sourcePaymentId:'deposit-payment',amount};return {id:'a',...source,source,sourceHash:canonicalHash(source),settlement:{id:'s',orderId:'o',customerId:'c',status:'EXECUTED',source:settled,sourceHash:settlementHash},releases:[] as any[]};}
function reduction(amount=2000){const source={orderId:'o',customerId:'c',billId:'b',segmentId:'seg',amount};return {id:'r',...source,source,sourceHash:canonicalHash(source)};}
test('deposit application and early return reduction reduce collectible debt and freeze a version 3 source',()=>{
 const fact=collectionBillFact(bill({depositApplications:[application()],segmentReductions:[reduction()]}),order,day);
 assert.equal(fact.confirmedOverdueAmount,5000);assert.deepEqual(fact.blockers,[]);assert.equal(fact.sourceSnapshot.version,3);
 assert.ok((financialBillSelect as any).depositApplications);assert.ok((financialBillSelect as any).segmentReductions);
 const paid=collectionBillFact(bill({status:'PAID',depositApplications:[application(8000)],segmentReductions:[reduction()]}),order,day);assert.equal(paid.settled,true);assert.deepEqual(paid.blockers,[]);
});
test('a deposit release reopens only the released portion; wrong sources never become collectable figures',()=>{
 const a=application();const source={applicationId:a.id,amount:1000};a.releases=[{id:'release',orderId:'o',customerId:'c',applicationId:a.id,amount:1000,source,sourceHash:canonicalHash(source)}];
 assert.equal(collectionBillFact(bill({depositApplications:[a]}),order,day).confirmedOverdueAmount,8000);
 for(const extra of [{depositApplications:[{...a,targetBillId:'foreign'}]},{depositApplications:[{...a,sourceHash:'0'.repeat(64)}]},{depositApplications:[a,a]},{segmentReductions:[{...reduction(),sourceHash:'0'.repeat(64)}]},{segmentReductions:[{...reduction(),customerId:'foreign'}]},{segmentReductions:[reduction(),reduction()]},{depositApplications:[{...a,releases:undefined}]}]){const f=collectionBillFact(bill(extra),order,day);assert.equal(f.confirmedOverdueAmount,null);assert.ok(f.blockers.length);}
});
test('new source facts and prior v1/v2 snapshots can be independently reverified and source changes alter the hash',()=>{
 for(const extra of [{depositApplications:undefined,segmentReductions:undefined},{depositApplications:undefined,segmentReductions:undefined,adjustments:[{id:'old-relief',lineId:'old-line',amount:1000}]},{depositApplications:[application()],segmentReductions:[reduction()]}]){
  const summary=collectionSummary(order,[bill(extra)],day);assert.equal(frozenCollectionSummary(summary.sourceSnapshot,summary.sourceHash,order).sourceHash,summary.sourceHash);
 }
 const summary=collectionSummary(order,[bill({depositApplications:[application()]})],day),changed=collectionSummary(order,[bill({depositApplications:[application(4000)]})],day);assert.notEqual(summary.sourceHash,changed.sourceHash);
 const edited=structuredClone(summary.sourceSnapshot) as any;edited.bills[0].depositApplications[0].amount++;assert.throws(()=>frozenCollectionSummary(edited,summary.sourceHash,order));
});
