import {missingDocuments} from './private-documents';
import test from 'node:test';
import assert from 'node:assert/strict';
import {retentionWindow, retentionArchiveStatus, retentionBody, readEffectiveRotationDeadline, custodyRotationView} from '../src/luxury-blindbox/retention-policy';
import {blindBoxR4Texts} from '../src/luxury-blindbox/r4-documents';
const now=new Date('2027-05-01T00:00:00Z'),start=new Date('2027-05-02T00:00:00Z'),end=new Date('2027-05-04T00:00:00Z'),segmentEnd=new Date('2027-05-08T00:00:00Z');
test('B04 fixes one prospective period within actual custody, prevents overlaps, accepts exact end',()=>{
 assert.doesNotThrow(()=>retentionWindow(now,start,segmentEnd,start,segmentEnd,[]));
 for(const args of [[start,end,start,segmentEnd,[{startsAt:start,endsAt:end}]], [now,end,start,segmentEnd,[]], [end,start,start,segmentEnd,[]]] as const)
  assert.throws(()=>retentionWindow(now,...args));
 assert.throws(()=>retentionWindow(end,start,end,start,segmentEnd,[]));
});
test('late signature or returned VIN cannot authorize use retroactively, late filing preserves signed fact for review',()=>{
 assert.equal(retentionArchiveStatus(start,start,false),'EFFECTIVE');
 assert.equal(retentionArchiveStatus(new Date(+start+1),start,false),'REVIEW');
 assert.equal(retentionArchiveStatus(now,start,true),'REVIEW');
});
test('only verified R4 B04 body renders B module; no empty order cells or signature placeholders',{skip:missingDocuments('blindbox')},()=>{
 const base={...blindBoxR4Texts.designated,type:'ELECTRONIC_LUXURY_BLIND_BOX_DESIGNATED_V1',version:1,status:'PUBLISHED',confirmedBy:'reviewer',confirmedAt:now};
 const body=retentionBody(base,'VEHICLE_SWAP',true);
 assert.match(body,/实际留用分钟/);assert.match(body,/15\./);assert.doesNotMatch(body,/【】|签署／盖章|项目 ｜ 本次确认内容/);
 assert.throws(()=>retentionBody({...base,content:base.content+'x'},'VEHICLE_SWAP',true));
 assert.throws(()=>retentionBody(base,'SUBSCRIPTION',true));assert.throws(()=>retentionBody(base,'VEHICLE_SWAP',false));
});
test('changing the rotation deadline requires a genuinely effective archived retention',async()=>{
 let filter:any;const tx:any={luxuryBlindBoxRetention:{findFirst:async(q:any)=>{filter=q;return {endsAt:end}}}};
 assert.equal(+(await readEffectiveRotationDeadline(tx,{id:'c',rotationDueAt:start})),+end);
 assert.deepEqual(filter.where,{custodyId:'c',status:'EFFECTIVE',archiveVersionId:{not:null}});
});
test('effective retention replaces the operational deadline and clears cancelled reminders without altering the original 720-hour clock',()=>{
 const c={rotationDueAt:start,noticeDueAt:new Date(+start-72*3600000),segmentEndAt:segmentEnd,returnedAt:null};
 const stale={status:'CANCELLED',receivedAt:now.toISOString(),timely:true};
 const view=custodyRotationView(c,end,stale);
 assert.equal(view.rotation,null);
 assert.equal(+view.rotationDueAt,+end);
 assert.equal(+view.noticeDueAt!,+end-72*3600000);
 assert.equal(view.baseRotationDueAt,start);
 assert.equal(view.baseNoticeDueAt,c.noticeDueAt);
 assert.equal(c.rotationDueAt,start);
 const rescheduled={status:'READY',receivedAt:null,timely:null};
 assert.equal(custodyRotationView(c,end,rescheduled).rotation,rescheduled);
 assert.equal(custodyRotationView(c,segmentEnd,null).noticeDueAt,null);
 assert.equal(custodyRotationView({...c,returnedAt:now},end,stale).rotation,stale);
 assert.equal(custodyRotationView(c,start,stale).rotation,stale);
});
