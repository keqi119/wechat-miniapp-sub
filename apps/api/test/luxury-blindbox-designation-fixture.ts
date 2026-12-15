import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {checkoutJourney} from './luxury-blindbox-checkout-fixture';
import {designationKinds,type DesignationKind} from '../src/luxury-blindbox/designation-document-kinds';
import {designationPreparation,requireDesignationArchives} from '../src/luxury-blindbox/designation-documents';
import {sweepDesignationOffers} from '../src/luxury-blindbox/designation-offers';
import {readAnnualBlindBoxHolds} from '../src/luxury-scenarios/annual-inventory-blindbox';
import type {LuxuryBlindBoxCustody} from '@prisma/client';
import type {JourneyHarness} from './seven-module-journey-fixtures';
import {alternateMainCar} from './luxury-scenario-fixture';

export async function designationJourney(h:JourneyHarness,used:LuxuryBlindBoxCustody,customer:any,other:any,archive:(kind:DesignationKind,id:string,revision:number)=>Promise<void>,exchange:'PAY'|'EXPIRED'|'DELIVER'|'LATE'|null=null,ctx?:import('node:test').TestContext,flows?:import('./luxury-blindbox-transfer-fixture').RecoveryFlows){
 const orderId=used.orderId;
 const first=await h.db.vehicle.findUniqueOrThrow({where:{id:used.vehicleId}});
 const agreement=await h.db.partnerAgreementVehicle.findFirstOrThrow({where:{vehicleId:first.id}});
 const support=await alternateMainCar(h,first,agreement.ownerId);
 const path='/customer/luxury/blind-box/orders/'+orderId+'/designations',admin=path.replace('/customer/','/admin/');
 const update=(catalogPublished:boolean)=>h.db.vehicle.update({where:{id:support.id},data:{catalogPublished,
  plateNumber:'合成'+h.prefix.slice(-4)+'9',conditionDisclosure:'合成车况查验记录',coverFileId:first.coverFileId,mediaFileIds:first.mediaFileIds}});
 const mine='/customer/luxury/blind-box/designation-orders';
 assert.deepEqual((await h.get(mine,other)).items,[]);
 const entry=(await h.get(mine,customer)).items.find((v:any)=>v.orderId===orderId);
 assert.ok(entry?.model);assert.deepEqual(Object.keys(entry).sort(),['model','orderId']);
 const before=await h.db.bill.count({where:{orderId}});
 await h.reject(path,undefined,other,'NOT_FOUND');
 await h.reject(admin,undefined,h.finance,'FORBIDDEN');
 const state=await h.get(path,customer);
 assert.equal(state.current?.custodyId,used.id,JSON.stringify(state));
 const daysToWait=flows?.pause?27:flows?.crossing?.boundary==='OUT'?30:flows?.crossing?28:1;
 const startsAt=new Date(+used.deliveredAt+daysToWait*86400000).toISOString();
 const options=path+'/options?custodyId='+used.id+'&days=3&startsAt='+encodeURIComponent(startsAt);
 await h.reject(options,undefined,other,'NOT_FOUND');
 await h.reject(options.replace('days=3','days=2'),undefined,customer,'VALIDATION');
 await update(true);
 const avail=await h.get(options,customer);
 assert.equal(avail.items.length,1,JSON.stringify(avail));
 assert.equal(avail.subtotalFen,379700);assert.equal(avail.items[0].returnKind,'ORIGINAL_MODEL');
 assert.doesNotMatch(JSON.stringify(avail),/vehicleId|vin|lessor|assignment|agreementVersion|ownerId|customerId|support|packageHash/);
 const input={custodyId:used.id,modelId:avail.items[0].modelId,availabilityHash:avail.items[0].availabilityHash,startsAt,days:3,
  outboundLocation:'合成换出点',returnLocation:'合成返程点',idempotencyKey:randomUUID()};
 await h.reject(path,input,other,'NOT_FOUND');
 await h.reject(path,{...input,subtotalFen:0},customer,'VALIDATION');
 await update(false);
 assert.equal((await h.get(options,customer)).items.length,0);
 await h.reject(path,input,customer,'BLIND_BOX_DESIGNATED_STOCK_CHANGED');
 await update(true);
 const firstRequest=await h.post(path,input,customer);
 assert.equal(firstRequest.status,'REQUESTED');assert.equal(firstRequest.locked,false);assert.equal(firstRequest.canPay,false);
 assert.deepEqual(await h.post(path,input,customer),firstRequest);
 await h.reject(path,{...input,returnLocation:'不同地点'},customer,'IDEMPOTENCY_MISMATCH');
 await h.reject(path,{...input,idempotencyKey:randomUUID()},customer,'BLIND_BOX_DESIGNATION_BLOCKED');
 assert.equal((await h.get(admin)).items[0].id,firstRequest.id);
 const cancel=path+'/'+firstRequest.id+'/cancel';
 await h.reject(cancel,{revision:0},other,'NOT_FOUND');
 await h.reject(cancel,{revision:1},customer,'BLIND_BOX_DESIGNATION_CHANGED');
 const evidence=await h.proof(h.maker,'evidence',true);
 const params={availabilityHash:input.availabilityHash,region:'OUTSIDE_OUTER_RING',distanceMeters:12600,distanceEvidenceId:evidence.id};
 const previewPath=admin.replace('/designations','/custodies/'+used.id+'/designated-preview?')+
  new URLSearchParams({...params,distanceMeters:String(params.distanceMeters),modelId:input.modelId,startsAt,days:'3'});
 const preview=await h.get(previewPath);
 const publish=admin+'/'+firstRequest.id+'/offer';
 const releaseUrl=(id:string)=>admin+'/'+firstRequest.id+'/offers/'+id+'/release';
 const expiresAt=new Date(Date.now()+1800000).toISOString();
 const body={revision:0,...params,previewHash:preview.sourceHash,expiresAt,idempotencyKey:randomUUID()};
 const checkoutFlag=process.env.LUXURY_BLIND_BOX_CHECKOUT_ENABLED;
 const old=process.env.LUXURY_BLIND_BOX_RESERVATION_EXPIRY_ENABLED;
 process.env.LUXURY_BLIND_BOX_CHECKOUT_ENABLED=exchange?'true':'false';
 try{
  process.env.LUXURY_BLIND_BOX_RESERVATION_EXPIRY_ENABLED='false';
  const disabled=await h.raw(publish,body,h.maker);
  assert.equal(disabled.status,503);assert.equal(disabled.data.error.code,'BLIND_BOX_OFFER_EXPIRY_DISABLED');
  process.env.LUXURY_BLIND_BOX_RESERVATION_EXPIRY_ENABLED='true';
  await h.reject(publish,body,h.finance,'FORBIDDEN');
  await h.reject(publish,{...body,expiresAt:new Date(+new Date(startsAt)+1000)},h.maker,'BLIND_BOX_OFFER_WINDOW');
  await h.reject(publish,{...body,distanceMeters:12},h.maker,'BLIND_BOX_OFFER_CHANGED');
  await h.reject(publish,{...body,distanceEvidenceId:(await h.proof(h.reviewer)).id},h.maker,'SCENE_DISTANCE_EVIDENCE');
  const locked=await h.post(publish,body);
  assert.equal(locked.canPay,false);assert.equal(locked.locked,true);
  assert.equal(locked.offer.totalFen,389150);assert.equal(locked.offer.status,'HELD');
  assert.equal(locked.offer.expiresAt,expiresAt);assert.equal(locked.offer.returnKind,'ORIGINAL_MODEL');
  assert.deepEqual((await h.get(path,customer)).items[0],locked);
  assert.deepEqual(await h.post(publish,body),locked);
  await h.reject(publish,{...body,distanceMeters:42},h.maker,'IDEMPOTENCY_MISMATCH');
  await h.reject(publish,{...body,idempotencyKey:randomUUID()},h.maker,'BLIND_BOX_OFFER_HELD');
  const vehicles=async()=>h.db.vehicleHold.findMany({where:{orderId,kind:'LUXURY_BLIND_BOX_DESIGNATION',status:'HELD'}});
  const held=await vehicles();
  assert.deepEqual(held.map(h=>h.capacityRole).sort(),['OUTBOUND','RETURN']);
  for(const hld of held){
   assert.equal((await h.db.vehicle.findUniqueOrThrow({where:{id:hld.vehicleId}})).holdId,hld.id);
   for(const id of [hld.id,hld.vehicleId])assert.ok(!JSON.stringify(locked).includes(id));
  }
  const inventory=await h.db.serial(tx=>readAnnualBlindBoxHolds(tx,new Date(startsAt),new Date()));
  for(const leg of held){
   const details=inventory.get(leg.id)?.details;
   assert.equal(details?.stage,'DESIGNATION_'+leg.capacityRole);
   assert.equal(details?.expiresAt,expiresAt);
   assert.equal(details?.startsAt,leg.capacityRole==='OUTBOUND'?locked.startsAt:locked.endsAt);
  }
  await h.reject(previewPath,undefined,h.maker,'BLIND_BOX_DESIGNATED_STOCK_CHANGED');
  const docs=path+'/'+firstRequest.id+'/offers/'+locked.offer.id+'/disclosure';
  const adminDocs=docs.replace('/customer/','/admin/');
  const acknowledge=(fingerprint:string)=>({acknowledged:true,reviewedQuote:true,fingerprint});
  await h.reject(docs,undefined,other,'NOT_FOUND');
  await h.reject(adminDocs,undefined,h.finance,'FORBIDDEN');
  const staffDocs=await h.get(adminDocs);
  assert.equal(staffDocs.receiptAt,null);assert.equal(staffDocs.presentedAt,null);
  const ack=docs+'/receipt';
  await h.reject(ack,acknowledge(staffDocs.fingerprint),customer,'BLIND_BOX_DESIGNATION_NOT_SHOWN');
  const actual=await h.get(docs,customer);
  assert.ok(actual.presentedAt);assert.equal(actual.receiptAt,null);
  assert.equal(actual.fingerprint,staffDocs.fingerprint);
  assert.equal(actual.totalFen,locked.offer.totalFen);assert.equal(actual.canPay,false);
  const target=await h.db.vehicle.findUniqueOrThrow({where:{id:held.find(x=>x.capacityRole==='OUTBOUND')!.vehicleId}});
  assert.equal(actual.vin,target.vin);assert.equal(actual.plate,target.plateNumber);
  assert.equal(actual.condition,target.conditionDisclosure);
  assert.doesNotMatch(JSON.stringify(actual),/vehicleId|ownerId|customerId|holdId|agreementHash|agreementVersionId|distanceEvidenceId|storageKey/);
  assert.ok(actual.policies.length);
  const file=actual.policies[0].files[0],filePath=docs+'/files/'+file.id+'?fingerprint='+actual.fingerprint;
  await h.reject(filePath,undefined,other,'NOT_FOUND');
  await h.reject(filePath.replace('/files/'+file.id,'/files/'+evidence.id),undefined,customer,'NOT_FOUND');
  await h.reject(filePath.replace(actual.fingerprint,'a'.repeat(64)),undefined,customer,'BLIND_BOX_DESIGNATION_DISCLOSURE_CHANGED');
  const opened=await h.raw(filePath,undefined,customer);assert.equal(opened.status,200);
  const original=acknowledge(actual.fingerprint);
  await h.reject(ack,original,other,'NOT_FOUND');
  await h.reject(ack,{...original,reviewedQuote:false},customer,'VALIDATION');
  const condition=target.conditionDisclosure;
  await h.db.vehicle.update({where:{id:target.id},data:{conditionDisclosure:'本车合成车况修订'}});
  await h.reject(ack,original,customer,'BLIND_BOX_DESIGNATION_DISCLOSURE_CHANGED');
  const next=await h.get(docs,customer);assert.notEqual(next.fingerprint,actual.fingerprint);
  const accepted=await h.post(ack,acknowledge(next.fingerprint),customer);
  assert.ok(accepted.receiptAt);assert.equal(accepted.fingerprint,next.fingerprint);
  assert.deepEqual(await h.post(ack,acknowledge(next.fingerprint),customer),accepted);
  assert.equal((await h.get(adminDocs)).receiptAt,accepted.receiptAt);
  assert.equal((await h.get(docs,customer)).receiptAt,accepted.receiptAt);
  assert.equal(await h.db.luxuryBlindBoxDesignationReceipt.count({where:{offerId:locked.offer.id}}),1);
  await h.db.vehicle.update({where:{id:target.id},data:{conditionDisclosure:condition}});
  assert.equal((await h.get(adminDocs)).receiptAt,null);
  const url=releaseUrl(locked.offer.id),release={revision:0,sourceHash:locked.offer.sourceHash,reason:'合成调整'};
  await h.reject(url,release,h.finance,'FORBIDDEN');
  await h.reject(url,{...release,revision:1},h.maker,'BLIND_BOX_OFFER_CHANGED');
  const unlocked=await h.post(url,release);
  assert.equal(unlocked.locked,false);assert.equal(unlocked.offer.status,'RELEASED');
  assert.deepEqual(await h.post(url,release),unlocked);
  await h.reject(docs,undefined,customer,'BLIND_BOX_DESIGNATION_CLOSED');
  await h.reject(filePath,undefined,customer,'BLIND_BOX_DESIGNATION_CLOSED');
  await h.reject(ack,original,customer,'BLIND_BOX_DESIGNATION_CLOSED');
  assert.deepEqual(await h.post(publish,body),unlocked);
  assert.deepEqual(await vehicles(),[]);
  const again=await h.post(publish,{...body,idempotencyKey:randomUUID()});
  assert.notEqual(again.offer.id,locked.offer.id);
  const sweep=await sweepDesignationOffers(h.db,undefined,new Date(expiresAt));
  assert.ok(sweep.expiredIds.includes(again.offer.id));assert.deepEqual(sweep.failedIds,[]);
  assert.deepEqual(await vehicles(),[]);
  assert.equal((await h.get(path,customer)).items[0].offer.status,'EXPIRED');
  const final=await h.post(publish,{...body,idempotencyKey:randomUUID()});
  assert.ok(final.locked);assert.equal((await vehicles()).length,2);
  assert.equal((await h.post(url,release)).offer.id,locked.offer.id);
  assert.equal((await h.get(path,customer)).items[0].offer.id,final.offer.id);
  const live=path+'/'+firstRequest.id+'/offers/'+final.offer.id;
  const staffPath=live.replace('/customer/','/admin/')+'/signing';
  const docPath=live+'/disclosure',facts=await h.get(docPath,customer);
  const role=facts.requiresB03?'ACTUAL_OWNER':'OWNER';
  const direct={creditor:role,issuer:role,refundPayer:role,collectionAgent:'DIRECT',refundAgent:'DIRECT'};
  const terms={offerRevision:0,fingerprint:facts.fingerprint,confirmed:true,authorizationEndsAt:null,
   fees:{rent:direct,service:direct,transport:direct},idempotencyKey:randomUUID()};
  await h.reject(staffPath,terms,h.finance,'FORBIDDEN');
  await h.reject(staffPath,terms,h.maker,'BLIND_BOX_DESIGNATION_RECEIPT_REQUIRED');
  await h.post(docPath+'/receipt',acknowledge(facts.fingerprint),customer);
  await h.reject(staffPath,{...terms,fingerprint:next.fingerprint},h.maker,'BLIND_BOX_DESIGNATION_DISCLOSURE_CHANGED');
  const summary=await h.get(staffPath);
  assert.equal(summary.offerId,final.offer.id);assert.equal(summary.signing,null);
  const signed=await h.post(staffPath,terms);
  assert.equal(signed.offerId,final.offer.id);assert.ok(signed.signing.id);
  assert.deepEqual(await h.post(staffPath,terms),signed);
  await h.reject(staffPath,{...terms,confirmed:false},h.maker,'VALIDATION');
  await h.reject(staffPath,{...terms,idempotencyKey:randomUUID()},h.maker,'BLIND_BOX_DESIGNATION_SIGNING_EXISTS');
  const signingId=signed.signing.id,memberPath=live+'/signing';
  await h.reject(memberPath,undefined,other,'NOT_FOUND');
  const member=await h.get(memberPath,customer);
  assert.equal(member.signing.id,signingId);assert.equal(member.signing.ready,false);
  assert.equal(member.signing.lines.length,3);
  assert.doesNotMatch(JSON.stringify(member),/customerId|vehicleId|agreementHash|storageKey|createdBy|authorityReference/);
  const payInput={signingId,fingerprint:facts.fingerprint,idempotencyKey:randomUUID()};
  if(exchange)await h.reject(live+'/checkout',payInput,customer,'BLIND_BOX_DESIGNATION_DOCUMENT_REQUIRED');
  const returning=facts.returnKind!=='END_SEGMENT';
  assert.equal(facts.returnWindow?.code,returning?'B05':undefined);
  if(returning){
   assert.equal(facts.returnWindow.startsAt,facts.endsAt);
   assert.ok(Date.parse(facts.returnWindow.endsAt)>Date.parse(facts.endsAt));
   assert.deepEqual(Object.keys(facts.returnWindow).sort(),['code','endsAt','startsAt']);
  }
  const kinds=designationKinds(facts.requiresB03,returning);
  assert.deepEqual(member.signing.documents.map((d:any)=>d.kind),kinds);
  await assert.rejects(h.db.serial(tx=>requireDesignationArchives(tx,signingId,new Date())));
  await assert.rejects(h.db.serial(tx=>designationPreparation(tx,facts.requiresB03?'BLIND_BOX_DESIGNATED':'BLIND_BOX_CROSS_DESIGNATED',signingId)));
  for(const [idx,kind] of kinds.entries()){
   const source=await h.db.serial(tx=>designationPreparation(tx,kind,signingId));
   assert.equal(source.parties.length,facts.requiresB03&&kind!=='BLIND_BOX_DESIGNATED_RETURN'?4:3);
   if(kind==='BLIND_BOX_DESIGNATED_RETURN'){
    assert.equal(source.parties.some(p=>p.role==='ACTUAL_OWNER'),false);
    assert.equal(source.scope.designationDocument.source.returnBasis!.allocationId,used.allocationId);
    assert.equal(source.scope.designationDocument.source.manifest.returnWindow!.startsAt,facts.endsAt);
    assert.equal((await h.get(memberPath,customer)).signing.ready,false);
   }
   assert.equal(source.scope.designationDocument.source.fingerprint,facts.fingerprint);
   await archive(kind,signingId,0);
   const current=(await h.get(memberPath,customer)).signing;
   assert.equal(current.documents[idx].status,'ARCHIVED');
   assert.equal(current.ready,idx===kinds.length-1);
   assert.equal(current.canPay,false);
  }
  const proof=await h.db.serial(tx=>requireDesignationArchives(tx,signingId,new Date()));
  assert.equal(proof.length,kinds.length);
  assert.equal((await h.get(staffPath)).signing.ready,true);
  if(exchange)await h.reject(live+'/checkout',payInput,customer,'BLIND_BOX_DESIGNATION_COLLECTION');
  await h.db.vehicle.update({where:{id:target.id},data:{conditionDisclosure:'签后补充车况，须重新核对'}});
  await h.reject(memberPath,undefined,customer,'BLIND_BOX_DESIGNATION_SIGNING_CHANGED');
  await assert.rejects(h.db.serial(tx=>requireDesignationArchives(tx,signingId,new Date())));
  await h.db.vehicle.update({where:{id:target.id},data:{conditionDisclosure:condition}});
  await assert.rejects(h.db.serial(tx=>requireDesignationArchives(tx,signingId,new Date(expiresAt))));
  const off=await h.post(cancel,{revision:0},customer);
  assert.equal(off.status,'CANCELLED');
  await h.reject(memberPath,undefined,customer,'BLIND_BOX_DESIGNATION_CLOSED');
  await assert.rejects(h.db.serial(tx=>requireDesignationArchives(tx,signingId,new Date())));
  // Exercise the other party count on a fresh pair of vehicles from the other lessor.
  const frozen=await h.db.luxuryBlindBoxDesignationSigning.findUniqueOrThrow({where:{id:signingId}});
  const source=frozen.source as unknown as {ownerId:string;manifest:{vin:string}};
  const nextOwner=facts.requiresB03?source.ownerId:agreement.ownerId;
  assert.equal(nextOwner===source.ownerId,facts.requiresB03);
  const extras=[];
  for(let i=0;i<2;i++){
   const car=await alternateMainCar(h,first,nextOwner,exchange==='DELIVER');
   const extra=await h.db.vehicle.update({where:{id:car.id},data:{plateNumber:'合成'+h.prefix.slice(-4)+(i+5),
    conditionDisclosure:'核验用换车车况',coverFileId:first.coverFileId,mediaFileIds:first.mediaFileIds}});
   if(exchange==='DELIVER'){
    const {signJourneyRevenue}=await import('./partner-rent-journey-fixture');
    const party=await h.db.ownerESignAccount.findUniqueOrThrow({where:{ownerId:nextOwner}});
    const platform=await h.db.ownerESignAccount.findFirstOrThrow({where:{providerCustomerId:process.env.FADADA_PLATFORM_CUSTOMER_ID}});
    // The local calendar has advanced past the first delivery. Simulate a fresh
    // enterprise verification for the new cooperation documents, on both sides.
    const scope={ownerId:{in:[nextOwner,platform.ownerId]}};
    await h.db.ownerESignAccount.updateMany({where:scope,data:{checkedAt:new Date(),certCheckedAt:new Date(),
     certValidUntil:new Date(Date.now()+370*86400000)}});
    await h.db.ownerSeal.updateMany({where:scope,data:{checkedAt:new Date()}});
    await signJourneyRevenue(h,extra.id,nextOwner,party.managerCustomerId!,platform.ownerId,platform.managerCustomerId!,extra.plateNumber!);
   }
   extras.push(extra.id);
  }
  assert.notEqual(target.id,support.id);
  await h.db.vehicle.updateMany({where:{id:{in:[target.id,support.id]}},data:{catalogPublished:false}});
  try{
   const offers=await h.get(options,customer),againInput={...input,availabilityHash:offers.items[0].availabilityHash,idempotencyKey:randomUUID()};
   const req=await h.post(path,againInput,customer);
   const reqPreview=await h.get(previewPath.replace(input.availabilityHash,againInput.availabilityHash));
   const res=await h.post(admin+'/'+req.id+'/offer',{...body,availabilityHash:againInput.availabilityHash,
    previewHash:reqPreview.sourceHash,idempotencyKey:randomUUID()});
   const self=path+'/'+req.id+'/offers/'+res.offer.id,details=await h.get(self+'/disclosure',customer);
   assert.equal(details.requiresB03,!facts.requiresB03);
   await h.post(self+'/disclosure/receipt',acknowledge(details.fingerprint),customer);
   const company=details.requiresB03?'ACTUAL_OWNER':'OWNER',delegated={...direct,creditor:company,issuer:company,refundPayer:company,
    collectionAgent:'PLATFORM',refundAgent:'PLATFORM'};
   const result=await h.post(self.replace('/customer/','/admin/')+'/signing',{...terms,fingerprint:details.fingerprint,
    // Only the synthetic following-month correction includes a longer, pre-signed collection and refund mandate.
    authorizationEndsAt:new Date(Date.parse(details.endsAt)+(flows?.adjustRent?45:1)*86400000).toISOString(),
    ...(exchange==='LATE'?{lateAuthority:{creditor:company,endsAt:new Date(Date.parse(details.endsAt)+86400000).toISOString(),limitFen:7500}}:{}),
    fees:{rent:delegated,service:delegated,transport:delegated},idempotencyKey:randomUUID()});
   const secondId=result.signing.id;
   assert.notEqual(secondId,signingId);
   const required=designationKinds(details.requiresB03,details.returnKind!=='END_SEGMENT');
   for(const kind of required){
    if(kind==='BLIND_BOX_DESIGNATED_RETURN'&&exchange){
     const unfinished=(await h.get(self+'/signing',customer)).signing;
     assert.equal(unfinished.canPay,false);
     await h.reject(self+'/checkout',{signingId:secondId,fingerprint:details.fingerprint,idempotencyKey:randomUUID()},customer,'BLIND_BOX_DESIGNATION_DOCUMENT_REQUIRED');
    }
    await archive(kind,secondId,0);
   }
   const check=(await h.get(self+'/signing',customer)).signing;
   assert.equal(check.lateAuthority?.limitFen,exchange==='LATE'?7500:undefined);
   assert.equal(check.ready,true);assert.equal(check.canPay,!!exchange);assert.equal(check.documents.length,required.length);
   assert.ok(check.lines.every((l:any)=>l.collectionAgent!=='无'&&l.refundAgent!=='无'));
   assert.equal((await h.db.serial(tx=>requireDesignationArchives(tx,secondId,new Date()))).length,required.length);
   if(exchange){
    await checkoutJourney(h,used,customer,other,exchange,self,secondId,details,ctx,flows);
    return req.id;
   }
   await h.post(path+'/'+req.id+'/cancel',{revision:0},customer);
  }finally{
   await h.db.vehicle.updateMany({where:{id:{in:extras}},data:{catalogPublished:false}});
   await h.db.vehicle.updateMany({where:{id:{in:[target.id,support.id]}},data:{catalogPublished:true}});
  }
  assert.equal(await h.db.bill.count({where:{orderId}}),before);
  assert.equal((await h.db.order.findUniqueOrThrow({where:{id:orderId}})).currentAssignmentId,used.assignmentId);
 }finally{
  if(checkoutFlag===undefined)delete process.env.LUXURY_BLIND_BOX_CHECKOUT_ENABLED;
  else process.env.LUXURY_BLIND_BOX_CHECKOUT_ENABLED=checkoutFlag;
  if(old===undefined)delete process.env.LUXURY_BLIND_BOX_RESERVATION_EXPIRY_ENABLED;
  else process.env.LUXURY_BLIND_BOX_RESERVATION_EXPIRY_ENABLED=old;
 }
 const cancelled=await h.post(cancel,{revision:0},customer);
 assert.equal(cancelled.offer.status,'RELEASED');
 assert.equal(await h.db.vehicleHold.count({where:{orderId,status:'HELD',kind:'LUXURY_BLIND_BOX_DESIGNATION'}}),0);
 assert.equal(cancelled.status,'CANCELLED');assert.deepEqual(await h.post(cancel,{revision:0},customer),cancelled);
 assert.deepEqual(await h.post(path,input,customer),cancelled);
 const second=await h.post(path,{...input,idempotencyKey:randomUUID()},customer);
 const decline=admin+'/'+second.id+'/decline',reason={revision:0,reason:'合成车辆安排调整'};
 await h.reject(decline,reason,h.finance,'FORBIDDEN');
 await h.reject(decline,{...reason,reason:''},h.maker,'VALIDATION');
 const declined=await h.post(decline,reason);
 assert.equal(declined.status,'DECLINED');assert.deepEqual(await h.post(decline,reason),declined);
 assert.equal((await h.get(path,customer)).items.find((v:any)=>v.id===second.id).reason,reason.reason);
 await h.reject(path+'/'+second.id+'/cancel',{revision:0},customer,'BLIND_BOX_DESIGNATION_CHANGED');
 const pending=await h.post(path,{...input,idempotencyKey:randomUUID()},customer);
 assert.equal(await h.db.bill.count({where:{orderId}}),before);
 const after=await update(false);
 assert.equal(after.holdId,null);assert.equal(after.reservedOrderId,null);
 assert.equal((await h.db.order.findUniqueOrThrow({where:{id:orderId}})).currentAssignmentId,used.assignmentId);
 return pending.id;
}
