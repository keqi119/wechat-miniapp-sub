import {missingDocuments} from './private-documents';
import test from 'node:test';
import assert from 'node:assert/strict';
import {exerciseFirstOrder,type MainCarCheck} from './maincar-first-journey';

for(const overLimit of [false,true])test(overLimit?'主驾首单 • 同月用车跨暂停后只收新增的 30 公里':'主驾首单 • 同单暂停、恢复、场景往返、续月和保证金结清',{skip:process.env.NODE_ENV!=='test'||missingDocuments('maincar','maincarR7')},async t=>{
 const trace:MainCarCheck[]=[];
 const log=new Map<string,string>();
 await exerciseFirstOrder(t,overLimit,{
  async checkpoint(stage,ids){if(ids.requestId)log.set(stage,ids.requestId);},
  async inspect(entry){trace.push(entry);}
 });
 assert.equal(log.size,8);
 assert.equal(new Set(log.values()).size,1);
 assert.ok(trace.every(x=>x.orderId===trace[0].orderId&&x.requestId===log.get('RECEIVED')));
 const stages=['PAUSE_APPROVED','PAUSED','RESERVED','RESUMED','SCENE_OUT','SCENE_BACK','DUE_2','MONTH_2'];
 if(!overLimit)stages.push('DUE_3','MONTH_3','RETURNED','MATURITY','REFUND_READY','CLOSED','RECONCILED');
 assert.deepEqual(trace.map(x=>x.phase),stages);
 const find=(phase:string)=>trace.find(x=>x.phase===phase)!;
 const day=86400000;
 assert.deepEqual(trace.slice(0,4).map(x=>[x.paidMs/day,x.remainingMs/day,x.receivedFen]),[
  [22,82,11699700],[20,80,11699700],[20,80,11699700],[20,80,11699700]
 ]);
 assert.equal(find('SCENE_OUT').model,'Urus');
 assert.equal(find('SCENE_BACK').model,'488 Spider');
 assert.equal(find('SCENE_BACK').receivedFen,12019709);
 assert.equal(find('DUE_2').paidMs,3*day);
 assert.equal(find('MONTH_2').paidMs,30*day);
 assert.equal(find('MONTH_2').excessFen,overLimit?45000:0);
 if(overLimit)return;
 assert.equal(find('MONTH_3').paidMs,30*day);
 assert.equal(find('RETURNED').usedMs,90*day);
 assert.equal(find('REFUND_READY').orderStatus,'SETTLING');
 assert.equal(find('REFUND_READY').returnedFen,0);
 const closed=find('CLOSED'),reconciled=find('RECONCILED');
 assert.equal(closed.orderStatus,'COMPLETED');
 assert.equal(closed.returnedFen,7799800);
 assert.equal(closed.receivedFen-closed.returnedFen,12019709);
 assert.equal(closed.partnerReceipts.length,0);
 assert.equal(new Set(reconciled.partnerReceipts.map(p=>p.id)).size,5);
 // This M02 fixture covers two cars supplied by the same contracting party.
 assert.equal(new Set(reconciled.partnerReceipts.map(p=>p.ownerId)).size,1);
 const first=find('RESUMED').vehicleId,scene=find('SCENE_OUT').vehicleId;
 assert.ok(first&&scene&&first!==scene);
 const amounts=(vehicleId:string)=>reconciled.partnerReceipts.filter(p=>p.vehicleId===vehicleId).map(p=>p.fen).sort((a,b)=>a-b);
 assert.deepEqual(amounts(first),[2667531,2963924,2963924]);
 assert.deepEqual(amounts(scene),[182407,296392]);
 assert.equal(reconciled.partnerReceipts.reduce((s,r)=>s+r.fen,0),9074178);
});
