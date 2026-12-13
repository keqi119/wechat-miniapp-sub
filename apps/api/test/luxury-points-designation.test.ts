import assert from 'node:assert/strict';
import {test} from 'node:test';
import {applyPointsCommand,createPointsLedger,pointsLedgerView,type PointsCommand,type PointsLedger} from '../src/luxury-points/ledger';
import {designationConsumption,designationCashReturn} from '../src/luxury-points/designation-projection';

const at=Date.parse('2027-01-14T02:00:00Z');
const receipt={customerId:'customer',orderId:'order',paymentId:'payment',billId:'bill',amountFen:788750,lines:[
 {key:'rent',amountFen:699300},{key:'service',amountFen:80000},{key:'transport',amountFen:9450}]};
const split=[{key:'rent',deltaFen:399600},{key:'service',deltaFen:0},{key:'transport',deltaFen:5250}];
function run(s:PointsLedger,commands:PointsCommand[]){
 for(const c of commands)s=applyPointsCommand(s,c,{at,expectedRevision:s.revision}).state;
 return s;
}
function opening(){
 return run(createPointsLedger(receipt.customerId),[{kind:'SETTLE',customerId:receipt.customerId,sourceType:'PAYMENT',sourceId:'another',
  amountFen:250000,line:{orderId:'earlier',id:'earlier-line',product:'MAINCAR',feeKind:'SUBSCRIPTION_RENT',amountFen:250000}}]);
}
test('actual designation rent and one service fee combine with main-car consumption and exclude transport',()=>{
 const c=designationConsumption(receipt),s=run(opening(),c);
 assert.deepEqual(c.map(v=>v.kind==='SETTLE'?v.line.feeKind:''),['BLIND_BOX_DESIGNATION','SWAP_SERVICE','TRANSPORT']);
 assert.equal(s.netConsumptionFen,1029300);
 assert.equal(pointsLedgerView(s,at).availablePoints,1);
 assert.equal(pointsLedgerView(s,at).progressFen,29300);
 assert.equal(run(s,c).revision,s.revision);
 const inside={...receipt,amountFen:779300,lines:receipt.lines.slice(0,2)};
 assert.equal(run(opening(),designationConsumption(inside)).netConsumptionFen,s.netConsumptionFen);
});
test('actual mixed refunds reverse the exact eligible portion, even after redraw, once per source',()=>{
 const s=run(opening(),designationConsumption(receipt));
 const spent=run(s,[{kind:'REDEEM',customerId:'customer',allocationId:'allocation',orderId:'order',drawId:'draw'}]);
 const refunds=designationCashReturn(receipt,split,404850,'refund');
 assert.equal(refunds.length,2);
 const adjusted=run(spent,refunds);
 assert.equal(adjusted.netConsumptionFen,629700);
 assert.equal(adjusted.pendingReversalPoints,1);
 assert.equal(pointsLedgerView(adjusted,at).availablePoints,0);
 assert.equal(run(adjusted,refunds).revision,adjusted.revision);
 assert.equal(pointsLedgerView(run(s,refunds),at).availablePoints,0);
});
test('a transport-only refund leaves progress intact and one-line partial receipts use actual amount',()=>{
 const ledger=run(opening(),designationConsumption(receipt));
 const lines=split.map(l=>l.key==='rent'?{...l,deltaFen:0}:l);
 const r=designationCashReturn(receipt,lines,225,'first');
 assert.equal(r.length,1);assert.ok(r[0].kind==='REFUND'&&r[0].amountFen===225);
 const next=run(ledger,r);
 assert.equal(next.netConsumptionFen,ledger.netConsumptionFen);
 assert.equal(pointsLedgerView(next,at).availablePoints,1);
});
test('unverified mixed partial refunds and invalid, duplicate or missing lines are never guessed',()=>{
 for(const l of [[...receipt.lines,{key:'service',amountFen:80000}],[receipt.lines[0]],receipt.lines.slice(1),
  [{key:'unknown',amountFen:699300},...receipt.lines.slice(1)],[{key:'rent',amountFen:500},...receipt.lines.slice(1)]]){
  assert.throws(()=>designationConsumption({...receipt,amountFen:l.reduce((n,v)=>n+v.amountFen,0),lines:l}));
 }
 for(const changes of [split.slice(0,1),[split[2],split[1],split[0]],[...split,{key:'rent',deltaFen:0}],
  [split[0],{key:'service',deltaFen:-1},split[2]]])assert.throws(()=>designationCashReturn(receipt,changes,404850,'refund'));
 assert.throws(()=>designationCashReturn(receipt,split,404849,'refund'));
 assert.throws(()=>designationCashReturn(receipt,split,404851,'refund'));
});
