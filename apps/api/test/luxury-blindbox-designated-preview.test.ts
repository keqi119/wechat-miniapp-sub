import 'reflect-metadata';
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {LuxuryBlindBoxRotationQuoteController} from '../src/luxury-blindbox/rotation-quote-controller';
import {designatedOptionsQuery,designatedPreviewQuery,designatedAvailability,designatedPreview,designatedDeadline,type DesignatedSource} from '../src/luxury-blindbox/designated-preview';
import type {StockVehicle} from '../src/luxury-blindbox/candidates';

import {returnWindow} from '../src/luxury-blindbox/designation-recovery-policy';
const day=86_400_000,delivery=Date.parse('2026-12-01T04:00:00Z'),now=new Date(delivery+day);

test('the actual return slot cannot outlive a signed pause or the current right to use the car',()=>{
 const due=new Date(delivery+5*day),segmentEnd=new Date(delivery+60*day),pause=delivery+8*day;
 assert.equal(+returnWindow(due,segmentEnd,null,pause).endsAt,pause);
 assert.equal(+returnWindow(due,segmentEnd,new Date(pause-60_000),pause).startsAt,pause-60_000);
 assert.throws(()=>returnWindow(due,segmentEnd,new Date(pause),pause));
 assert.equal(+returnWindow(due,new Date(pause-1),null,pause).endsAt,pause-1);
 assert.equal(+returnWindow(due,segmentEnd,null).endsAt,+due+30*day);
});

const request={startsAt:'2026-12-03T12:00:00+08:00',days:'7'};
const window=designatedOptionsQuery.parse(request);
const source:DesignatedSource={
 orderId:'order',contractId:'contract',customerId:'customer',ownerId:'owner',custodyId:'custody',vehicleId:'A',
 originalModelId:'a',assignmentId:'assignment',deliveryHandoverId:'delivery',segmentId:'reservation',packageHash:'f'.repeat(64),
 deliveredAt:new Date(delivery),segmentEndAt:new Date(delivery+60*day),rotationDeadline:new Date(delivery+30*day),
 designatedScope:[{modelId:'b',label:'跨包车型',year:2020},{modelId:'c',label:'同包车型',year:2022}],
 scope:[{key:'original',label:'原车型',years:[{modelId:'a',year:2018},{modelId:'a2',year:2022}]},
  {key:'alternative',label:'原包其他车型',years:[{modelId:'c',year:2022}]}],
};
const car=(id:string,modelId:string,lessorId='owner'):StockVehicle=>({
 id,modelId,lessorId,lessorName:'合成出租方',agreementVersionId:'contract-'+id,agreementHash:'a'.repeat(64)
});
const target=car('B','b','different'),alternative=car('C','c'),preferred=car('A2','a2');
const availability=(targets=[target],returns=[preferred],s=source)=>designatedAvailability(s,window,now,
 async w=>+w.startsAt===+window.startsAt?targets:returns);
const quoteInput=(availabilityHash:string)=>designatedPreviewQuery.parse({...request,modelId:'b',availabilityHash,
 region:'OUTSIDE_OUTER_RING',distanceMeters:'100000',distanceEvidenceId:'proof'});
const evidence={id:'proof',sha256:'e'.repeat(64)};
const failed=(code:string)=>(e:any)=>e.getResponse?.().error.code===code;

