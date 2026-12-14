import {test} from 'node:test';
import assert from 'node:assert/strict';
import {drawUseEnd,flexBalance,flexMillis,flexRule,type FlexEvent} from '../src/luxury-blindbox/flex-policy';
import {advanceIntent,advancePayment,advanceSlot,orderFlexEvents} from '../src/luxury-blindbox/flex-advance-policy';
import {luxuryAppId} from '../src/business-scope/policy';

const start=Date.parse('2026-02-01T00:00:00Z');
const {day,period}=flexMillis,end=start+period;
const first:FlexEvent[]=[{kind:'PAY',billId:'first',at:start,sequence:1},{kind:'DELIVER',vin:'A',proof:'delivery-1',at:start}];
const returned:FlexEvent[]=[...first,{kind:'RETURN',proof:'return-1',at:end}];
const rotation={kind:'ROTATION' as const,proof:'return-1',allocationId:'order-2',from:end,until:end+period};
const source={appId:luxuryAppId,customerId:'mine',orderId:'order',contractId:'contract',packageHash:'a'.repeat(64),
 ruleVersionId:flexRule,reservationId:'pool',amountFen:4_512_300};
const make=(events=returned,at=end,choice:Parameters<typeof advanceSlot>[1]=rotation)=>{
 const balance=flexBalance(3,events,at);
 const slot=advanceSlot(balance,choice);
 return slot&&advanceIntent(source,slot);
};

test('specified vehicle and each direction of exchange have separate renewal proofs and actual custody boundaries',()=>{
 const out={...rotation,kind:'OUTBOUND' as const,until:end+3*day};
 const back={...rotation,kind:'RECOVERY' as const};
 const active={...rotation,kind:'DESIGNATED' as const,until:end+day};
 assert.equal(make(first,end-1,active),null);
 assert.equal(make(first,end,active)?.sequence,2);
 assert.equal(make(first,end+day,active),null);
 assert.equal(make(first,end,out),null);
 assert.equal(make(first,end,back),null);
 assert.equal(make(returned,end,active),null);
 assert.equal(make(returned,end,out)?.kind,'OUTBOUND');
 assert.equal(make(returned,end,back)?.kind,'RECOVERY');
 assert.notEqual(make(returned,end,out)?.sourceHash,make(returned,end,{...out,kind:'RECOVERY'})?.sourceHash);
 assert.equal(make(returned,end,{...out,from:end+1}),null);
 assert.equal(make(returned,end+3*day,out),null);
 const paused:FlexEvent[]=[...returned,{kind:'PAUSE',at:end,plannedAt:end,requestedAt:end-3*day,approval:'paused'}];
 assert.equal(make(paused,end+7*day,back),null);
 assert.equal(make(paused,end,active),null);
});

test('an R5 renewal needs exhausted prepaid use and a live continuation, never time alone',()=>{
 const offer=make()!;
 assert.equal(offer.sequence,2);
 assert.equal(offer.amountFen,source.amountFen);
 assert.equal(offer.from,end);
 assert.equal(make(first,end-1,null),null);
 assert.equal(make(first,end,null),null);
 assert.equal(make(first,end,rotation),null);
 assert.equal(make(returned,end,null),null);
 assert.equal(make(returned,end+period,rotation),null);
 assert.equal(make(returned,end,{...rotation,from:end+1}),null);
 assert.equal(make(returned,end+365*day,null),null);
 assert.deepEqual(make(returned,end+1),offer);
 assert.notEqual(make(returned,end,{...rotation,allocationId:'changed'})!.sourceHash,offer.sourceHash);
 assert.throws(()=>advanceIntent({...source,ruleVersionId:'BLIND_BOX_R4'},offer));
});

test('renewal never charges the handover gap or shifts contract expiry, and the next usage period starts on delivery',()=>{
 const legs=[{startAt:new Date(start),endAt:new Date(end)}];
 assert.equal(drawUseEnd(3,legs,new Date(end+day)),start+3*period+day);
 assert.equal(drawUseEnd(3,legs,new Date(start+364*day)),start+365*day);
 assert.equal(drawUseEnd(3,[],new Date(start)),start+3*period);
 assert.throws(()=>drawUseEnd(3,[{startAt:new Date(start),endAt:null}],new Date(end)));
 assert.throws(()=>drawUseEnd(3,legs,new Date(start+365*day)));
 assert.throws(()=>drawUseEnd(3,legs,new Date(end-1)));
});

