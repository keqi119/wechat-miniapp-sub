import 'reflect-metadata';
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {LuxuryBlindBoxRotationQuoteController,requireRetentionEstimateWindow} from '../src/luxury-blindbox/rotation-quote-controller';

test('admin retention estimates require staff authorisation before looking up custody records', async () => {
  const db = {serial: (fn: Function) => fn({})};
  const controller = new LuxuryBlindBoxRotationQuoteController(db as any);
  await assert.rejects(controller.preview('order','custody',{
    startsAt:'2027-02-01T08:00:00+08:00', endsAt:'2027-02-02T08:00:00+08:00',
  }, {}), (err: any) => err.getResponse().error.code === 'SESSION_EXPIRED');
});

test('a new retention estimate cannot start within signed or pending B04 periods, or before now', async()=>{
 const hours=(n:number)=>new Date(Date.UTC(2032,2,1,n));
 const custody={id:'active',rotationDueAt:hours(720),segmentEndAt:hours(1440)};
 const tx:any={luxuryBlindBoxRetention:{
  findFirst:async()=>({endsAt:hours(800)}),
  findMany:async(q:any)=>{
   assert.equal(q.where.custodyId,custody.id);
   assert.ok(q.where.status.in.includes('AWAITING_SIGNATURE')&&q.where.status.in.includes('REVIEW'));
   return [{startsAt:hours(820),endsAt:hours(840)}];
  }
 }};
 for(const [now,from,to,code] of [[680,720,800,'BLIND_BOX_RETENTION_WINDOW'],[801,800,810,'BLIND_BOX_RETENTION_WINDOW'],
  [680,819,821,'BLIND_BOX_RETENTION_OVERLAP']] as const){
  await assert.rejects(requireRetentionEstimateWindow(tx,custody,+hours(from),+hours(to),hours(now)),(e:any)=>e.getResponse().error.code===code);
 }
 await requireRetentionEstimateWindow(tx,custody,+hours(800),+hours(820),hours(680));
});
