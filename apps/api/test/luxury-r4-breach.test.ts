import test from 'node:test';
import assert from 'node:assert/strict';
import {breachCalculation,claimDuplicateFilter} from '../src/luxury-subscription/customer-claims-policy';
import {subscriptionSettlementAmounts} from '../src/luxury-subscription/finance-policy';
import {freezeBreachGround,readBreachSources,readBreachTermination} from '../src/luxury-subscription/breach-source';
import {canonicalHash} from '../src/customers/types';
import {subscriptionSettlementView} from '../src/luxury-subscription/finance-settlement';
import {breachInput,trafficAssistancePreview} from '../src/luxury-subscription/breach-traffic';

const legacy={id:'o',customerId:'c',finalPlanSnapshot:{lessorSnapshot:{ownerId:'owner'},mainCarSnapshot:{segmentedPolicy:{commercialRevision:'LUXURY_MAINCAR_COMMERCIAL_V2'},depositAmount:6000000}}};
const order={...legacy,finalPlanSnapshot:{...legacy.finalPlanSnapshot,mainCarSnapshot:{...legacy.finalPlanSnapshot.mainCarSnapshot,documentRelease:'R4'}}};
const sub={monthlyFeeAmount:3000000,depositRequiredAmount:6000000};
const a={id:'a',vehicleId:'car',orderId:'o',customerId:'c',startAt:new Date('2026-01-01T00:00:00Z'),endAt:new Date('2026-01-07T04:00:00Z')};
const tx={vehicleAssignment:{findMany:async()=>[a]},bill:{findMany:async()=>[]}};
const at='2026-01-05T00:00:00Z',arrival='2026-01-06T12:00:00+08:00',reviewed='2026-01-13T04:00:00.001Z';
const input=(breach:any,groundOccurredAt=reviewed)=>({
 holderId:'owner',ground:'SERIOUS_BREACH',groundOccurredAt,groundEvidenceFileIds:['speed','road','delivery','notice','official','review'],
 notices:[{arrivedAt:reviewed,promptArrivedAt:reviewed},{arrivedAt:reviewed,promptArrivedAt:reviewed}],effectAt:reviewed,breach
});
const speed={category:'EXCESS_SPEED',clause:'10.2',assignmentId:'a',actualKmh:180,limitKmh:120,speedEvidenceFileId:'speed',limitEvidenceFileId:'road'};
const record={reference:'ID1',assignmentId:'a',occurredAt:at,points:6,fineAmount:20000,officialEvidenceFileId:'official',reviewEvidenceFileId:'review',status:'UNRESOLVED_ATTRIBUTABLE'};
const next={...record,points:1,reference:'ID2'};
const notice={category:'TRAFFIC_NEGLECT',clause:'14.7',noticeArrivedAt:arrival,arrivalEvidenceFileId:'delivery',noticeEvidenceFileId:'notice',requirements:'实际责任人办理',records:[record,next]};
const failed=(code:string)=>(err:any)=>err.getResponse?.().error.code===code;

test('R4 uses the signed fixed deposit, preserves prior calculation shape and blocks repeat claims per order',()=>{
 assert.deepEqual(breachCalculation(legacy,sub),{monthlyFeeAmount:3000000,months:2,amount:6000000});
 assert.deepEqual(breachCalculation(order,sub),{basis:'R4_SIGNED_DEPOSIT',depositAmount:6000000,amount:6000000});
 for(const depositRequiredAmount of [0,5999999,undefined])assert.throws(()=>breachCalculation(order,{...sub,depositRequiredAmount}));
 assert.deepEqual(claimDuplicateFilter(order,'SERIOUS_BREACH','t'),{orderId:'o',kind:'SERIOUS_BREACH'});
 assert.deepEqual(claimDuplicateFilter(legacy,'SERIOUS_BREACH','t'),{orderId:'o',kind:'SERIOUS_BREACH',eventKey:'t'});
 assert.deepEqual(claimDuplicateFilter(order,'ACCIDENT','incident'),{orderId:'o',kind:'ACCIDENT',eventKey:'incident'});
 const result=subscriptionSettlementAmounts({kind:'CUSTOMER_BREACH',monthlyFeeAmount:3000000,minimumPaidMonths:3,paidRentAmount:0,remainingUnperformedRentAmount:9000000,depositAvailableAmount:500000,priorTerminal:false,breachChargeAmount:breachCalculation(order,sub).amount});
 assert.equal(result.chargeAmount,6000000);assert.equal(result.depositAppliedAmount,500000);assert.equal(result.additionalPaymentAmount,5500000);
});
test('the termination API exposes factual sources only for R4 and rejects unknown or unbound fields',async()=>{
 const pin={ownerId:'owner',platformSubjectId:'platform'};
 const sources=await readBreachSources(tx,{order,pin});
 assert.equal(sources?.documentRelease,'R4');assert.deepEqual(sources?.assignments?.map(x=>x.id),['a']);
 assert.equal((await readBreachSources(tx,{order:legacy,pin}))?.documentRelease,undefined);
 assert.deepEqual(breachInput.parse({category:'USE_VIOLATION',clause:'10'}),{category:'USE_VIOLATION',clause:'10'});
 assert.throws(()=>breachInput.parse({...speed,automatic:true}));
 assert.throws(()=>breachInput.parse({...notice,records:[{...record,fineAmount:2.5}]}));
 await assert.rejects(freezeBreachGround(tx,legacy,input(speed,at)),failed('BREACH_R4_REQUIRED'));
});
test('speed requires actual ≥180, real excess over the posted limit, this order and evidence of both',async()=>{
 const result=await freezeBreachGround(tx,order,input(speed,at));
 assert.equal(result?.reference.vehicleId,'car');
 for(const patch of [{actualKmh:179.99},{limitKmh:180},{speedEvidenceFileId:'foreign'},{limitEvidenceFileId:'foreign'},{assignmentId:'other'}])
  await assert.rejects(freezeBreachGround(tx,order,input({...speed,...patch},at)));
 await assert.rejects(freezeBreachGround(tx,order,input(speed,'2026-01-08T00:00:00Z')));
 for(const patch of [{orderId:'other'},{customerId:'other'}])
  await assert.rejects(freezeBreachGround({vehicleAssignment:{findMany:async()=>[{...a,...patch}]}},order,input(speed,at)));
});
test('traffic counts only overdue unresolved attributable points, after an arrived notice and before termination notices',async()=>{
 const p=await freezeBreachGround(tx,order,input(notice));
 assert.equal(p?.reference.unresolvedPoints,7);
 await assert.rejects(freezeBreachGround(tx,order,input(notice,'2026-01-13T04:00:00Z')),failed('TRAFFIC_DEADLINE'));
 for(const status of ['RESOLVED','JUSTIFIED','DISPUTED'])
  await assert.rejects(freezeBreachGround(tx,order,input({...notice,records:[record,{...next,status}]})),failed('TRAFFIC_POINTS'));
 for(const patch of [{records:[record,record]},{records:[record,{...next,occurredAt:'2026-01-07T00:00:00Z'}]},{arrivalEvidenceFileId:'missing'},{records:[record,{...next,reviewEvidenceFileId:'missing'}]}])
  await assert.rejects(freezeBreachGround(tx,order,input({...notice,...patch})));
 const early=input(notice);early.notices[0].arrivedAt=at;
 await assert.rejects(freezeBreachGround(tx,order,early),failed('BREACH_NOTICE_SEQUENCE'));
});
test('assistance preview is separate from a serious breach, requires actual evidenced work, excludes previous charges and fines',()=>{
 const work={performedAt:reviewed,evidenceFileId:'work',references:['ID1','ID2']};
 const preview=(args=work,prior:string[]=[])=>trafficAssistancePreview(notice,args,['work'],prior);
 assert.deepEqual(preview(work,['ID1']),{lines:[{reference:'ID2',points:1,amount:50000}],amount:50000});
 assert.equal(preview(work,['ID1','ID2']).amount,0);
 assert.equal(trafficAssistancePreview({...notice,records:[record,{...next,status:'DISPUTED'}]},work,['work'],[]).amount,300000);
 for(const patch of [{performedAt:arrival},{evidenceFileId:'other'},{references:['ID1','ID1']},{references:['unknown']}])
  assert.throws(()=>preview({...work,...patch}));
});

