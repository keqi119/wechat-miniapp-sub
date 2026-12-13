import assert from 'node:assert/strict';
import {test} from 'node:test';
import {sceneParticipation,sceneIncome} from '../src/partners/rent-scene-policy';
import {sceneDailyRentPrice} from '../src/luxury-scenarios/pricing';

const hour=3600000,day=24*hour,t0=Date.parse('2026-11-01T01:00:00Z');
const term={mode:'REVENUE_SHARE',vehicleId:'car',vin:'vin',partnerRateBps:7600,sceneDifference:'ACTUAL_VIN',
 rounding:'LARGEST_REMAINDER',excessMileage:'EXCLUDE'};
const d={id:'a',ownerId:'o',orderId:'order',vehicleId:'car',vin:'vin',agreementVersionId:'v',source:'SCENE',digest:'a'.repeat(64),
 mode:'REVENUE_SHARE',partnerRateBps:7600,startAt:t0,endAt:t0+7*day};
const bill={kind:'SCENE',billId:'b',quoteId:'q',quoteHash:'c'.repeat(64),assignmentId:'a',
 serviceFen:80000,transportFen:75000,dailyUpgradeFen:200000,days:7,upgradeFen:1400000,grossFen:1555000};
const early={chargedDays:3,serviceFeeFen:80000,upgradeFen:600000,transportFen:22500,totalFen:702500,reductionAmount:852500};
const get=(b:any=bill,drive:any=d,agreement:any=term,decision?:any)=>sceneIncome(drive,agreement,b,decision);

test('主驾场景只按原签场景费范围归属实车，不采用超里程、现车或抽卡指定费规则',()=>{
 const classify=(patch:any={},reason='CUSTOMER_SCENE')=>sceneParticipation(d as any,{...term,...patch} as any,reason);
 assert.equal(classify(),'INCLUDED');
 assert.equal(classify({sceneDifference:'EXCLUDE',excessMileage:'ACTUAL_VIN'}),'EXCLUDED');
 assert.equal(classify({sceneDifference:'AS_SIGNED'}),'MANUAL');
 assert.equal(classify({rounding:'AS_SIGNED'}),'MANUAL');
 assert.equal(classify({},'PROVIDER_REPLACEMENT'),'PROVIDER');
 for(const patch of [{mode:'FIXED_RENT'},{vehicleId:'other'},{partnerRateBps:7000},{vin:'other'},{sceneDifference:undefined}])
  assert.throws(()=>classify(patch));
 assert.throws(()=>get(bill,{...d,source:'DESIGNATED'}));assert.throws(()=>get(bill,d,{...term,sceneDifference:'EXCLUDE'}));
 assert.throws(()=>classify({},'OTHER'));
});
test('已核报价 6 万换用减 3 万主驾，7 天补差才参与分成，服务与运输单列',()=>{
 const x=get();assert.equal(sceneDailyRentPrice(6000000)-3000000/30,x.dailyUpgradeFen);
 assert.equal(x.chargedDays,7);assert.equal(x.basisFen,1400000);assert.equal(x.partnerFen,1064000);
 assert.equal(x.platformFen,336000);assert.equal(x.serviceFen,80000);assert.equal(x.transportFen,75000);
 assert.equal(x.reductionFen,0);assert.equal(x.adjustedTransportFen,75000);
 assert.equal(x.grossFen,x.basisFen+x.serviceFen+x.adjustedTransportFen);
});
test('提前交还按已复核净额拆分，不把运输核减重复冲回租金',()=>{
 const x=get(bill,{...d,endAt:t0+2*day},term,early);
 assert.equal(x.chargedDays,3);assert.equal(x.reductionFen,800000);assert.equal(x.basisFen,600000);
 assert.equal(x.partnerFen,456000);assert.equal(x.platformFen,144000);
 assert.equal(x.adjustedTransportFen,22500);assert.equal(x.totalReductionFen,852500);
 assert.equal(x.grossFen-x.totalReductionFen,x.basisFen+x.serviceFen+x.adjustedTransportFen);
 for(const bad of [{chargedDays:2},{serviceFeeFen:0},{totalFen:702501},{transportFen:80000},{upgradeFen:590000},{reductionAmount:0}])
  assert.throws(()=>get(bill,{...d,endAt:t0+day},term,{...early,...bad}));
 assert.throws(()=>get(bill,{...d,endAt:t0+3*day+1},term,early));
});
test('独立签署的延期只取延期间补差，分成尾分与原价核对，零差额不造收入',()=>{
 const ext={...bill,kind:'EXTENSION',days:2,grossFen:20346,upgradeFen:20346,dailyUpgradeFen:10173,transportFen:0,serviceFen:0};
 const x=get(ext,{...d,partnerRateBps:2500},{...term,partnerRateBps:2500});
 assert.equal(x.partnerFen,5087);assert.equal(x.platformFen,15259);
 assert.throws(()=>get({...ext,serviceFen:80000,grossFen:100346}));
 assert.throws(()=>get(ext,d,term,early));
 const zero=get({...bill,upgradeFen:0,dailyUpgradeFen:0,grossFen:155000});
 assert.equal(zero.basisFen+zero.partnerFen+zero.platformFen,0);
 const full=get(bill,{...d,partnerRateBps:10000},{...term,partnerRateBps:10000});assert.equal(full.platformFen,0);
 for(const bad of [{days:2},{grossFen:1554999},{assignmentId:'b'},{transportFen:-1},{kind:'RETENTION'},{serviceFen:0},
  {upgradeFen:1399999},{quoteId:''},{dailyUpgradeFen:100.5},{days:8.5}])assert.throws(()=>get({...bill,...bad}));
});

