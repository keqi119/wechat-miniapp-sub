import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createPointsLedger, applyPointsCommand, pointsLedgerView, type PointsLedger, type PointsCommand, type PointsFeeLine} from '../src/luxury-points/ledger';

const start=Date.parse('2026-12-10T10:00:00+08:00');
const line=(id:string,amountFen=1000000,feeKind:PointsFeeLine['feeKind']='SUBSCRIPTION_RENT',product:PointsFeeLine['product']='MAINCAR'):PointsFeeLine=>({id,orderId:'order-'+id,product,feeKind,amountFen});
const settle=(id:string,amountFen=1000000,feeKind:PointsFeeLine['feeKind']='SUBSCRIPTION_RENT',product:PointsFeeLine['product']='MAINCAR'):PointsCommand=>({kind:'SETTLE',customerId:'customer',sourceType:'PAYMENT',sourceId:'payment-'+id,line:line(id,amountFen,feeKind,product),amountFen});
function apply(state:PointsLedger,command:PointsCommand,at=start){return applyPointsCommand(state,command,{expectedRevision:state.revision,at});}
function refund(state:PointsLedger,id:string,amountFen:number,refundId='refund-'+id,at=start){return apply(state,{kind:'REFUND',customerId:'customer',refundId,lineId:id,sourceType:'PAYMENT',sourceId:'payment-'+id,amountFen},at);}

test('net eligible consumption spans maincar and blind-box orders, with one shared remainder',()=>{
  let state=createPointsLedger('customer');
  state=apply(state,settle('a',600000)).state;
  assert.equal(pointsLedgerView(state,start).availablePoints,0);
  state=apply(state,settle('b',400000,'SUBSCRIPTION_RENT','BLIND_BOX')).state;
  const view=pointsLedgerView(state,start);
  assert.equal(view.availablePoints,1);assert.equal(view.netConsumptionFen,1000000);assert.equal(view.progressFen,0);
  state=apply(state,settle('c',80000,'SWAP_SERVICE')).state;
  assert.equal(pointsLedgerView(state,start).progressFen,80000);
});

test('mixed payment fee lines count rent, upgrades, designation and service but exclude deposit and charges',()=>{
  let state=createPointsLedger('customer');
  for(const feeKind of ['SUBSCRIPTION_RENT','MAINCAR_SCENE_UPGRADE','BLIND_BOX_DESIGNATION','SWAP_SERVICE','DEPOSIT','TRANSPORT','PENALTY','COMPENSATION','UNUSED_MINIMUM_RENT'] as const){
    state=apply(state,{...settle(feeKind,100000,feeKind),sourceId:'mixed-payment'} as PointsCommand).state;
  }
  assert.equal(pointsLedgerView(state,start).netConsumptionFen,400000);
  assert.equal(pointsLedgerView(state,start).availablePoints,0);
});

test('paid R4 retention earns points, including net refund reversals; the 999 overstay liability earns none', () => {
  let state = apply(createPointsLedger('customer'), settle('use', 1000000, 'BLIND_BOX_RETENTION_RENT', 'BLIND_BOX')).state;
  state = apply(state, settle('late', 1000000, 'BLIND_BOX_ROTATION_OVERDUE', 'BLIND_BOX')).state;
  assert.equal(pointsLedgerView(state, start).availablePoints, 1);
  state = refund(state, 'use', 1).state;
  assert.equal(pointsLedgerView(state, start).availablePoints, 0);
  assert.equal(state.netConsumptionFen, 999999);
  assert.throws(() => apply(state, settle('legacy-maincar', 1000000, 'BLIND_BOX_RETENTION_RENT', 'MAINCAR')));
});