test('admin access and a verified R4 order are required for both B04 A previews before stock is read',async()=>{
 const db={serial:(callback:Function)=>callback({})};
 const controller=new LuxuryBlindBoxRotationQuoteController(db as any);
 await assert.rejects(controller.designatedOptions('o','c',request,{}),failed('SESSION_EXPIRED'));
 await assert.rejects(controller.designatedPreview('o','c',{},{}),failed('SESSION_EXPIRED'));
});
test('a valid session does not authorise another staff member’s evidence or upgrade an earlier contract',async()=>{
 const admin={id:'staff',active:true,role:'ADMIN',authVersion:2},req={admin,session:{id:'session'}};
 let reads=0;
 const tx={
  adminUser:{findUnique:async()=>admin},
  adminSession:{findUnique:async()=>({adminId:admin.id,authVersion:2,expiresAt:new Date(Date.now()+60000)})},
  storedFile:{findFirst:async({where}:any)=>{assert.deepEqual(where,{id:'proof',adminId:'staff',customerId:null,purpose:'evidence',assetPrivateFile:null});return null;}},
  order:{findUnique:async()=>{reads++;return {businessKind:'LUXURY_BLIND_BOX',finalPlanSnapshot:{blindBoxPackageSnapshot:{ruleVersionId:'BLIND_BOX_V1_9'}}};}},
 };
 const controller=new LuxuryBlindBoxRotationQuoteController({serial:(callback:Function)=>callback(tx)} as any);
 await assert.rejects(controller.designatedPreview('o','c',{...request,region:'INSIDE_OUTER_RING',distanceMeters:'0',
  distanceEvidenceId:'proof',modelId:'b',availabilityHash:'a'.repeat(64)},req),failed('SCENE_DISTANCE_EVIDENCE'));
 assert.equal(reads,0);
 await assert.rejects(controller.designatedOptions('o','c',request,req),failed('BLIND_BOX_R4_CONTRACT_REQUIRED'));
 assert.equal(reads,1);
});
test('an existing rotation or an unapproved, overlapping or discontinuous retention cannot be converted to designation',()=>{
 const deadline=source.rotationDeadline,end=new Date(+deadline+day);
 const agreed={status:'EFFECTIVE',archiveVersionId:'signed',startsAt:deadline,endsAt:end};
 assert.equal(+designatedDeadline(deadline,end,'CANCELLED',[agreed]),+end);
 assert.equal(+designatedDeadline(deadline,end,null,[]),+deadline);
 for(const status of ['READY','DRAWN','CONFIRMED'])assert.throws(()=>designatedDeadline(deadline,end,status,[]));
 for(const patch of [{status:'AWAITING_SIGNATURE'},{status:'REVIEW'},{archiveVersionId:null},{endsAt:new Date(+end+1)},{startsAt:new Date(+deadline+1)}])
  assert.throws(()=>designatedDeadline(deadline,end,null,[{...agreed,...patch}]));
});
test('preview query rejects client prices, supplied stock, fractional days and malformed route evidence',()=>{
 for(const days of ['2','15','7.5','3e0',undefined])assert.throws(()=>designatedOptionsQuery.parse({...request,days}));
 const valid={...request,modelId:'b',availabilityHash:'a'.repeat(64),region:'OUTSIDE_OUTER_RING',distanceMeters:'1',distanceEvidenceId:'proof'};
 for(const extra of [{distanceMeters:'0'},{distanceMeters:'1.5'},{totalFen:0},{vehicleId:'B'},{distanceEvidenceId:''},{reason:'ROTATION'}])
  assert.throws(()=>designatedPreviewQuery.parse({...valid,...extra}));
});
test('only a fully supplied round trip is quotable, with the original model preferred and cross-lessor B03 flagged',async()=>{
 const calls:any[]=[];
 const options=await designatedAvailability(source,window,now,async w=>{
  calls.push(w);return calls.length===1?[target,car('A','c'),car('bad','not-approved')]:[alternative,preferred];
 });
 assert.equal(calls.length,2);
 assert.equal(+calls[0].endsAt,+window.startsAt+7*day);
 assert.equal(+calls[1].startsAt,+calls[0].endsAt);
 assert.equal(+calls[1].endsAt,+calls[1].startsAt+30*day);
 assert.deepEqual(calls[0].scope.flatMap((m:any)=>m.years.map((y:any)=>y.modelId)),['b','c']);
 assert.deepEqual(calls[1].scope,source.scope);
 assert.deepEqual(options.items.map(o=>o.modelId),['b']);
 assert.equal(JSON.stringify(options.items).includes('different'),false);
 const input=quoteInput(options.items[0].availabilityHash);
 const view=designatedPreview(options,input,evidence);
 assert.equal(view.target.requiresB03,true);
 assert.equal(view.target.vehicleId,'B');
 assert.equal(view.returnPlan.kind,'ORIGINAL_MODEL');
 assert.equal(view.quote.designatedFeeFen,699300);
 assert.equal(view.quote.serviceFeeFen,80000);
 assert.equal(view.quote.transportFen,75000);
 assert.equal(view.quote.totalFen,854300);
 assert.equal(view.canPay,false);assert.equal(view.locked,false);
 assert.equal(view.sourceHash,designatedPreview(options,input,evidence).sourceHash);
 assert.notEqual(view.sourceHash,designatedPreview(options,input,{...evidence,sha256:'b'.repeat(64)}).sourceHash);
 const inside=designatedPreview(options,{...input,region:'INSIDE_OUTER_RING',distanceMeters:0},evidence);
 assert.equal(inside.quote.totalFen,779300);
});
test('the designated VIN cannot return itself, another VIN of that family may return, and an old VIN is not blacklisted',async()=>{
 for(const returns of [[],[alternative],[car('D','not-in-original-package')]]){
  const result=await availability([alternative],returns);
  assert.deepEqual(result.items,[]);
 }
 const available=await availability([alternative],[alternative,car('C2','c')]);
 const query={...quoteInput(available.items[0].availabilityHash),modelId:'c'};
 const view=designatedPreview(available,query,evidence);
 assert.equal(view.returnPlan.kind,'PACKAGE_REDRAW');assert.equal(view.returnPlan.modelCount,1);
 assert.equal(view.target.requiresB03,false);
 const historical=await availability([target],[car('A','a')]);
 assert.equal(historical.items.length,1);
});
test('a direct end needs no return VIN. No extension is implied by a quote',async()=>{
 const endsAt=new Date(+window.startsAt+7*day);
 let count=0;
 const direct=await designatedAvailability({...source,segmentEndAt:endsAt},window,now,async()=>{count++;return [target];});
 assert.equal(count,1);
 assert.equal(designatedPreview(direct,quoteInput(direct.items[0].availabilityHash),evidence).returnPlan.kind,'END_SEGMENT');
 for(const patch of [{segmentEndAt:new Date(+endsAt-1)},{rotationDeadline:new Date(+window.startsAt-1)}])
  await assert.rejects(availability([target],[],{...source,...patch}),failed('BLIND_BOX_DESIGNATED_WINDOW'));
 await assert.rejects(designatedAvailability(source,window,new Date(+window.startsAt+1),async()=>[target]),failed('BLIND_BOX_DESIGNATED_WINDOW'));
});
test('stale proofs, price sources, custody or return supply cannot be silently re-used',async()=>{
 const original=await availability(),query=quoteInput(original.items[0].availabilityHash);
 for(const value of [
  await availability([],[]),await availability([car('new','b')]),await availability([target],[alternative]),
  await availability([target],[preferred],{...source,orderId:'another'}),
  await availability([target],[preferred],{...source,custodyId:'another'}),
  await availability([{...target,agreementHash:'b'.repeat(64)}]),
 ])assert.throws(()=>designatedPreview(value,query,evidence),failed('BLIND_BOX_DESIGNATED_STOCK_CHANGED'));
 assert.throws(()=>designatedPreview(original,query,{...evidence,id:'other'}));
});
