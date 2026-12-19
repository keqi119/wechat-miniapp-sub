import assert from 'node:assert/strict';
import type {TestContext} from 'node:test';
import {mainCarOrderNotice} from '../src/luxury-maincar/order-notice';
import {hash} from '../src/common/data';
import {command} from './seven-module-journey-fixtures';
import {segmentedJourney} from './segmented-lifecycle-journey';
import {firstMainCar} from './maincar-monthly-fixture';

export const orders='/customer/luxury/maincar-orders',ops='/admin/luxury/maincar-orders',settings=ops+'/settings';
export function optionRoute(input:any,months=3,day=input.requestedStartDate) {
 return orders+'/vehicles?'+new URLSearchParams({
  offerVersionId:input.offerVersionId,offerSnapshotHash:input.offerSnapshotHash,subscriptionMonths:String(months),requestedStartDate:day
 });
}
export async function configure(h:any,hours=24) {
 h.finance=await h.staff('FINANCE','直订权限');
 const id=h.docs['luxury-application'].id;
 await h.db.legalDocument.update({where:{id},data:mainCarOrderNotice()});
 const conf=await h.get(settings,h.reviewer),doc=await h.db.legalDocument.findUniqueOrThrow({where:{id:h.docs['luxury-application'].id}});
 const request={...command(conf.revision),reviewHours:hours,signingHours:36,noticeId:doc.id,noticeHash:hash(doc.content)};
 await h.reject(settings,request,h.finance,'FORBIDDEN');
 const updated=await h.post(settings,request,h.reviewer);
 assert.deepEqual(updated,await h.post(settings,request,h.reviewer));
 await h.reject(settings,{...request,...command(conf.revision)},h.reviewer,'REVISION_CONFLICT');
 assert.equal(updated.reviewHours,hours);
 return updated;
}
export function selection(input:any,view:any){
 const selected=view.items[0];
 assert.ok(selected,'accredited vehicle is available: '+JSON.stringify(view.blockers));
 const {idempotencyKey,revision,consents,offerVersionId,offerSnapshotHash,subscriptionMonths,requestedStartDate}=input;
 return {idempotencyKey,revision,consents,offerVersionId,offerSnapshotHash,subscriptionMonths,requestedStartDate,
   vehicleId:selected.id,selectionHash:selected.selectionHash,
   ownerSharing:{noticeHash:selected.sharing.noticeHash,lessorHash:selected.sharing.lessorHash,accepted:true},
   credit:{documentId:view.credit.id,version:view.credit.version,decision:'ACCEPT'}};
}
export async function sample(t:TestContext,cb:(h:any,c:any,input:any)=>Promise<void>,options:any=firstMainCar){
 t.mock.timers.enable({apis:['Date'],now:new Date('2026-12-17T10:00:00+08:00')});
 const finish=new Error('stop after tested phase');
 try{
  await segmentedJourney(t.mock.timers,undefined,undefined,{...options,directEdition:options.directEdition??true,example:{...options.example,async submit(h:any,c:any,input:any){
   try{await cb(h,c,input);}
   finally{await h.db.mainCarOrderSettings.deleteMany({where:{id:'MAINCAR',noticeId:h.docs['luxury-application'].id}});}
   throw finish;
  }}});
  assert.fail('order submission was not exercised');
 }catch(e){if(e!==finish)throw e;}
}