test('cash plus verified deposit application cannot credit a fee line twice or beyond its settled capacity',()=>{
  let state=createPointsLedger('customer');
  const receipt={...settle('a',600000),line:line('a',1000000)} as PointsCommand;
  state=apply(state,receipt).state;
  const offset:PointsCommand={kind:'SETTLE',customerId:'customer',sourceType:'DEPOSIT_OFFSET',sourceId:'offset-a',line:line('a'),amountFen:400000,actualUseEvidenceId:'handover-a'};
  state=apply(state,offset).state;
  assert.equal(pointsLedgerView(state,start).availablePoints,1);
  assert.equal(apply(state,offset,start+1000).replayed,true);
  assert.throws(()=>apply(state,{...offset,sourceId:'offset-again',amountFen:1}));
  assert.throws(()=>apply(createPointsLedger('customer'),{...offset,actualUseEvidenceId:undefined}));
  const unused=apply(createPointsLedger('customer'),{...offset,line:line('unused',400000,'UNUSED_MINIMUM_RENT'),actualUseEvidenceId:undefined}).state;
  assert.equal(pointsLedgerView(unused,start).netConsumptionFen,0);
});

test('settlement retry returns original outcome and changed retry, customer or stale revision is rejected',()=>{
  const original=createPointsLedger('customer'),command=settle('a');
  const first=apply(original,command);assert.equal(original.revision,0);
  assert.equal(applyPointsCommand(first.state,command,{expectedRevision:0,at:start+100}).replayed,true);
  assert.throws(()=>apply(first.state,{...command,amountFen:999999} as PointsCommand));
  assert.throws(()=>apply(first.state,{...settle('b'),customerId:'other'} as PointsCommand));
  assert.throws(()=>applyPointsCommand(first.state,settle('b'),{expectedRevision:0,at:start}));
});

test('refunds are bounded by the original settled source and do not double count events',()=>{
  let state=apply(createPointsLedger('customer'),settle('a')).state;
  const first=refund(state,'a',1);state=first.state;
  assert.equal(pointsLedgerView(state,start).availablePoints,0);
  assert.equal(pointsLedgerView(state,start).progressFen,999999);
  assert.equal(refund(state,'a',1).replayed,true);
  assert.throws(()=>refund(state,'a',2));
  assert.throws(()=>refund(state,'a',1000000,'excess'));
  assert.throws(()=>refund(state,'foreign',1));
  state=refund(state,'a',999999,'remaining').state;
  assert.equal(pointsLedgerView(state,start).netConsumptionFen,0);
});

test('spent-point refunds create debt; future earnings offset debt before becoming redeemable',()=>{
  let state=apply(createPointsLedger('customer'),settle('a')).state;
  state=apply(state,{kind:'REDEEM',customerId:'customer',allocationId:'box-a',orderId:'order-a'}).state;
  state=refund(state,'a',1000000).state;
  assert.equal(pointsLedgerView(state,start).pendingReversalPoints,1);
  assert.equal(pointsLedgerView(state,start).availablePoints,0);
  const credit=apply(state,settle('b',2000000));state=credit.state;
  assert.equal(pointsLedgerView(state,start).pendingReversalPoints,0);
  assert.equal(pointsLedgerView(state,start).availablePoints,1);
  assert.ok(credit.events.some(e=>e.kind==='DEBT_OFFSET'&&e.points===1));
  state=refund(state,'b',2000000).state;
  assert.equal(pointsLedgerView(state,start).availablePoints,0);
  assert.equal(pointsLedgerView(state,start).pendingReversalPoints,1);
});

test('redraw deducts earliest-expiring points once and a second device cannot spend the same balance',()=>{
  let state=apply(createPointsLedger('customer'),settle('a')).state;
  state=apply(state,settle('b'),start+86400000).state;
  const command:PointsCommand={kind:'REDEEM',customerId:'customer',allocationId:'box-a',orderId:'order-a'};
  const first=apply(state,command,start+86400000);state=first.state;
  assert.equal(state.grants[0].availablePoints,0);assert.equal(state.grants[1].availablePoints,1);
  assert.equal(apply(state,command,start+86400001).replayed,true);
  assert.throws(()=>applyPointsCommand(state,{...command,allocationId:'box-b'},{expectedRevision:1,at:start+86400001}));
  state=apply(state,{...command,allocationId:'box-b'},start+86400001).state;
  assert.throws(()=>apply(state,{...command,allocationId:'box-c'},start+86400001));
});

