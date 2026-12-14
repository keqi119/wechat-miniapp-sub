import {test} from 'node:test';
import assert from 'node:assert/strict';
import {luxuryAppId} from '../src/business-scope/policy';
import {flexRule} from '../src/luxury-blindbox/flex-policy';
import {blindBoxR4RuleVersion} from '../src/luxury-blindbox/r4-documents';
import {blindBoxInitialRentEligible} from '../src/luxury-points/blindbox-rent';
import {recordBlindBoxReceiptPoints, recordLuxuryPointsRefund} from '../src/luxury-points/financial-sources';
import {applyPointsCommand, createPointsLedger, pointsLedgerView} from '../src/luxury-points/ledger';

const effectiveAt = new Date('2026-12-12T01:00:00Z');
const paidAt = new Date(+effectiveAt + 60_000);
const expiresAt = new Date(+paidAt + 60_000);
const signed = {customerId:'customer', orderId:'order', appId:luxuryAppId, effectiveAt,
  ruleVersionId:blindBoxR4RuleVersion, packageHash:'a'.repeat(64)};
const reservation = {...signed, status:'HELD' as const, expiresAt, segmentMonths:2,
  packageSnapshot:{monthlyFen:4381200, depositFen:8762400}};
const payment = {id:'p', customerId:'customer', billId:'bill', appId:luxuryAppId, merchantId:'merchant',
  payerOpenId:'identity', providerTransactionId:'transaction', succeededAt:paidAt, amount:4381200,
  status:'SUCCEEDED', reconciliationRequired:false};
const bill = {id:'bill', type:'SUBSCRIPTION', sequence:2, orderId:'order', customerId:'customer',
  serviceStageId:null, luxurySegmentId:null, amount:4381200, paidAmount:4381200, status:'PAID', payments:[payment]};

test('R4 accrues only the exact paid service months of the signed initial reservation', () => {
  const qualifies = (change = {}) => blindBoxInitialRentEligible(signed, reservation, {...bill, ...change}, 'identity');
  assert.equal(qualifies(), true);
  assert.equal(qualifies({sequence:1}), true);
  for (const change of [{type:'DEPOSIT',sequence:0,amount:8762400},{sequence:3},{sequence:0},{amount:3523400},
    {customerId:'other'},{orderId:'other'},{serviceStageId:'addon'},{luxurySegmentId:'maincar'},
    {type:'UNUSED_MINIMUM_RENT'},{type:'BLIND_BOX_ROTATION_OVERDUE'},{type:'LUXURY_SCENE'},
    {status:'PENDING'},{paidAmount:0},{payments:[]}]) assert.equal(qualifies(change), false);
  for (const change of [{appId:'other'},{ruleVersionId:'BLIND_BOX_V1_9'},{packageHash:'0'.repeat(64)},
    {customerId:'other'},{orderId:'other'},{status:'EXPIRED'}]) {
    assert.equal(blindBoxInitialRentEligible(signed, {...reservation,...change}, bill, 'identity'), false);
  }
});

test('R5: the first settled month qualifies once, later months cannot borrow the initial reservation', () => {
  const contract = {...signed, ruleVersionId:flexRule};
  const pkg = {...reservation.packageSnapshot, ruleVersionId:flexRule};
  const held = {...reservation,ruleVersionId:flexRule,packageSnapshot:pkg,segmentMonths:12};
  const first = {...bill,sequence:1};
  assert.equal(blindBoxInitialRentEligible(contract, held, first,'identity'), true);
  assert.equal(blindBoxInitialRentEligible(contract, {...held,status:'PROMOTED'},first,'identity'),true);
  for(const b of [bill, {...first,type:'DEPOSIT'}, {...first,payments:[payment,payment]},
    {...first,payments:[{...payment,appId:'other'}]}]){
    assert.equal(blindBoxInitialRentEligible(contract,held,b,'identity'),false);
  }
  for(const altered of [{...held,packageSnapshot:reservation.packageSnapshot},
    {...held,packageSnapshot:{...pkg,ruleVersionId:blindBoxR4RuleVersion}}, {...held,ruleVersionId:blindBoxR4RuleVersion},
    {...held,segmentMonths:2}]){
    assert.equal(blindBoxInitialRentEligible(contract,altered,first,'identity'), false);
  }
  assert.equal(blindBoxInitialRentEligible(signed,{...reservation,packageSnapshot:pkg},first,'identity'),false);
});

