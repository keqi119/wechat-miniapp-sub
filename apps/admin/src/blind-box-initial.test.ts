import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import {runInNewContext} from 'node:vm';
import ts from 'typescript';

const script=readFileSync(new URL('./luxury/blind-box-initial.tsx',import.meta.url),'utf8');
const compiled=ts.transpileModule(script,{compilerOptions:{jsx:ts.JsxEmit.ReactJSX,module:ts.ModuleKind.CommonJS}}).outputText;
const mod={exports:{}} as {exports:Record<string,(...args:any[])=>any>};
runInNewContext(compiled,{exports:mod.exports,require:()=>({}),URLSearchParams,structuredClone});
const {reservationCreateBody,requireMatchingReservation,verifyInitialReadback,initialPlanActions}=mod.exports;

const request={id:'first-request',revision:3,status:'IN_REVIEW',customerId:'customer-1',poolVersionId:'source-v2',
 packageHash:'a'.repeat(64),packageKey:'PERFORMANCE',packageName:'性能超跑',segmentMonths:2,requestedStartDate:'2090-06-03',
 reservationId:null,applicationId:null,orderId:null,candidate:null,quote:null,quoteHash:null,note:'',createdAt:'2090-05-01T00:00:00.000Z'};
const now=Date.parse('2090-06-01T00:00:00.000Z');
const reservation={
 id:'hold1',revision:2,appId:'wxc7275031f0e23983',customerId:request.customerId,poolVersionId:request.poolVersionId,
 packageHash:request.packageHash,segmentMonths:2,status:'HELD',vehicleId:'vehicle-1',
 startsAt:'2090-06-03T02:00:00.000Z',endsAt:'2090-08-03T02:00:00.000Z',expiresAt:'2090-06-02T10:00:00.000Z',orderId:null,allocationId:null,
};

test('reservation creation takes customer, package digest and segment length from the exact request',()=>{
 const result=reservationCreateBody(request,'vehicle-1','2090-06-03T10:00','2090-06-02T18:00',now);
 assert.deepEqual(JSON.parse(JSON.stringify(result)),{
  customerId:'customer-1',poolVersionId:'source-v2',packageHash:'a'.repeat(64),segmentMonths:2,vehicleId:'vehicle-1',
  startsAt:'2090-06-03T10:00:00+08:00',expiresAt:'2090-06-02T18:00:00+08:00',
 });
 assert.throws(()=>reservationCreateBody(request,'vehicle-1','2090-02-31T10:00','2090-06-02T18:00',now),/北京时间/);
 assert.throws(()=>reservationCreateBody(request,'vehicle-1','2090-06-03T10:00','2090-06-03T11:00',now),/预留截止/);
});

test('reservation binding requires the exact held record and its customer, AppID and package version',()=>{
 assert.equal(requireMatchingReservation(reservation,request,'hold1',now).revision,2);
 for(const patch of [{customerId:'another'},{appId:'wrong'},{poolVersionId:'older'},{packageHash:'f'.repeat(64)},
    {segmentMonths:1},{status:'EXPIRED'},{orderId:'existing-order'},{expiresAt:'2090-06-01T00:00:00.000Z'}]){
  assert.throws(()=>requireMatchingReservation({...reservation,...patch},request,'hold1',now),/预留/);
 }
});

test('writeback checks the exact request source, advancing revision and committed reservation or quote',()=>{
 const attach={kind:'reservation',request,body:{revision:3,reservationId:'hold1',reservationRevision:2}};
 assert.throws(()=>verifyInitialReadback({...request,revision:4,reservationId:'other',applicationId:'app1'},attach),/回读/);
 assert.throws(()=>verifyInitialReadback({...request,packageHash:'f'.repeat(64),revision:4,reservationId:'hold1',applicationId:'app1'},attach),/回读/);
 assert.equal(verifyInitialReadback({...request,revision:4,reservationId:'hold1',applicationId:'app1'},attach).id,request.id);
 const publish={kind:'quote',request:{...request,candidate:{commercialHash:'b'.repeat(64)}},body:{revision:3}};
 assert.throws(()=>verifyInitialReadback({...request,revision:4,status:'QUOTED',quoteHash:'c'.repeat(64)},publish),/回读/);
});

test('an approved candidate can be regenerated if the server rejects publication over changed source facts',()=>{
 const row={...request,applicationId:'credit-app',applicationStatus:'AWAITING_CONFIRMATION',reservation,
  candidate:{id:'candidate-a',commercialHash:'b'.repeat(64),reviewStatus:'APPROVED'}};
 const actions=initialPlanActions(row,true,now);
 assert.equal(actions.prepare,true);
 assert.equal(actions.publish,true);
 assert.equal(initialPlanActions({...row,candidate:{...row.candidate,reviewStatus:'DRAFT'}},true,now).publish,false);
 assert.equal(initialPlanActions(row,false,now).prepare,false);
});
test('a flex request fixes its tier and only reserves the first VIN for 720 hours',()=>{
 const flex={...request,ruleVersionId:'BLIND_BOX_FLEX_30D_V1',segmentMonths:12};
 const result=mod.exports.drawTierSummary(flex);
 assert.equal(result.days,360);
 assert.equal(result.validity,15);
 assert.equal(mod.exports.drawTierSummary(request),null);
 assert.throws(()=>mod.exports.drawTierSummary({...flex,segmentMonths:2}));
 const held={...reservation,segmentMonths:12};
 assert.throws(()=>requireMatchingReservation(held,flex,held.id,now));
 const endsAt=new Date(Date.parse(held.startsAt)+720*3600000).toISOString();
 assert.equal(requireMatchingReservation({...held,endsAt},flex,held.id,now).endsAt,endsAt);
});