test('twelve-month expiry follows Beijing calendar and the exact instant; expired points cannot redraw',()=>{
  const leap=Date.parse('2028-02-29T23:30:00+08:00'),expiry=Date.parse('2029-02-28T23:30:00+08:00');
  const state=apply(createPointsLedger('customer'),settle('a'),leap).state;
  assert.equal(state.grants[0].expiresAt,expiry);
  assert.equal(pointsLedgerView(state,expiry-1).availablePoints,1);
  assert.deepEqual(pointsLedgerView(state,expiry-1).expiring,[{expiresAt:expiry,points:1}]);
  assert.equal(pointsLedgerView(state,expiry).availablePoints,0);
  assert.equal(pointsLedgerView(state,expiry).expiredUnpostedPoints,1);
  assert.throws(()=>apply(state,{kind:'REDEEM',customerId:'customer',allocationId:'expired',orderId:'order-a'},expiry));
  const posted=apply(state,{kind:'EXPIRE',customerId:'customer',runId:'expiry-run'},expiry);
  assert.ok(posted.events.some(e=>e.kind==='EXPIRE'&&e.points===1));
  assert.equal(pointsLedgerView(posted.state,expiry).expiredUnpostedPoints,0);
});

test('refunding an expired but unused grant creates no spent-point debt and expiry never resets spending progress',()=>{
  const expiry=Date.parse('2027-12-10T10:00:00+08:00');
  let state=apply(createPointsLedger('customer'),settle('a')).state;
  state=refund(state,'a',1000000,'expired-refund',expiry).state;
  assert.equal(pointsLedgerView(state,expiry).pendingReversalPoints,0);
  assert.equal(pointsLedgerView(state,expiry).availablePoints,0);
  let expired=apply(createPointsLedger('customer'),settle('b')).state;
  expired=apply(expired,{kind:'EXPIRE',customerId:'customer',runId:'expiry'},expiry).state;
  expired=apply(expired,settle('c',500000),expiry).state;
  assert.equal(pointsLedgerView(expired,expiry).availablePoints,0);
  assert.equal(pointsLedgerView(expired,expiry).progressFen,500000);
});

test('partial source refund permits a later true repayment without crediting more than the line balance',()=>{
  let state=apply(createPointsLedger('customer'),settle('a')).state;
  state=refund(state,'a',500000).state;
  state=apply(state,{...settle('a',500000),sourceId:'new-payment',line:line('a')} as PointsCommand).state;
  assert.equal(pointsLedgerView(state,start).netConsumptionFen,1000000);
  assert.equal(pointsLedgerView(state,start).availablePoints,1);
  assert.throws(()=>apply(state,{...settle('a',1),sourceId:'excess-payment',line:line('a')} as PointsCommand));
});

test('audit effects retain the original settlement and redraw order without reconstructing command hashes',()=>{
  const first=apply(createPointsLedger('customer'),settle('a'));
  const sourceKey=JSON.stringify(['PAYMENT','payment-a','a']);
  assert.equal(first.events.find(e=>e.kind==='SETTLEMENT')?.settlementKey,sourceKey);
  const redraw=apply(first.state,{kind:'REDEEM',customerId:'customer',allocationId:'box-a',orderId:'order-a'});
  assert.equal(redraw.events.find(e=>e.kind==='REDEEM')?.orderId,'order-a');
  assert.equal(redraw.events.find(e=>e.kind==='REDEEM')?.allocationId,'box-a');
  const returned=refund(redraw.state,'a',1);
  assert.equal(returned.events.find(e=>e.kind==='REFUND')?.settlementKey,sourceKey);
  assert.equal(returned.events.find(e=>e.kind==='REFUND')?.refundId,'refund-a');
});

test('redraw audit binds the immutable draw and refuses reuse by a different draw of the same allocation', () => {
  const state = apply(createPointsLedger('customer'), settle('a')).state;
  const command = {kind: 'REDEEM', customerId: 'customer', allocationId: 'allocation-a', orderId: 'order-a', drawId: 'draw-a'} as const;
  const first = apply(state, command);
  assert.equal(first.events.find(e => e.kind === 'REDEEM')?.drawId, 'draw-a');
  assert.equal(apply(first.state, command).replayed, true);
  assert.throws(() => apply(first.state, {...command, drawId: 'draw-b'}), /IDEMPOTENCY_CONFLICT/);
});