test('effective traffic ground must revalidate reviewer, evidence hashes and custody through the actual chain',async()=>{
 const data=input(notice);
 const evidence=data.groundEvidenceFileIds.map(id=>({id,sha256:'f'.repeat(64),adminId:'maker',customerId:null}));
 const proposal={...data,breach:await freezeBreachGround(tx,order,data),evidence};
 const sourceSnapshot={orderId:order.id},hashes={sourceHash:canonicalHash(sourceSnapshot),proposalHash:canonicalHash(proposal)};
 const row={...hashes,id:'t',orderId:order.id,customerId:order.customerId,createdBy:'maker',kind:'UNILATERAL',sourceSnapshot,proposal,state:'EFFECTIVE',revision:3};
 const facts:any[]=[];
 for(const kind of ['PROPOSED','VERIFIED','EFFECTIVE']){
  const last=facts.at(-1);
  const payload=kind==='EFFECTIVE'?{basis:'VERIFIED_GROUND_AND_NOTICE',reviewFactId:last.id,reviewFactHash:last.factHash}:{};
  const body={...hashes,id:kind,kind,actorId:kind==='PROPOSED'?'maker':'reviewer',payload,occurredAt:new Date(reviewed),revision:facts.length+1,predecessorId:last?.id??null,predecessorHash:last?.factHash??null};
  facts.push({...body,factHash:canonicalHash(body)});
 }
 const db={...tx,orderTermination:{findUnique:async()=>row,findFirst:async()=>row},terminationFact:{findMany:async()=>facts},
  storedFile:{findUnique:async({where}:{where:{id:string}})=>({...evidence.find(e=>e.id===where.id),purpose:'evidence'})},
  adminUser:{findMany:async()=>[{id:'maker',staffPersonId:'x'},{id:'reviewer',staffPersonId:'y'}]}};
 assert.equal((await readBreachTermination(db,order,'t')).breach.reference.unresolvedPoints,7);
 await assert.rejects(readBreachTermination({...db,adminUser:{findMany:async()=>[{id:'maker',staffPersonId:'x'},{id:'reviewer',staffPersonId:'x'}]}},order,'t'),failed('BREACH_INDEPENDENT_REVIEW'));
 await assert.rejects(readBreachTermination({...db,storedFile:{findUnique:async()=>null}},order,'t'),failed('CANCELLATION_EVIDENCE_CHANGED'));
 await assert.rejects(readBreachTermination({...db,vehicleAssignment:{findMany:async()=>[{...a,vehicleId:'other'}]}},order,'t'),failed('BREACH_FACT_SOURCE_CHANGED'));
 await assert.rejects(readBreachTermination(db,legacy,'t'),failed('BREACH_R4_REQUIRED'));
});
test('settlement uses a fixed deposit label only for the frozen R4 claim',()=>{
 const view=(breachClaim:any)=>subscriptionSettlementView({kind:'CUSTOMER_BREACH',source:{amounts:{chargeAmount:6000000},breachClaim}});
 assert.match(view({basis:'R4_SIGNED_DEPOSIT'}).lineItems[0].description,/履约保证金扣收/);
 assert.match(view({}).lineItems[0].description,/严重违约违约金/);
});