import {canonicalHash} from '../src/customers/types';
import {sceneFunds} from '../src/partners/rent-scene-funds';

function finance(){
 const received=new Date(t0-2*day),confirmedAt=new Date(t0+3*day);
 const scope={orderId:'order',customerId:'client'},r={id:'r',...scope,reason:'SCENE_EARLY_RETURN',amount:852500,billId:'b',
  segmentId:'segment',confirmedAt,source:null as any,sourceHash:''};
 const refs={settlementId:'decision',settlementHash:'e'.repeat(64),physicalHash:'d'.repeat(64)};
 r.source={...scope,segmentId:'segment',segmentSnapshotHash:'f'.repeat(64),billId:'b',amount:r.amount,reason:r.reason,refs};
 r.sourceHash=canonicalHash(r.source);
 const payment={id:'pay',customerId:'client',billId:'b',succeededAt:received,providerTransactionId:'ref',
  status:'SUCCEEDED',amount:1555000,allocations:[],refunds:[] as any[],reconciliationRequired:false};
 const source={originalPaymentAmount:payment.amount,paymentId:payment.id,billId:'b',reductionId:r.id,reductionHash:r.sourceHash,
  refs:{segmentId:'segment',baselineRefundIds:[]}};
 const key=canonicalHash({reductionId:r.id,paymentId:payment.id});
 const debt={id:'debt',...scope,sourceKind:'SEGMENT_REDUCTION',paymentId:payment.id,amount:r.amount,sourceId:r.id,source,
  sourceKey:key,debtKey:key,amountConfirmedAt:confirmedAt,sourceHash:canonicalHash(source),refunds:[] as any[]};
 const booked={...scope,id:'b',type:'LUXURY_SCENE',status:'PAID',scenarioId:'booking',scenarioQuoteId:'q',amount:1555000,
  paidAmount:1555000,luxurySegmentId:'segment',adjustments:[],credits:[],payments:[payment],depositApplications:[],segmentReductions:[r]};
 const decision={...refs,segmentSnapshotHash:r.source.segmentSnapshotHash,confirmedAt};
 const facts={...d,customerId:'client',segmentId:'segment',endAt:t0+2*day};
 const line=get(bill,facts,term,early);
 const read=()=>sceneFunds(booked as any,[debt] as any,facts as any,line,decision,new Date(t0+5*day));
 return {debt,r,booked,payment,decision,read};
}

test('提前交还对应的核减债务与原支付可相互核对，退款执行前后不重复冲减',()=>{
 const {payment,booked,read,debt}=finance();
 const pinned=read();assert.ok(pinned);assert.equal(pinned.payments[0].amountFen,1555000);
 assert.equal(pinned.obligations[0].amountFen,852500);
 const refund={id:'refund',paymentId:'pay',customerId:'client',status:'SUCCEEDED',succeededAt:new Date(t0+4*day),
  amount:852500,providerRefundId:'receipt',obligationId:'debt'};
 payment.refunds.push(refund);debt.refunds.push(refund);booked.paidAmount-=refund.amount;
 assert.deepEqual(read(),pinned);
 refund.amount++;booked.paidAmount--;assert.equal(read(),null);
});
test('待核支付、跨单核减、重复支付和无法定位的退款不得形成可分成补差',()=>{
 for(const mutate of [
  ({payment}:any)=>payment.reconciliationRequired=true,({booked}:any)=>booked.paidAmount--,
  ({payment}:any)=>payment.customerId='other',({payment}:any)=>payment.succeededAt=new Date(t0+day),
  ({booked}:any)=>booked.payments.push(booked.payments[0]),({debt}:any)=>debt.sourceKey='old',
  ({debt}:any)=>debt.amount--,({r}:any)=>r.source.amount--,({decision}:any)=>decision.physicalHash='fake',
  ({booked}:any)=>booked.adjustments.push({amount:1}),({booked}:any)=>booked.credits.push({amount:2}),
  ({payment}:any)=>payment.refunds.push({id:'unknown',status:'PENDING_APPROVAL',amount:1,customerId:'client',paymentId:'pay'}),
 ]){
  const f=finance();mutate(f);assert.equal(f.read(),null);
 }
});