test('wrong payer, unverified funds and money outside the signed reservation cannot earn points', () => {
  for (const change of [{merchantId:null},{payerOpenId:'someone else'},{appId:null},{providerTransactionId:''},
    {status:'FAILED'},{customerId:'other'},{billId:'other'},{amount:100},{reconciliationRequired:true},
    {succeededAt:new Date(+effectiveAt-1)},{succeededAt:expiresAt}]) {
    const altered = {...bill,payments:[{...payment,...change}]};
    assert.equal(blindBoxInitialRentEligible(signed,reservation,altered,'identity'),false);
  }
});

test('only new enabled rental receipts trigger posting; a failed ledger write leaves cash intact for review',async t=>{
  const old=process.env.LUXURY_POINTS_ACCRUAL_ENABLED;
  t.after(()=>{if(old===undefined)delete process.env.LUXURY_POINTS_ACCRUAL_ENABLED;else process.env.LUXURY_POINTS_ACCRUAL_ENABLED=old;});
  const reviews:any[]=[];
  const tx:any={
    $executeRaw: async()=>0,
    bill:{findUnique:async()=>{throw new Error('synthetic projection unavailable');}},
    auditLog:{create:async({data}:any)=>reviews.push(data),findFirst:async()=>null},
  };
  process.env.LUXURY_POINTS_ACCRUAL_ENABLED='false';
  await recordBlindBoxReceiptPoints(tx,bill,paidAt);
  process.env.LUXURY_POINTS_ACCRUAL_ENABLED='true';
  await recordBlindBoxReceiptPoints(tx,{...bill,type:'DEPOSIT'},paidAt);
  await recordBlindBoxReceiptPoints(tx,{...bill,type:'BLIND_BOX_ROTATION_OVERDUE'},paidAt);
  assert.equal(reviews.length,0);
  await recordBlindBoxReceiptPoints(tx,bill,paidAt);
  assert.equal(reviews.length,1);
  assert.equal(reviews[0].action,'LUXURY_POINTS_SOURCE_REVIEW');
  assert.equal(reviews[0].resourceId,bill.id);
});

for (const [type,feeKind] of [['SUBSCRIPTION','SUBSCRIPTION_RENT'],['BLIND_BOX_RETENTION_RENT','BLIND_BOX_RETENTION_RENT']] as const) {
  test('refund follows the original '+type+' payment and order once, without reopening accrual',async()=>{
    const line={id:'bill:'+feeKind,feeKind,product:'BLIND_BOX' as const,amountFen:payment.amount,orderId:bill.orderId};
    let state=applyPointsCommand(createPointsLedger('customer'),{kind:'SETTLE',customerId:'customer',line,
      amountFen:payment.amount,sourceType:'PAYMENT',sourceId:payment.id},{expectedRevision:0,at:+paidAt}).state;
    const posted:any[]=[];
    const source={...bill,type,orderId:'another-order',order:{customerId:'customer',originAppId:luxuryAppId,businessKind:'LUXURY_BLIND_BOX'}};
    const refund={id:'refund',customerId:'customer',status:'SUCCEEDED',providerRefundId:'channel-refund',
      paymentId:payment.id,amount:500_000,succeededAt:expiresAt,payment:{...payment,bill:source}};
    const tx:any={
      $queryRaw:async()=>[],refund:{findUnique:async()=>refund},
      luxuryPointsAccount:{findUnique:async()=>({state,revision:state.revision,customerId:state.customerId}),
        updateMany:async({data}:any)=>{state=data.state;return {count:1};}},
      luxuryPointsJournal:{findMany:async()=>posted,findUnique:async()=>null,create:async({data}:any)=>posted.push(data)},
      auditLog:{create:async()=>{},findFirst:async()=>null},
    };
    await recordLuxuryPointsRefund(tx,refund.id,expiresAt);
    assert.equal(state.netConsumptionFen,payment.amount);
    source.orderId=bill.orderId;
    await recordLuxuryPointsRefund(tx,refund.id,expiresAt);
    await recordLuxuryPointsRefund(tx,refund.id,expiresAt);
    assert.equal(posted.length,1);
    assert.equal(state.netConsumptionFen,payment.amount-refund.amount);
    assert.equal(pointsLedgerView({...state,appliedCommands:[],events:[]},+expiresAt).availablePoints,3);
  });
}