test('paid balance, voluntary pause, paused 7 days and a new VIN have independent clocks',()=>{
 const events:FlexEvent[]=[...returned,{kind:'PAY',sequence:2,at:end,billId:'second'},
  {kind:'DELIVER',at:end,proof:'delivery-2',vin:'B'},{kind:'RETURN',proof:'return-2',at:end+10*day},
  {kind:'PAUSE',at:end+10*day,requestedAt:end+7*day,plannedAt:end+10*day,approval:'approved'}];
 assert.equal(make(events,end+10*day,rotation),null);
 assert.equal(make(events,end+18*day,null),null);
 events.push({kind:'DELIVER',at:end+25*day,vin:'B',proof:'delivery-3'});
 const next=end+45*day;
 const active={kind:'ACTIVE' as const,proof:'delivery-3',allocationId:'third',from:next,until:next+10*day};
 assert.equal(make(events,next-1,active),null);
 assert.equal(make(events,next,active)!.sequence,3);
 assert.equal(make(events,next+10*day,active),null);
 assert.equal(make([...events,{kind:'PAY',sequence:3,billId:'third',at:next}],next+1,active),null);
 const direct:FlexEvent[]=[...returned,{kind:'PAUSE',at:end,requestedAt:end-3*day,plannedAt:end,approval:'pause'}];
 const restart={...rotation,kind:'RESUME' as const,from:end+7*day};
 assert.equal(make(direct,end+7*day,rotation),null);
 assert.equal(make(direct,end+7*day-1,restart),null);
 assert.equal(make(direct,end+7*day,restart)!.sequence,2);
});

test('the second month cannot be charged twice, before its intent or to another order or app',()=>{
 const intent=make()!;
 const proof={...intent,billId:'next',requestedAt:new Date(end+10)};
 const bill={orderId:'order',customerId:'mine',type:'SUBSCRIPTION',amount:intent.amountFen,id:'next',sequence:2,
  status:'PAID',paidAmount:intent.amountFen,serviceStageId:null,luxurySegmentId:null};
 const payment={id:'channel',billId:bill.id,customerId:bill.customerId,payerOpenId:'self',merchantId:'merchant',appId:luxuryAppId,
  providerTransactionId:'verified',status:'SUCCEEDED',amount:bill.amount,succeededAt:new Date(end+11),reconciliationRequired:false,refunds:[]};
 const check=(p={},b={},s={})=>advancePayment({...proof,...s},{...bill,payments:[{...payment,...p}],...b},'self');
 assert.deepEqual(check(),{kind:'PAY',at:end+11,sequence:2,billId:'next'});
 for(const p of [{succeededAt:new Date(end+9)},{succeededAt:new Date(intent.until)},{providerTransactionId:''},{appId:'other'},
  {payerOpenId:'other'},{customerId:'else'},{reconciliationRequired:true},{refunds:[{status:'PENDING_APPROVAL'}]}])assert.equal(check(p),null);
 for(const b of [{type:'DEPOSIT'},{sequence:1},{status:'PENDING'},{paidAmount:0},{serviceStageId:'x'},
  {orderId:'other'},{payments:[payment,payment]}])assert.equal(check({},b),null);
 for(const s of [{sourceHash:'f'.repeat(64)},{contractId:'other'},{allocationId:'retired'},{sequence:3},
  {billId:'changed'},{amountFen:intent.amountFen+1}])assert.equal(check({},{},s),null);
});

test('disabling trade or checkout blocks new renewals without dropping a previously received callback',async()=>{
 const {guardAdvance,requestAdvance}=await import('../src/luxury-blindbox/flex-advance');
 const disabled=(e:any)=>e?.getStatus?.()===503&&e.getResponse().error.code==='DRAW_ADVANCE_DISABLED';
 const mismatch=(e:any)=>e?.getResponse?.()?.error?.code==='DRAW_ADVANCE_SOURCE';
 const old=[process.env.LUXURY_BLIND_BOX_TRANSACTIONS_ENABLED,process.env.LUXURY_BLIND_BOX_CHECKOUT_ENABLED];
 const gate=async(capture?:{at:Date})=>guardAdvance({} as never,{} as never,{} as never,new Date(),capture);
 try{
  for(const [trade,checkout] of [['false','true'],['true','false'],['false','false']]){
   process.env.LUXURY_BLIND_BOX_TRANSACTIONS_ENABLED=trade;
   process.env.LUXURY_BLIND_BOX_CHECKOUT_ENABLED=checkout;
   await assert.rejects(gate(),disabled);
   await assert.rejects(requestAdvance({} as never,'order',source,{}),disabled);
   await assert.rejects(gate({at:new Date()}),mismatch);
  }
  process.env.LUXURY_BLIND_BOX_TRANSACTIONS_ENABLED='true';
  process.env.LUXURY_BLIND_BOX_CHECKOUT_ENABLED='true';
  await assert.rejects(gate(),mismatch);
 }finally{
  for(const [i,k] of ['LUXURY_BLIND_BOX_TRANSACTIONS_ENABLED','LUXURY_BLIND_BOX_CHECKOUT_ENABLED'].entries()){
   if(old[i]===undefined)delete process.env[k];else process.env[k]=old[i];
  }
 }
});

test('same-instant handover sorts the return before the verified payment and next VIN delivery',()=>{
 const merged=orderFlexEvents([...returned,{kind:'DELIVER',vin:'B',proof:'delivery-2',at:end}],
   [{kind:'PAY',at:end,billId:'second',sequence:2}]);
 const status=flexBalance(3,merged,end+10*day);
 assert.equal(status.usedMs,40*day);
 assert.equal(status.totalLeftMs,50*day);
 assert.equal(status.paidLeftMs,20*day);
 assert.equal(status.continuousMs,40*day);
 assert.equal(status.rotationAt,end+period);
});
