import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import type {TestContext} from 'node:test';
import type {Vehicle} from '@prisma/client';
import {ContractPdfArtifactWriterService} from '../src/contract/contract-pdf-artifact-writer.service';
import {prepareElectronicDocument} from '../src/electronic-documents/prepare';
import {finalizeElectronicArchive} from '../src/electronic-documents/archive';
import {activateElectronicSubscription} from '../src/electronic-documents/subscription';
import {archiveAllocationDocument,requireBlindBoxDeliveryDocuments} from '../src/luxury-blindbox/allocation-signing';
import {allocationDocumentKinds,type AllocationDocumentKind} from '../src/luxury-blindbox/allocation-document-kinds';
import type {SignerRole} from '../src/electronic-documents/types';
import {recordLuxuryPointsBill} from '../src/luxury-points/financial-sources';
import {advancePaidBlindBoxOrder} from '../src/luxury-blindbox/initial-payments';
import {signingParties} from './electronic-fixtures';
import {alternateMainCar,sceneInsurance} from './luxury-scenario-fixture';
import {JourneyHarness} from './seven-module-journey-fixtures';
import {designationKind,crossDesignation,type DesignationKind} from '../src/luxury-blindbox/designation-document-kinds';
import {archiveDesignation} from '../src/luxury-blindbox/designation-documents';
import {designationJourney} from './luxury-blindbox-designation-fixture';
import {syntheticArchive} from './v31-initial-fixture';

export async function prepareRotationCars(h:JourneyHarness,first:Vehicle,deferAgreement=false){
 const owner=await h.db.vehicleOwner.create({data:{name:'合成第二出租方',address:'合成地址',contactPhone:'13800000002',
  creditCode:'91'+randomUUID().replaceAll('-','').slice(0,16).toUpperCase(),createdBy:h.maker.id,cooperationMode:'SIMPLE',status:'VERIFIED'}});
 const second=await alternateMainCar(h,first,owner.id,deferAgreement);
 await sceneInsurance(h,first.id);
 for(const [i,v] of [first,second].entries())await h.db.vehicle.update({where:{id:v.id},data:{
  plateNumber:'合成'+h.prefix.slice(-4)+i,conditionDisclosure:'合成车况查验记录',coverFileId:first.coverFileId,mediaFileIds:first.mediaFileIds,
 }});
 return {owner,second};
}

import {flexRule,flexMillis} from '../src/luxury-blindbox/flex-policy';
export async function runR4Delivery(h:JourneyHarness,ctx:TestContext,order:any,customer:any,other:any,startsAt:Date,exchange:'PAY'|'EXPIRED'|'DELIVER'|'LATE'|'RETAIN'|'PAUSE'|'FINAL'|'OVERDUE'|null=null,adjustRent=false,renewalFleet:readonly string[]=[],boundary?:'IN_USE'|'BACK'|'OUT'|'STOP'|'STOP_READY'|'EXCUSE'|'EXPIRY'){
 ctx.mock.timers.enable({apis:['Date'],now:Date.now()});
 const writer=new ContractPdfArtifactWriterService(h.db);
 // The 90 days of use plus a 15-day pause outlast the original 90-day fixture session.
 const expiration=new Date(+startsAt+(exchange==='OVERDUE'||boundary==='EXPIRY'?460:120)*86400000);
 const plan=order.finalPlanSnapshot;
 const flex=plan.blindBoxPackageSnapshot.ruleVersionId===flexRule;
 await h.db.adminSession.updateMany({where:{adminId:{in:[h.maker.id,h.finance.id,h.reviewer.id]}},data:{expiresAt:expiration}});
 await h.db.customerSession.updateMany({where:{customerId:{in:[customer.id,other.id]}},data:{expiresAt:expiration}});
 async function archive(kind:'SUBSCRIPTION'|AllocationDocumentKind|DesignationKind|'VEHICLE_SWAP'|'BLIND_BOX_CROSS_RETENTION',resourceId:string,revision:number){
  await h.db.eSignAccount.update({where:{customerId:customer.id},data:{checkedAt:new Date()}});
  const prepared=await h.db.serial(tx=>prepareElectronicDocument(tx,{kind,resourceId,revision,idempotencyKey:randomUUID()},h.maker.id,writer,{
   fontPath:process.env.CONTRACT_CJK_FONT_PATH,
   resolveParties:async(tx,id)=>{
    const v=await tx.archiveVersion.findUniqueOrThrow({where:{id}});
    return (v.partiesSnapshot as {role:SignerRole;partyId:string}[]).map(({role,partyId})=>{
     const p=signingParties().find(s=>s.role===(role==='ACTUAL_OWNER'?'OWNER':role))!;
     const cross=role==='ACTUAL_OWNER';
     return {...p,role,subjectId:partyId,providerCustomerId:'local-'+partyId,autoAuthority:null,
      signatureId:cross?'seal-actual-owner':p.signatureId,certificate:{...p.certificate,
       serialNo:'certificate-'+role,subjectHash:cross?'4'.repeat(64):p.certificate.subjectHash,
       validUntil:expiration.toISOString(),checkedAt:new Date().toISOString()}};
    });
   },
  }));
  ctx.mock.timers.tick(120000);
  const beforeLastSignature=kind==='BLIND_BOX_CROSS_RETENTION'||crossDesignation(kind)||kind==='BLIND_BOX_CROSS_ALLOCATION'||kind==='BLIND_BOX_CROSS_LESSOR'
   ?async(tx:any,taskId:string)=>{
    assert.equal(await tx.electronicSigningParty.count({where:{taskId,status:'SIGNED'}}),3);
    await tx.$executeRawUnsafe('SAVEPOINT missing_fourth_signature');
    await assert.rejects(tx.electronicSigningTask.update({where:{id:taskId},data:{status:'ARCHIVED'}}),/Every required electronic party must sign before archive/);
    await tx.$executeRawUnsafe('ROLLBACK TO SAVEPOINT missing_fourth_signature');
   }:undefined;
  await syntheticArchive(h.db,{writer},{...prepared,deferArchive:true,beforeLastSignature});
  await h.db.serial(async tx=>{
   await finalizeElectronicArchive(tx,prepared.taskId);
   const task=await tx.electronicSigningTask.findUniqueOrThrow({where:{id:prepared.taskId}});
   if(kind==='SUBSCRIPTION')await activateElectronicSubscription(tx,task);
   else if(kind==='VEHICLE_SWAP'||kind==='BLIND_BOX_CROSS_RETENTION'){
    const {activateRetention}=await import('../src/luxury-blindbox/retention-signing');
    assert.equal(await activateRetention(tx,task),true);
    assert.equal(await activateRetention(tx,task),true);
    await assert.rejects(activateRetention(tx,{...task,id:randomUUID()}),(e:any)=>e.getResponse?.().error?.code==='BLIND_BOX_RETENTION_ARCHIVE');
   }
   else if(designationKind(kind)){
    const bound={...task,kind,orderId:order.id,customerId:customer.id,contractId:task.contractId!};
    await archiveDesignation(tx,bound);
    await archiveDesignation(tx,bound);
   }
   else await archiveAllocationDocument(tx,{...task,kind,orderId:order.id,customerId:customer.id});
  });
 }
 await archive('SUBSCRIPTION',order.id,0);
 const identity=await h.db.wechatIdentity.findUniqueOrThrow({where:{customerId_appId:{customerId:customer.id,appId:order.originAppId}}});
 for(const bill of order.bills){
  await h.db.payment.create({data:{billId:bill.id,customerId:customer.id,amount:bill.amount,status:'SUCCEEDED',idempotencyKey:randomUUID(),
   appId:order.originAppId,payerOpenId:identity.openId,merchantId:'synthetic-merchant',providerTransactionId:'synthetic-'+randomUUID(),succeededAt:new Date()}});
  await h.db.bill.update({where:{id:bill.id},data:{paidAmount:bill.amount,status:'PAID'}});
 }
 assert.equal(await h.db.serial(tx=>advancePaidBlindBoxOrder(tx,order.id,new Date())),true);
 if(flex){
  const receipts=await h.db.bill.findMany({where:{orderId:order.id},include:{payments:true}});
  const first=receipts.find(b=>b.sequence===1&&b.type==='SUBSCRIPTION')!;
  for(const b of [...receipts,first])await h.db.serial(tx=>recordLuxuryPointsBill(tx,b.id,new Date()));
  const posted=await h.db.luxuryPointsJournal.findMany({where:{customerId:customer.id}});
  assert.equal(posted.length,1);
  const ledger=await h.db.luxuryPointsAccount.findUniqueOrThrow({where:{customerId:customer.id}});
  assert.equal((ledger.state as {netConsumptionFen:number}).netConsumptionFen,first.amount);
 }
 const allocation=await h.db.luxuryBlindBoxAllocation.findFirstOrThrow({where:{orderId:order.id}});
 async function drawAndSign(allocationId:string,rotation:boolean){
  const path='/customer/luxury/blind-box/allocations/'+allocationId;
  const choices=await h.get(path+'/candidates?round=FIRST',customer);
  if(rotation){
   const input={revision:choices.revision,candidateFingerprint:choices.fingerprint};
   const arrived=await h.post(path+'/acknowledge-rotation',input,customer);
   assert.equal(arrived.timely,true);
   assert.deepEqual(await h.post(path+'/acknowledge-rotation',input,customer),arrived);
   const inbox=await h.get('/customer/luxury/blind-box/rotation-notices',customer);
   const seen=inbox.items.find((item:any)=>item.allocationId===allocationId);
   assert.equal(seen.receivedAt,arrived.receivedAt);
   assert.equal(seen.status,'AWAITING_DRAW');
   const receipts=await h.db.luxuryBlindBoxRotationNotice.findMany({where:{allocationId,withdrawnAt:null}});
   assert.equal(receipts.length,1);
   assert.equal(receipts[0].candidateFingerprint,choices.fingerprint);
   assert.match(receipts[0].receiptHash!,/^[a-f0-9]{64}$/);
  }
  const draw=await h.post(path+'/draw',{revision:choices.revision,round:'FIRST',candidateFingerprint:choices.fingerprint,idempotencyKey:randomUUID()},customer);
  const disclosure=await h.get(path+'/disclosure',customer);
  await h.post(path+'/acknowledge-disclosure',{acknowledged:true,fingerprint:disclosure.fingerprint},customer);
  const confirmed=await h.post(path+'/confirm',{revision:draw.revision},customer);
  const row=await h.db.luxuryBlindBoxAllocation.findUniqueOrThrow({where:{id:allocationId}});
  const actual=await h.db.partnerAgreementVehicle.findFirstOrThrow({where:{vehicleId:row.currentVehicleId!}});
  const kinds=allocationDocumentKinds(plan.lessorSnapshot.ownerId,actual.ownerId);
  for(const kind of kinds){
   await archive(kind,allocationId,confirmed.revision);
   if(kind==='BLIND_BOX_CROSS_ALLOCATION'){
    await assert.rejects(h.db.serial(tx=>requireBlindBoxDeliveryDocuments(tx,allocationId,order.id,row.currentVehicleId!,new Date())),
     (e:any)=>e.getResponse?.().error?.code==='BLIND_BOX_DELIVERY_DOCUMENT_REQUIRED');
   }
  }
 }
 await drawAndSign(allocation.id,false);
 const calendarUrl='/luxury/blind-box/orders/'+order.id+'/segments';
 const staffCalendar=()=>h.get('/admin'+calendarUrl);
 const userCalendar=()=>h.get('/customer'+calendarUrl,customer);
 const lookup='/customer/luxury/blind-box/orders/'+order.id+'/allocations';
 const allocationSummary=await h.get(lookup,customer);
 assert.equal(allocationSummary.serviceCalendarVersion,1);
 assert.ok(allocationSummary.items.some((row:any)=>row.id===allocation.id&&row.ruleVersionId===plan.blindBoxPackageSnapshot.ruleVersionId));
 await h.reject(lookup,undefined,other,'NOT_FOUND');
 const pre=await staffCalendar();
 assert.equal(pre.total,plan.months);assert.equal(pre.minimum,3);
 if(flex){
  assert.equal(pre.ruleVersionId,flexRule);
  assert.equal(pre.balance.firstAt,null);
  assert.equal(pre.balance.expiresAt,null);
  assert.equal(pre.balance.paidLeftMs,flexMillis.period);
  assert.equal(pre.balance.paidMonths,1);
  assert.equal(pre.balance.totalLeftMs,plan.months*flexMillis.period);
 }
 assert.equal(pre.segments[0].state,'NOT_DELIVERED');assert.deepEqual(pre.segments[0].months,[]);
 await h.reject('/customer'+calendarUrl,undefined,other,'NOT_FOUND');
 assert.equal(await h.db.luxuryBlindBoxCustody.count({where:{orderId:order.id}}),0);
 ctx.mock.timers.setTime(+startsAt+(exchange==='RETAIN'||exchange==='PAUSE'?0:60_000));
 const physical='/admin/luxury/blind-box/orders/'+order.id+'/handovers';
 async function deliver(allocationId:string,readingKm:number){
  await h.db.eSignAccount.update({where:{customerId:customer.id},data:{checkedAt:new Date()}});
  const file=await h.proof(h.maker,'evidence',true);
  const receipt={direction:'DELIVERY',allocationId,actualAt:new Date().toISOString(),readingKm,
   location:'本地交接场地',inspection:'现场检查原始记录',fileIds:[file.id],idempotencyKey:randomUUID()};
  const sent=await h.post(physical,receipt);
  assert.deepEqual(await h.post(physical,receipt),sent);
  assert.equal(await h.db.luxuryBlindBoxCustody.count({where:{allocationId}}),0);
  const view=await h.get('/customer/handovers/'+sent.id,customer);
  await h.reject('/customer/handovers/'+sent.id,undefined,other,'NOT_FOUND');
  await h.reject('/customer/files/'+file.id,undefined,other,'NOT_FOUND');
  assert.equal((await h.raw('/customer/files/'+file.id,undefined,customer)).status,200);
  await h.post('/customer/handovers/'+sent.id+'/confirm',{revision:view.revision,manifestHash:view.manifestHash,readFileIds:[file.id],fileIds:[],
   idempotencyKey:randomUUID(),documentId:view.onlineRecord.documentId,termsVersion:view.onlineRecord.termsVersion,termsHash:view.onlineRecord.termsHash,termsAccepted:true},customer);
  const accepted=await h.db.handover.findUniqueOrThrow({where:{id:sent.id}});
  await h.post('/admin/handovers/'+sent.id+'/complete',{revision:accepted.revision,idempotencyKey:randomUUID()});
  const used=await h.db.luxuryBlindBoxCustody.findFirstOrThrow({where:{orderId:order.id,returnedAt:null}});
  assert.equal(+used.deliveredAt,Date.parse(receipt.actualAt));
  assert.equal(+used.rotationDueAt-+used.deliveredAt,720*3600000);
  return used;
 }
 const b02=plan.blindBoxPackageSnapshot.documents.allocation.id;
 await h.db.legalDocument.update({where:{id:b02},data:{status:'RETIRED'}});
 const used=await deliver(allocation.id,600).finally(()=>h.db.legalDocument.update({where:{id:b02},data:{status:'PUBLISHED'}}));
 assert.equal(+used.rotationDueAt-+used.noticeDueAt!,72*3600000);
 const currentMonths=await h.db.usagePeriod.findMany({where:{orderId:order.id},orderBy:{sequence:'asc'}});
 const {drawUsageBoundary}=await import('../src/luxury-blindbox/usage-clock');
 const firstClock=drawUsageBoundary(currentMonths[0])!;
 assert.equal(firstClock.start,+used.deliveredAt);
 assert.equal(firstClock.deliveryId,used.deliveryHandoverId);
 assert.equal(firstClock.reservationId,used.segmentReservationId);
 const windows=await h.db.usageSegment.findMany({where:{assignmentId:used.assignmentId},orderBy:{startAt:'asc'}});
 assert.deepEqual(windows.map(s=>+s.startAt),currentMonths.map(p=>drawUsageBoundary(p)!.start));
 async function retain(current:typeof used){
   const base='/admin/luxury/blind-box/orders/'+order.id;
   const customerOffers='/customer/luxury/blind-box/orders/'+order.id+'/retentions';

   const owner=await h.db.partnerAgreementVehicle.findFirstOrThrow({where:{vehicleId:current.vehicleId}});
   const cross=owner.ownerId!==plan.lessorSnapshot.ownerId;
   const end=new Date(+current.rotationDueAt+120*60_000);
   const request={custodyId:current.id,startsAt:current.rotationDueAt.toISOString(),endsAt:end.toISOString(),
    handoverLocation:'本地换车场地',idempotencyKey:randomUUID()};
   let offered:{id:string};
   if(flex){
    const path='/luxury/blind-box/orders/'+order.id+'/flex-stay';
    const my='/customer'+path,ops='/admin'+path;
    await h.reject(my,undefined,other,'NOT_FOUND');
    await h.reject(ops,undefined,h.finance,'FORBIDDEN');
    const view=await h.get(my,customer);
    assert.equal(view.state,'AVAILABLE');
    assert.equal(view.startsAt,+current.rotationDueAt);
    assert.equal(view.through,+current.segmentEndAt);
    assert.doesNotMatch(JSON.stringify(view),/orderId|custodyId|archiveVersion|contractId|agreementId|vehicleId|deliveryId|customerId|cooperation/i);
    const command=(v:any,action:string,add:object={})=>({revision:v.revision,sourceHash:v.sourceHash,action,idempotencyKey:randomUUID(),...add});
    const intent=()=>h.get(my,customer).then((v:any)=>command(v,'REQUEST',{endsAt:+end}));
    const first=await intent();
    await h.reject(my,{...first,endsAt:view.startsAt},customer,'DRAW_STAY_TIME');
    await h.reject(my,{...first,endsAt:view.through+1},customer,'DRAW_STAY_TIME');
    await h.reject(my,first,other,'NOT_FOUND');
    const [a,b]=await Promise.all([h.post(my,first,customer),h.post(my,first,customer)]);
    assert.deepEqual(a,b);assert.equal(a.state,'REQUESTED');
    await h.reject(my,{...first,endsAt:+end+1},customer,'IDEMPOTENCY_CONFLICT');
    assert.equal(await h.db.luxuryBlindBoxRetention.count({where:{custodyId:current.id}}),0);
    assert.equal(await h.db.bill.count({where:{orderId:order.id}}),2);
    const stale=await h.get(ops);
    assert.equal(stale.estimatedFen,8325);
    assert.equal(stale.custodyId,current.id);
    const marked=await h.get(base+'/custody');
    assert.equal(marked.pendingStay,current.id);
    await h.post(my,command(a,'WITHDRAW'),customer);
    const place={handoverLocation:request.handoverLocation};
    await h.reject(ops,command(stale,'OFFER',place),h.maker,'REVISION_CONFLICT');
    await h.post(my,await intent(),customer);
    const second=await h.get(ops);
    await h.post(ops,command(second,'DECLINE',{reason:'测试档期不符'}));
    const declined=await h.get(my,customer);
    assert.equal(declined.state,'DECLINED');
    assert.equal(declined.reason,'测试档期不符');
    await h.post(my,await intent(),customer);
    const pending=await h.get(ops);
    await h.reject(base+'/retentions',request,h.maker,'DRAW_STAY_PENDING');
    const action=command(pending,'OFFER',place);
    await h.reject(ops,{...action,sourceHash:'a'.repeat(64)},h.maker,'DRAW_STAY_CHANGED');
    const result=await h.post(ops,action);
    assert.deepEqual(await h.post(ops,action),result);
    const mine=await h.get(my,customer);
    assert.equal(mine.state,'OFFERED');
    assert.equal(mine.estimatedFen,8325);
    assert.equal(mine.offerId,result.offerId);
    assert.equal((await h.get(base+'/custody')).pendingStay,null);
    assert.equal(await h.db.bill.count({where:{orderId:order.id}}),2);
    offered={id:mine.offerId};
   }else{
    offered=await h.post(base+'/retentions',request);
    assert.deepEqual(await h.post(base+'/retentions',request),offered);
   }
   await h.reject(customerOffers,undefined,other,'NOT_FOUND');
   const item=(await h.get(customerOffers,customer)).items.find((r:any)=>r.id===offered.id);
   assert.equal(item.signingKind,cross?'BLIND_BOX_CROSS_RETENTION':'VEHICLE_SWAP');
   assert.equal(item.estimatedFen,8325);
   assert.equal(item.vin,current.vin);
   const actual=await h.db.vehicleOwner.findUniqueOrThrow({where:{id:owner.ownerId}});
   assert.equal(item.ownerName,actual.name);
   assert.equal(item.subscriptionOwnerName,cross?plan.partiesSnapshot.find((p:any)=>p.role==='OWNER').name:undefined);
   assert.equal(item.source,undefined);
   assert.doesNotMatch(JSON.stringify(item),/shareBps|fixedRent|cooperationVersionId|agreementHash/);
   const accept={revision:item.revision,sourceHash:item.sourceHash,idempotencyKey:randomUUID()};
   const confirm=customerOffers+'/'+item.id+'/confirm';
   await h.reject(confirm,accept,other,'NOT_FOUND');
   const confirmed=await h.post(confirm,accept,customer);
   assert.deepEqual(await h.post(confirm,accept,customer),confirmed);
   assert.equal(confirmed.status,'AWAITING_SIGNATURE');
   const {resolveElectronicPreparation}=await import('../src/electronic-documents/prepare');
   await assert.rejects(h.db.serial(tx=>resolveElectronicPreparation(tx,cross?'VEHICLE_SWAP':'BLIND_BOX_CROSS_RETENTION',item.id)),
    (e:any)=>e.getResponse?.().error?.code==='BLIND_BOX_RETENTION_PARTIES');
   const before=await h.db.bill.count({where:{orderId:order.id}});
   await archive(item.signingKind,item.id,confirmed.revision);
   const signed=await h.db.luxuryBlindBoxRetention.findUniqueOrThrow({where:{id:item.id}});
   assert.equal(signed.status,'EFFECTIVE');
   assert.equal(signed.ownerId,owner.ownerId);
   const task=await h.db.electronicSigningTask.findUniqueOrThrow({where:{contractId:signed.contractId!},include:{parties:true}});
   assert.equal(task.ownerId,plan.lessorSnapshot.ownerId);
   assert.equal(task.parties.length,cross?4:3);
   assert.equal(task.parties.every(p=>p.mode==='MANUAL'&&p.status==='SIGNED'),true);
   assert.equal(task.parties.find(p=>p.role==='ACTUAL_OWNER')?.subjectId,cross?owner.ownerId:undefined);
   const path=base+'/retentions/'+item.id+'/settle';
   await h.reject(path,{},h.reviewer,'BLIND_BOX_RETENTION_RETURN');
   assert.equal(await h.db.bill.count({where:{orderId:order.id}}),before);
   const unchanged=await h.db.luxuryBlindBoxCustody.findUniqueOrThrow({where:{id:current.id}});
   assert.equal(+unchanged.rotationDueAt,+current.rotationDueAt);
   assert.equal(unchanged.returnedAt,null);
   async function settle(minutes:number,fen:number){
    const result=await h.post(path,{},h.reviewer);
    assert.deepEqual(await h.post(path,{},h.reviewer),result);
    assert.equal(result.actualMinutes,minutes);
    assert.equal(result.amountFen,fen);
    const settlement=await h.db.luxuryBlindBoxRetentionSettlement.findUniqueOrThrow({where:{custodyId:current.id}});
    assert.equal(settlement.billId,result.billId);
    const listed=(await h.get(customerOffers,customer)).items.find((r:any)=>r.id===item.id);
    assert.equal(listed.estimatedFen,8325);
    assert.deepEqual(listed.statement,{actualMinutes:minutes,amountFen:fen,termCount:1});
    assert.equal(listed.billId,result.billId);
    assert.equal((settlement.source as any).vehicleId,current.vehicleId);
    assert.equal((await h.db.bill.findUniqueOrThrow({where:{id:result.billId}})).amount,fen);
    const query=new URLSearchParams({vehicleId:current.vehicleId,assignmentId:current.assignmentId,agreementVersionId:owner.agreementVersionId});
    const route='/admin/partners/'+owner.ownerId+'/additional-rent?'+query;
    const waiting=await h.get(route);
    assert.equal(waiting.result.state,'FUNDS');
    assert.equal(waiting.result.line,undefined);
    const receipt=await h.db.payment.create({data:{billId:result.billId,customerId:customer.id,amount:fen,status:'SUCCEEDED',idempotencyKey:randomUUID(),
     appId:order.originAppId,payerOpenId:identity.openId,merchantId:'synthetic-merchant',providerTransactionId:'synthetic-'+randomUUID(),succeededAt:new Date()}});
    await h.db.bill.update({where:{id:result.billId},data:{paidAmount:fen,status:'PAID'}});
    const response=await h.get(route);
    assert.equal(response.result.state,'READY');
    assert.equal(response.result.kind,'RETENTION');
    assert.equal(response.result.line.minutes,minutes);
    assert.equal(response.result.line.basisFen,fen);
    assert.equal(response.result.line.partnerFen,minutes===120?6327:1582);
    assert.equal(response.result.line.serviceFen+response.result.line.transportFen,0);
    assert.equal(response.result.line.sourceHash,(await h.get(route)).result.line.sourceHash);
    await h.db.payment.update({where:{id:receipt.id},data:{reconciliationRequired:true}});
    assert.equal((await h.get(route)).result.state,'FUNDS');
    await h.db.payment.update({where:{id:receipt.id},data:{reconciliationRequired:false}});
   }
   return {end,cross,settle};
 }
 async function checkOverdue(base:string,deadline:Date){
  const context=await h.get(base,h.reviewer);
  assert.equal(context.settled,false);
  assert.equal(context.events[0].excludedMinutes,180);
  assert.equal(context.notices.length,1);
  assert.equal(context.notices[0].timely,true);
  const evidenceFileId=(await h.proof(h.reviewer,'evidence',true)).id;
  const minute=(n:number)=>new Date(+deadline+n*60000).toISOString();
  const invoiced={startsAt:minute(0),endsAt:minute(180),kind:'CUSTOMER',reason:'确认候选和交接有效且客户未依约还车',evidenceFileId};
  const unavailable={...invoiced,startsAt:minute(30),endsAt:minute(90),kind:'CANNOT_RECEIVE',reason:'供方暂时无法接车'};
  const facts={intervals:[invoiced,unavailable]};
  await h.reject(base+'/preview',{...facts,amountFen:1},h.reviewer);
  await h.reject(base+'/preview',{intervals:[{...invoiced,evidenceFileId:randomUUID()}]},h.reviewer,'BLIND_BOX_ROTATION_EVIDENCE');
  await h.reject(base+'/preview',{intervals:[{...invoiced,startsAt:minute(-1)}]},h.reviewer,'BLIND_BOX_OVERDUE_PERIOD');
  const preview=await h.post(base+'/preview',facts,h.reviewer);
  assert.equal(preview.amountFen,4163);
  assert.equal(preview.events[0].graceMinutes,60);
  assert.equal(preview.events[0].billableMinutes,60);
  assert.equal(preview.events[0].excludedMinutes,60);
  const approval={...facts,confirmed:true,sourceHash:preview.sourceHash};
  await h.reject(base+'/settle',{...approval,intervals:[invoiced]},h.reviewer,'BLIND_BOX_ROTATION_SOURCE_CHANGED');
  await h.reject(base+'/settle',approval,h.finance,'FORBIDDEN');
  await h.reject(base+'/settle',approval,h.maker,'FORBIDDEN');
  await h.reject(base+'/settle',{...approval,confirmed:false},h.reviewer);
  const approve=()=>h.post(base+'/settle',approval,h.reviewer);
  const [one,two]=await Promise.all([approve(),approve()]);
  assert.deepEqual(one,two);
  assert.equal(one.amountFen,4163);assert.ok(one.billId&&one.settled);
  assert.equal((await h.get(base,h.reviewer)).billId,one.billId);
  const overdueWhere={orderId:order.id,type:'BLIND_BOX_ROTATION_OVERDUE'};
  const [overdueBill]=await h.db.bill.findMany({where:overdueWhere});
  assert.equal(await h.db.bill.count({where:overdueWhere}),1);
  assert.equal(overdueBill.id,one.billId);assert.equal(overdueBill.amount,4163);assert.equal(overdueBill.status,'PENDING');
  const {guardRotationOverdueBill}=await import('../src/luxury-blindbox/rotation-settlement');
  await h.db.serial(tx=>guardRotationOverdueBill(tx,overdueBill,order,new Date()));
  await assert.rejects(h.db.serial(tx=>guardRotationOverdueBill(tx,{...overdueBill,amount:4164},order,new Date())));
  const path='/customer/luxury/blind-box/orders/'+order.id+'/rotation-settlements';
  await h.reject(path,undefined,other,'NOT_FOUND');
  const summary=await h.get(path,customer);
  assert.equal(summary.items.length,1);
  assert.equal(summary.items[0].orderId,order.id);
  assert.equal(summary.items[0].billId,one.billId);assert.equal(summary.items[0].amountFen,4163);
  assert.deepEqual(summary.items[0].events,preview.events);
  assert.deepEqual(summary.items[0].notices,preview.notices);
  assert.deepEqual(summary.items[0].exclusions,[{startsAt:minute(30),endsAt:minute(90),kind:'CANNOT_RECEIVE'}]);
  assert.doesNotMatch(JSON.stringify(summary),/candidateFingerprint|allocationId|vehicleId|供方暂时无法接车/);
  assert.doesNotMatch(JSON.stringify(summary),/customerId|sourceHash|evidenceFileId|reviewedBy|通知原件|reason|receiptHash/);
  // Local callback facts only. No gateway method or live account is invoked.
  const {BillingService}=await import('../src/billing/billing');
  const service=new BillingService(h.db,h.payment,()=>new Date());
  const customerKey={appId:order.originAppId,payerOpenId:identity.openId,merchantId:'synthetic-merchant'};
  const receipt=await h.db.payment.create({data:{billId:one.billId,customerId:customer.id,amount:4163,status:'PENDING',
   idempotencyKey:randomUUID(),...customerKey}});
  const factsPaid={...customerKey,amount:4163,transactionId:'b08-synthetic-'+randomUUID(),status:'SUCCEEDED' as const,succeededAt:new Date().toISOString()};
  const postings=await h.db.luxuryPointsJournal.count({where:{customerId:customer.id}});
  await assert.rejects(service.settle(receipt.id,{...factsPaid,amount:4164}));
  await assert.rejects(service.settle(receipt.id,{...factsPaid,payerOpenId:'not-this-customer'}));
  const recorded=await service.settle(receipt.id,factsPaid);
  assert.equal(recorded.reconciliationRequired,false,recorded.reconciliationReason??'');
  await service.settle(receipt.id,factsPaid);
  const paid=await h.db.bill.findUniqueOrThrow({where:{id:one.billId}});
  assert.equal(paid.status,'PAID');assert.equal(paid.paidAmount,4163);
  assert.equal(await h.db.partnerRevenueEvent.count({where:{paymentId:receipt.id}}),0);
  assert.equal(await h.db.luxuryPointsJournal.count({where:{customerId:customer.id}}),postings);
  await h.reject('/admin/bills',{orderId:order.id,type:'EXTRA_FEE',description:'同一时段迟还附加费',amount:10000,dueDate:minute(180).slice(0,10),
   fileIds:[evidenceFileId],idempotencyKey:randomUUID()},h.reviewer,'BLIND_BOX_ROTATION_FEE_MANAGED');
  return overdueWhere;
 }
 if(flex){
  assert.equal(currentMonths.length,1);
  assert.equal(firstClock.end,+used.deliveredAt+flexMillis.period);
  assert.equal(+used.segmentEndAt,+used.deliveredAt+plan.months*flexMillis.period);
  const renewal='/customer/luxury/blind-box/orders/'+order.id+'/advance';
  const readAdvance=()=>h.get(renewal,customer);
  async function payMonth(quote:{sequence:number;state:string;sourceHash:string;amountFen:number}){
   assert.equal(quote.state,'DUE');
   const body={sequence:quote.sequence,sourceHash:quote.sourceHash,idempotencyKey:randomUUID()};
   const charge=await h.post(renewal,body,customer);
   assert.deepEqual(await h.post(renewal,body,customer),charge);
   assert.equal(charge.amountFen,quote.amountFen);
   const {BillingService}=await import('../src/billing/billing');
   const service=new BillingService(h.db,h.payment,()=>new Date());
   const channel={appId:order.originAppId,payerOpenId:identity.openId,merchantId:'synthetic-merchant'};
   const payment=await h.db.payment.create({data:{billId:charge.billId,customerId:customer.id,amount:quote.amountFen,status:'PENDING',
    idempotencyKey:randomUUID(),...channel}});
   ctx.mock.timers.tick(1000);
   const paid={...channel,amount:quote.amountFen,transactionId:'r5-next-'+randomUUID(),status:'SUCCEEDED' as const,succeededAt:new Date().toISOString()};
   const settled=await service.settle(payment.id,paid);
   assert.equal(settled.reconciliationRequired,false,settled.reconciliationReason??'');
   await service.settle(payment.id,paid);
   assert.equal((await readAdvance()).state,'PREPAID');
  }
  const customerPause='/customer/luxury/blind-box/orders/'+order.id+'/flex-pause';
  const staffPause='/admin/luxury/blind-box/orders/'+order.id+'/flex-pause';
  if(boundary==='EXCUSE'){
   await designationJourney(h,used,customer,other,archive,'DELIVER',ctx,{sign:drawAndSign,deliver,excuse:true});
   const end=+used.deliveredAt+4*flexMillis.day;
   const receipt=await h.get(customerPause,customer);
   assert.equal(receipt.state,'PAUSED');
   assert.equal(receipt.effectiveAt,end);
   assert.equal(receipt.earliestResumeAt,end);
   const b=(await userCalendar()).balance;
   assert.equal(b.state,'PAUSED');
   assert.equal(b.usedMs,4*flexMillis.day);
   assert.equal(b.paidLeftMs,26*flexMillis.day);
   assert.equal(b.totalLeftMs,86*flexMillis.day);
   assert.equal(b.paidMonths,1);
   assert.equal(h.esignCalls+h.externalCalls,0);
   return;
  }
  if(exchange==='DELIVER'&&(boundary==='STOP'||boundary==='STOP_READY')){
   const end=+used.deliveredAt+flexMillis.period;
   await designationJourney(h,used,customer,other,archive,exchange,ctx,{sign:drawAndSign,deliver,
    pause:{prebook,prepared:boundary==='STOP_READY'}});
   const receipt=await h.get(customerPause,customer);
   assert.equal(receipt.state,'PAUSED');
   assert.equal(receipt.effectiveAt,end);
   assert.equal(receipt.earliestResumeAt,end+7*flexMillis.day);
   const b=(await userCalendar()).balance;
   assert.equal(b.continuousMs,flexMillis.period);
   assert.equal(b.totalLeftMs,2*flexMillis.period);
   assert.equal(b.paidLeftMs,0);
   assert.equal(b.paidMonths,1);
   const back=await bookResume(end,0);
   const next=await readAdvance();
   assert.equal(next.kind,'RESUME');
   assert.equal(next.sequence,2);
   await payMonth(next);
   const resumed=await deliver(back.id,900);
   assert.equal(+resumed.rotationDueAt,+resumed.deliveredAt+flexMillis.period);
   const live=(await userCalendar()).balance;
   assert.equal(live.state,'ACTIVE');
   assert.equal(live.continuousMs,0);
   assert.equal(live.paidLeftMs,flexMillis.period);
   assert.equal(live.totalLeftMs,2*flexMillis.period);
   assert.equal(live.expiresAt,b.expiresAt);
   assert.equal(h.esignCalls+h.externalCalls,0);
   return;
  }
  if(exchange==='LATE'||exchange==='DELIVER'){
   const options=await h.get('/customer/luxury/blind-box/orders/'+order.id+'/designations',customer);
   assert.equal(Date.parse(options.current.paidUntil),+used.deliveredAt+flexMillis.period);
   await designationJourney(h,used,customer,other,archive,exchange,ctx,{sign:drawAndSign,deliver,adjustRent,
    crossing:boundary&&boundary!=='STOP'&&boundary!=='STOP_READY'?{boundary,pay:async()=>{
     const due=await readAdvance();
     assert.equal(due.state,'DUE','足额用完首月且有合格车辆才能启用次月');
     assert.equal(due.kind,boundary==='OUT'?'OUTBOUND':boundary==='BACK'?'RECOVERY':'DESIGNATED');
     assert.equal(due.sequence,2);
     await payMonth(due);
     return due.amountFen;
    }}:undefined});
   const live=await userCalendar();
   const last=await h.db.luxuryBlindBoxCustody.findFirstOrThrow({where:{orderId:order.id,returnedAt:null}});
   assert.equal(live.balance.state,'ACTIVE');
   assert.equal(live.balance.paidMonths,boundary?2:1);
   assert.equal(live.balance.continuousMs,live.balance.usedMs);
   assert.ok(live.balance.continuousMs>flexMillis.day);
   assert.equal(live.balance.paidLeftMs,Math.max(0,(boundary?2:1)*flexMillis.period-live.balance.usedMs));
   assert.equal(live.balance.totalLeftMs,3*flexMillis.period-live.balance.usedMs);
   assert.equal(live.balance.firstAt,+used.deliveredAt);
   assert.equal(live.balance.rotationAt,+last.deliveredAt+flexMillis.period);
   assert.equal(h.esignCalls+h.externalCalls,0);
   return;
  }
  ctx.mock.timers.setTime(+used.deliveredAt+10*flexMillis.day);
  const admin=await staffCalendar(),customerView=await userCalendar();
  assert.deepEqual(customerView.balance,admin.balance);
  assert.equal(customerView.orderId,undefined);
  assert.equal(customerView.balance.validityMonths,plan.months===12?15:12);
  assert.equal(customerView.balance.rotationAt,+used.rotationDueAt);
  assert.equal(customerView.balance.firstAt,+used.deliveredAt);
  assert.equal(customerView.balance.usedMs,10*flexMillis.day);
  assert.equal(customerView.balance.paidLeftMs,20*flexMillis.day);
  assert.equal(customerView.balance.totalLeftMs,(plan.months*30-10)*flexMillis.day);
  assert.equal(await h.db.bill.count({where:{orderId:order.id}}),2);
  await h.reject(renewal,undefined,other,'NOT_FOUND');
  assert.equal((await readAdvance()).state,'PREPAID');
  async function prebook(plannedAt:number){
   ctx.mock.timers.setTime(plannedAt-72*flexMillis.hour);
   const fresh=await h.get(customerPause,customer);
   assert.equal(fresh.state,'NONE');
   assert.equal(fresh.actions.includes('REQUEST'),true);
   assert.equal(fresh.window.from,plannedAt);
   await h.reject(customerPause,undefined,other,'NOT_FOUND');
   await h.reject(staffPause,undefined,h.finance,'FORBIDDEN');
   assert.doesNotMatch(JSON.stringify(fresh),/customerId|contractId|orderId|allocationId|partyId|reservationId|receiptEventId|vehicleId/);
   const request={action:'REQUEST',plannedAt,sourceHash:fresh.sourceHash,revision:fresh.revision,idempotencyKey:randomUUID()};
   await h.reject(customerPause,{...request,plannedAt:plannedAt-1},customer,'DRAW_PAUSE_WINDOW');
   await h.reject(customerPause,request,other,'NOT_FOUND');
   const [one,two]=await Promise.all([h.post(customerPause,request,customer),h.post(customerPause,request,customer)]);
   assert.deepEqual(one,two);
   assert.equal(one.state,'REQUESTED');
   assert.equal(one.plannedAt,plannedAt);
   assert.equal(one.requestedAt,Date.now());
   const review=await h.get(staffPause,h.maker);
   assert.equal(review.plannedAt,plannedAt);
   const approve={action:'APPROVE',sourceHash:review.sourceHash,revision:review.revision,
    receiver:'合成服务点',location:'本地换车场地',idempotencyKey:randomUUID()};
   await h.reject(staffPause,{...approve,revision:0},h.maker,'REVISION_CONFLICT');
   await h.reject(staffPause,{...approve,sourceHash:'0'.repeat(64)},h.maker,'DRAW_PAUSE_CHANGED');
   const confirmed=await h.post(staffPause,approve);
   assert.deepEqual(await h.post(staffPause,approve),confirmed);
   assert.equal(confirmed.state,'APPROVED');
   const agreed=await h.get(customerPause,customer);
   assert.equal(agreed.location,approve.location);
   assert.equal(agreed.effectiveAt,null);
   assert.equal((await userCalendar()).balance.state,'ACTIVE');
  }
  async function checkPause(allocationId:string,at:number,km:number,paid:number,remaining:number,bills:number){
   ctx.mock.timers.setTime(at);
   assert.equal((await userCalendar()).balance.state,'ACTIVE');
   assert.equal((await h.get(customerPause,customer)).effectiveAt,null);
   await receive(allocationId,'SEGMENT_RETURN',km);
   const receipt=await h.get(customerPause,customer);
   assert.equal(receipt.state,'PAUSED');
   assert.equal(receipt.effectiveAt,at);
   assert.equal(receipt.earliestResumeAt,at+7*flexMillis.day);
   ctx.mock.timers.tick(5*flexMillis.day);
   const after=await userCalendar();
   assert.equal(after.balance.state,'PAUSED');
   assert.equal(after.balance.paidLeftMs,paid*flexMillis.day);
   assert.equal(after.balance.totalLeftMs,remaining*flexMillis.day);
   assert.equal(after.balance.earliestResumeAt,receipt.earliestResumeAt);
   assert.equal(after.balance.firstAt,+used.deliveredAt);
   assert.equal(after.balance.expiresAt,customerView.balance.expiresAt);
   assert.equal(after.balance.rotationAt,null);
   assert.equal((await readAdvance()).state,paid?'PREPAID':'PAUSED');
   await h.reject(renewal,{sequence:bills,sourceHash:'0'.repeat(64),idempotencyKey:randomUUID()},customer,'DRAW_ADVANCE_NOT_DUE');
   assert.equal(await h.db.bill.count({where:{orderId:order.id}}),bills);
   assert.equal(await h.db.luxuryDrawPause.count({where:{orderId:order.id}}),3);
   assert.equal(await h.db.luxuryBlindBoxCustody.count({where:{orderId:order.id,returnedAt:null}}),0);
   assert.deepEqual((await staffCalendar()).balance,after.balance);
   return after;
  }
  async function bookResume(returned:number,paidDays:number){
   const base='/luxury/blind-box/orders/'+order.id+'/flex-resume';
   const path='/customer'+base,staff='/admin'+base;
   const get=()=>h.get(path,customer);
   await h.reject(path,undefined,other,'NOT_FOUND');
   await h.reject(staff,undefined,h.finance,'FORBIDDEN');
   const scheduling='luxury-scene-scheduling-v1';
   const previous=await h.db.legalDocument.findFirst({where:{type:scheduling},orderBy:{version:'desc'}});
   if(!previous){
    const blocked=await get();
    assert.equal(blocked.state,'CALENDAR_REQUIRED');
    assert.deepEqual(blocked.actions,[]);
    await h.db.legalDocument.create({data:{type:scheduling,status:'PUBLISHED',version:1,title:'隔离核对工作日历',confirmedBy:h.maker.id,
     confirmedAt:new Date(Date.now()-10),publishedAt:new Date(),content:JSON.stringify({
      schema:'LUXURY_SCENE_SCHEDULING_V1',scarcityByOfferVersion:{fixture:false},calendar:{
       fromDate:'2025-01-01',throughDate:'2040-12-31',workingDates:[],closedDates:[]}})}});
   }
   const plannedAt=returned+(exchange==='OVERDUE'?340:15)*flexMillis.day;
   const fresh=await get();
   assert.equal(fresh.state,'AVAILABLE');
   assert.deepEqual(fresh.actions,['REQUEST']);
   assert.equal(fresh.paidLeftMs,paidDays*flexMillis.day);
   assert.doesNotMatch(JSON.stringify(fresh),/customerId|contractId|orderId|partyId|reservationId|receiptEventId|vehicleId|pauseId|packageHash/);
   const ask={action:'REQUEST',plannedAt,scarce:false,location:'本地交接场地',sourceHash:fresh.sourceHash,revision:fresh.revision,idempotencyKey:randomUUID()};
   await h.reject(path,{...ask,plannedAt:fresh.window.from-1},customer,'DRAW_RESUME_WINDOW');
   await h.reject(path,ask,other,'NOT_FOUND');
   const pending=await h.post(path,ask,customer);
   assert.deepEqual(await h.post(path,ask,customer),pending);
   assert.equal(pending.state,'REQUESTED');
   const withdraw={action:'WITHDRAW',sourceHash:pending.sourceHash,revision:pending.revision,idempotencyKey:randomUUID()};
   const reset=await h.post(path,withdraw,customer);
   assert.ok(reset.actions.includes('REQUEST'));
   await h.reject(path,{...ask,idempotencyKey:randomUUID()},customer,'REVISION_CONFLICT');
   const retry={...ask,sourceHash:reset.sourceHash,revision:reset.revision,idempotencyKey:randomUUID()};
   await h.post(path,retry,customer);
   if(exchange==='FINAL'){
    const review=await h.get(staff);
    const arranged=await h.post(staff,{action:'APPROVE',sourceHash:review.sourceHash,revision:review.revision,receiver:'本地接车点',
     returnLocation:'本地交还场地',idempotencyKey:randomUUID()});
    const where={blindBoxAllocationId:arranged.allocationId,status:'HELD'};
    assert.equal(await h.db.vehicleHold.count({where}),1);
    const cancel={action:'CANCEL',sourceHash:arranged.sourceHash,revision:arranged.revision,
     reason:'尚未抽取，交接时间有变',idempotencyKey:randomUUID()};
    const available=await h.post(staff,cancel);
    assert.deepEqual(await h.post(staff,cancel),available);
    assert.equal(available.state,'AVAILABLE');
    assert.equal(await h.db.vehicleHold.count({where}),0);
    assert.equal(await h.db.bill.count({where:{orderId:order.id}}),4);
    const again=await get();
    await h.post(path,{...retry,revision:again.revision,sourceHash:again.sourceHash,idempotencyKey:randomUUID()},customer);
   }
   const review=await h.get(staff);
   assert.equal(review.plannedAt,plannedAt);
   assert.ok(review.actions.includes('APPROVE'));
   const ok={action:'APPROVE',sourceHash:review.sourceHash,revision:review.revision,receiver:'隔离交接人员',
    returnLocation:'本地交还场地',idempotencyKey:randomUUID()};
   await h.reject(staff,{...ok,sourceHash:'f'.repeat(64)},h.maker,'DRAW_RESUME_CHANGED');
   if(exchange==='OVERDUE'){
    // Original annual policies will not cover month 13. The failed approval
    // leaves the reservation unconfirmed until the correct fleet is insured.
    await h.reject(staff,ok,h.maker,'DRAW_RESUME_NO_STOCK');
    ctx.mock.timers.setTime(plannedAt-10*flexMillis.day);
    for(const car of renewalFleet)await sceneInsurance(h,car);
   }
   const approved=await h.post(staff,ok);
   assert.deepEqual(await h.post(staff,ok),approved);
   assert.equal(approved.state,'APPROVED');
   assert.ok(approved.allocationId);
   const current=await get();
   assert.equal(current.allocationId,approved.allocationId);
   assert.equal(current.location,ask.location);
   const id=current.allocationId;
   const list=await h.get('/customer/luxury/blind-box/orders/'+order.id+'/allocations',customer);
   const item=list.items.find((x:any)=>x.id===id);
   assert.equal(item.kind,'RESUME');
   assert.equal(item.location,ask.location);
   assert.equal(Date.parse(item.startsAt),plannedAt);
   assert.equal(Date.parse(item.endsAt),plannedAt+Math.min(fresh.totalLeftMs,flexMillis.period));
   await drawAndSign(id,false);
   const first=await h.db.luxuryBlindBoxDraw.findFirstOrThrow({where:{allocationId:id}});
   assert.equal(first.round,'FIRST');
   assert.equal(first.pointsSpent,0);
   const frozen=await h.db.luxuryBlindBoxAllocation.findUniqueOrThrow({where:{id}});
   const proof=frozen.readinessSnapshot as any;
   assert.equal(proof.kind,'R5_RESUME');
   assert.equal(proof.position.paidLeftMs,paidDays*flexMillis.day);
   assert.equal((await userCalendar()).balance.state,'PAUSED');
   assert.equal((await readAdvance()).state,paidDays?'PREPAID':'PAUSED');
   ctx.mock.timers.setTime(plannedAt);
   assert.equal((await userCalendar()).balance.state,'PAUSED');
   return {plannedAt,id,get};
  }
  if(exchange==='RETAIN'){
   const stay=await retain(used),due=+used.rotationDueAt;
   assert.equal(+stay.end,due+120*60_000);
   const kept=(await userCalendar()).balance;
   assert.equal(kept.rotationAt,due);
   assert.equal(kept.retainedUntil,+stay.end);
   assert.equal((await h.get(customerPause,customer)).directAt,+stay.end);
   const rotation=await h.post('/admin/luxury/blind-box/orders/'+order.id+'/rotations',
    {custodyId:used.id,exchangeAt:stay.end.toISOString(),handoverLocation:'本地换车场地'});
   await drawAndSign(rotation.id,true);
   ctx.mock.timers.setTime(due-1);
   assert.equal((await readAdvance()).state,'PREPAID');
   ctx.mock.timers.setTime(due);
   const next=await readAdvance();
   assert.equal(next.state,'DUE');
   assert.equal(next.until,+stay.end);
   assert.equal(next.sequence,2);
   assert.equal(next.amountFen,plan.blindBoxPackageSnapshot.monthlyFen);
   await payMonth(next);
   assert.equal(await h.db.bill.count({where:{orderId:order.id}}),3);
   ctx.mock.timers.setTime(+stay.end);
   await receive(allocation.id,'ROTATION_RETURN',630);
   await stay.settle(120,8325);
   const second=await deliver(rotation.id,700);
   assert.notEqual(second.vehicleId,used.vehicleId);
   assert.equal(+second.rotationDueAt,+stay.end+flexMillis.period);
   const after=await userCalendar();
   assert.equal(after.balance.paidLeftMs,flexMillis.period-120*60_000);
   assert.equal(after.balance.totalLeftMs,2*flexMillis.period-120*60_000);
   assert.equal(after.balance.usedMs,flexMillis.period+120*60_000);
   assert.equal(await h.db.bill.count({where:{orderId:order.id}}),4);
   return;
  }
  if(boundary==='EXPIRY'){
   const {deliverDrawExpiry,expiryCandidates}=await import('../src/luxury-blindbox/expiry-service');
   await prebook(+used.rotationDueAt);
   const after=await checkPause(allocation.id,+used.rotationDueAt,640,0,(plan.months-1)*30,2);
   const {day}=flexMillis,due=after.balance.expiresAt;
   const tick=(at:number)=>ctx.mock.timers.setTime(at);
   const issue=()=>h.db.serial(tx=>deliverDrawExpiry(tx,order.id));
   const candidates=async()=> (await expiryCandidates(h.db,undefined,500)).map(c=>c.orderId);
   const early=await h.get('/admin/luxury/blind-box/orders/'+order.id+'/maturity',h.finance);
   assert.equal(early.state,'WAITING');
   assert.equal(early.amounts,null);
   tick(due-30*day-1);
   assert.equal(await issue(),false);
   tick(due-30*day);
   assert.ok((await candidates()).includes(order.id));
   assert.equal(await issue(),true);
   assert.equal(await issue(),false);
   const existing=await userCalendar();
   assert.equal(existing.expiryNotices.length,1);
   const initial=existing.expiryNotices[0];
   assert.equal(initial.readAt,null);
   assert.equal(initial.sentAt,Date.now());
   assert.equal(initial.stage,30);
   assert.equal(initial.paidLeftMs,0);
   assert.equal(initial.totalLeftMs,after.balance.totalLeftMs);
   assert.match(initial.content,/最低付费/);
   assert.doesNotMatch(JSON.stringify(initial),/appId|customerId|contractId|orderId|signedHash|sourceHash|reservationId/);
   const inboxFor=async(me:any)=> (await h.get('/customer/luxury/blind-box/rotation-notices',me)).expiryItems;
   const unread=async()=> (await inboxFor(customer)).filter((r:any)=>r.orderId===order.id);
   assert.deepEqual(await unread(),[{orderId:order.id,expiresAt:due}]);
   assert.equal((await inboxFor(other)).some((r:any)=>r.orderId===order.id),false);
   const path='/customer/notifications/'+initial.notificationId+'/read';
   await h.reject(path,{},other,'NOT_FOUND');
   ctx.mock.timers.tick(61000);
   const readAt=Date.now();
   await h.post(path,{},customer);
   ctx.mock.timers.tick(60000);await h.post(path,{},customer);
   const proof=(await staffCalendar()).expiryNotices[0];
   assert.equal(proof.readAt,readAt);
   assert.deepEqual(await unread(),[]);
   assert.equal(proof.sentAt,initial.sentAt);
   assert.equal(proof.content,initial.content);
   tick(due-7*day);
   const sent=await Promise.all([issue(),issue()]);
   assert.equal(sent.filter(Boolean).length,1);
   const latest=await userCalendar();
   assert.deepEqual(latest.expiryNotices.map((p:any)=>p.stage),[7,30]);
   assert.equal(latest.expiryNotices[0].readAt,null);
   assert.deepEqual(await unread(),[{orderId:order.id,expiresAt:due}]);
   tick(due);
   assert.equal(await issue(),false);
   const end=await userCalendar();
   assert.equal(end.balance.state,'EXPIRED');
   assert.equal(end.balance.totalLeftMs,0);
   assert.equal(end.balance.minimumShortfallMonths,2);
   assert.equal(end.expiryNotices[0].totalLeftMs,after.balance.totalLeftMs);
   assert.deepEqual(await unread(),[]);
   assert.equal(await h.db.bill.count({where:{orderId:order.id}}),2);
   assert.equal(await h.db.luxuryDrawExpiryNotice.count({where:{orderId:order.id}}),2);
   assert.equal(await h.db.notification.count({where:{resourceType:'luxury-draw-expiry',resourceId:order.id}}),2);
   await assert.rejects(h.db.luxuryDrawExpiryNotice.updateMany({where:{orderId:order.id},data:{sourceHash:'0'.repeat(64)}}));
   const maturity='/luxury/blind-box/orders/'+order.id+'/maturity';
   const office='/admin'+maturity,person='/customer'+maturity;
   const command=(q:any,action:string,fields={})=>({action,revision:q.revision,sourceHash:q.sourceHash,idempotencyKey:randomUUID(),...fields});
   const request=async()=>h.get(office,h.finance);
   await h.reject(person,undefined,other,'NOT_FOUND');
   // Independent simulator hold leaves the deposit one cent short. It is
   // unrelated to this settlement and cannot be posted as a cash receipt.
   const pending=plan.months===6;
   if(pending){
    const {canonicalHash}=await import('../src/customers/types');
    const held=await h.db.payment.findFirstOrThrow({where:{bill:{orderId:order.id,type:'DEPOSIT'},status:'SUCCEEDED'}});
    const facts={originalPaymentAmount:held.amount,paymentId:held.id,amount:1,source:'isolated prior reservation'};
    const key=canonicalHash(facts);
    await h.db.refundObligation.create({data:{orderId:order.id,customerId:customer.id,ownerId:plan.lessorSnapshot.ownerId,
     sourceId:randomUUID(),paymentId:held.id,sourceKind:'TEST_RESERVE',sourceKey:key,sourceHash:key,debtKey:key,source:facts,amount:1,
     factAt:new Date(),amountConfirmedAt:new Date(),triggerAt:new Date(),workingDays:7,policyVersion:plan.blindBoxPackageSnapshot.ruleVersionId}});
   }
   await h.reject(office+'/closure',undefined,h.finance,'DRAW_CLOSURE_UNPOSTED');
   const start=await request(),price=plan.blindBoxPackageSnapshot.monthlyFen;
   assert.equal(start.state,'OPEN');
   assert.equal(start.amounts.chargeFen,price*2);assert.equal(start.amounts.expiredMs,(plan.months-1)*30*day);
   assert.equal(start.amounts.paidExpiredMs,0);assert.equal(start.amounts.paidRentFen,price);
   assert.equal(start.amounts.availableFen,plan.blindBoxPackageSnapshot.depositFen-Number(pending));
   assert.equal((await h.get(person,customer)).amounts,null);
   const file=await h.proof(h.reviewer,'evidence',true);
   const propose=(q:any,excludedFen:number)=>command(q,'PROPOSE',{cause:excludedFen?'SUPPLIER':'CUSTOMER',
    excludedFen,note:excludedFen?'已核对供方影响区间，按有效凭据免除相应未使用月份。':'已核实可用车源、到期通知和实际归还，申请核对最低承诺。',
    evidenceFileIds:[file.id]});
   const first=propose(start,0);
   await h.reject(office,{...first,chargeFen:1},h.reviewer);
   await h.reject(office,first,h.maker,'FORBIDDEN');
   await h.reject(office,{...first,sourceHash:'a'.repeat(64)},h.reviewer,'DRAW_MATURITY_CHANGED');
   await h.reject(office,{...first,excludedFen:price*4},h.reviewer);
   const proposed=await h.post(office,first,h.reviewer);
   assert.equal(proposed.state,'PROPOSED');
   assert.deepEqual(await h.post(office,first,h.reviewer),proposed);
   await h.reject(office,{...first,note:'同一请求篡改说明'},h.reviewer,'IDEMPOTENCY_CONFLICT');
   const review=command(proposed,'REVIEW');
   await h.reject(office,review,h.reviewer,'DRAW_MATURITY_INDEPENDENT');
   assert.equal((await h.get(person,customer)).amounts,null);
   await h.post(office,review,h.finance);
   await h.reject(office,{...review,idempotencyKey:randomUUID()},h.finance,'REVISION_CONFLICT');
   let sheet=await h.get(person,customer);
   assert.equal(sheet.state,'PRESENTED');assert.equal(sheet.amounts.chargeFen,price*2);
   assert.doesNotMatch(JSON.stringify(sheet),/evidenceFileIds|paymentId|customerId|contractId|orderId|appId|providerTransaction|createdBy|adminId/);
   const object=command(sheet,'OBJECT',{note:'有一段时间供方无法提供车辆，请重新核实。'});
   await h.reject(person,object,other,'NOT_FOUND');
   await h.reject(person,{...object,action:'REVIEW'},customer);
   assert.equal((await h.post(person,object,customer)).state,'OBJECTED');
   assert.equal((await request()).customerNote,object.note);
   await h.reject(person,command(sheet,'ACCEPT',{confirmed:true}),customer,'REVISION_CONFLICT');
   const excluded=pending?0:plan.months===3?price:2*price;
   const next=await h.post(office,propose(await request(),excluded),h.reviewer);
   await h.post(office,command(next,'REVIEW'),h.finance);
   sheet=await h.get(person,customer);
   assert.equal(sheet.amounts.chargeFen,2*price-excluded);
   assert.equal(sheet.amounts.excludedFen,excluded);
   assert.equal(sheet.amounts.refundFen,Math.max(0,sheet.amounts.availableFen-sheet.amounts.chargeFen));
   const accept=command(sheet,'ACCEPT',{confirmed:true});
   await h.reject(person,{...accept,confirmed:false},customer);
   const accepted=await h.post(person,accept,customer);
   assert.equal(accepted.state,'ACCEPTED');
   assert.deepEqual(await h.post(person,accept,customer),accepted);
   assert.equal((await request()).state,'ACCEPTED');
   assert.equal(await h.db.bill.count({where:{orderId:order.id}}),2);
   assert.equal(await h.db.depositApplication.count({where:{orderId:order.id}}),0);
   assert.equal(await h.db.refundObligation.count({where:{orderId:order.id}}),Number(pending));
   assert.equal(await h.db.luxuryDrawMaturityEvent.count({where:{orderId:order.id}}),6);
   await assert.rejects(h.db.luxuryDrawMaturityEvent.updateMany({where:{orderId:order.id},data:{action:'ALTER'}}));
   const execute=command(accepted,'EXECUTE',{confirmed:true});
   await h.reject(person,execute,customer);
   await h.reject(office,{...execute,confirmed:false},h.finance);
   await h.reject(office,{...execute,depositUseFen:1},h.finance);
   await h.reject(office,execute,h.maker,'FORBIDDEN');
   await h.reject(office,{...execute,sourceHash:'a'.repeat(64)},h.finance,'DRAW_MATURITY_CHANGED');
   await h.reject(office,{...execute,revision:accepted.revision-1},h.finance,'REVISION_CONFLICT');
   assert.deepEqual((await request()).actions,['EXECUTE']);
   const posted=await h.post(office,execute,h.finance);
   assert.deepEqual(await h.post(office,execute,h.finance),posted);
   await h.reject(office,{...execute,idempotencyKey:randomUUID()},h.finance,'REVISION_CONFLICT');
   assert.equal(posted.state,'EXECUTED');assert.deepEqual(posted.actions,[]);
   const closure=office+'/closure';
   const closeState=()=>h.get(closure,h.finance);
   const closeBody=(s:any)=>({revision:s.revision,sourceHash:s.sourceHash,confirmed:true,idempotencyKey:randomUUID()});
   const waiting=await closeState();
   assert.equal(waiting.status,'WAITING');assert.equal(waiting.canFinalize,false);
   assert.ok(waiting.blockers.includes(pending?'UNPAID':'REFUND_PENDING'));
   await h.reject(closure,closeBody(waiting),h.finance,'DRAW_CLOSURE_PENDING');
   const legacy=await h.get(person,customer);
   assert.equal(legacy.state,'EXECUTED');assert.equal('posting' in legacy,false);
   const rich=person+'?posting=1';
   const reread=await h.get(rich,customer);
   assert.ok(reread.posting);assert.equal(reread.posting.chargeBillId,posted.posting.chargeBillId);
   assert.equal(reread.posting.unpaidFen>0,!!reread.posting.chargeBillId);
   await h.reject(rich,undefined,other,'NOT_FOUND');
   assert.equal(reread.state,'EXECUTED');assert.deepEqual(reread.amounts,accepted.amounts);
   assert.deepEqual(reread.actions,[]);assert.deepEqual((await request()).amounts,accepted.amounts);
   assert.doesNotMatch(JSON.stringify(reread),/paymentId|customerId|contractId|orderId|appId|settlementId|reviewedBy|ownerId|createdBy/);
   await h.reject(person,undefined,other,'NOT_FOUND');
   const receipt=await h.db.luxurySubscriptionSettlement.findFirstOrThrow({where:{orderId:order.id,kind:'DRAW_MATURITY'}});
   assert.equal(receipt.status,'EXECUTED');assert.equal(receipt.subscriptionId,null);
   assert.equal(await h.db.luxurySubscriptionSettlement.count({where:{orderId:order.id}}),1);
   const trail=await h.db.luxuryDrawMaturityEvent.findMany({where:{orderId:order.id},orderBy:{revision:'asc'}});
   assert.equal(trail.length,7);assert.equal(trail[6].action,'EXECUTE');
   assert.equal(receipt.drawAcceptanceHash,trail[5].eventHash);
   assert.equal(+receipt.customerConfirmedAt!,+trail[5].happenedAt);
   assert.equal(+receipt.executedAt!,+trail[6].happenedAt);
   const charge=2*price-excluded;
   const adjustment=await h.db.bill.findMany({where:{orderId:order.id,type:'BLIND_BOX_MINIMUM'}});
   const offsets=await h.db.depositApplication.findMany({where:{orderId:order.id}});
   assert.equal(adjustment.length,charge?1:0);assert.equal(offsets.length,charge?1:0);
   if(charge){
    assert.equal(adjustment[0].amount,charge);assert.equal(adjustment[0].status,pending?'PENDING':'PAID');assert.equal(adjustment[0].paidAmount,0);
    assert.equal(offsets[0].targetBillId,receipt.chargeBillId);assert.equal(offsets[0].amount,charge-Number(pending));
    assert.equal(await h.db.payment.count({where:{billId:adjustment[0].id}}),0);
   }else assert.equal(receipt.chargeBillId,null);
   if(pending){
    assert.equal(charge,price*2);assert.equal(accepted.amounts.priorReservedFen,1);assert.equal(accepted.amounts.balanceDueFen,1);
    assert.equal(reread.posting.unpaidFen,1);assert.equal(reread.posting.refundPendingFen,0);
    assert.equal(await h.db.refundObligation.count({where:{orderId:order.id,sourceId:receipt.id}}),0);
    const {BillingService}=await import('../src/billing/billing');
    const {guardDrawMinimum}=await import('../src/luxury-blindbox/maturity-payment');
    const current=await h.db.order.findUniqueOrThrow({where:{id:order.id}});
    await guardDrawMinimum(h.db,adjustment[0],current,new Date());
    await assert.rejects(guardDrawMinimum(h.db,{...adjustment[0],id:'wrong-bill'},current,new Date()));
    await assert.rejects(guardDrawMinimum(h.db,adjustment[0],{...current,originAppId:'other'},new Date()));
    const cash=new BillingService(h.db,h.payment,()=>new Date());
    const channel={appId:order.originAppId,payerOpenId:identity.openId,merchantId:'synthetic-merchant'};
    const {refundObligationGuard}=await import('../src/billing/refund-execution');
    const depositPayment=await h.db.payment.findUniqueOrThrow({where:{id:offsets[0].sourcePaymentId}});
    await assert.rejects(refundObligationGuard(h.db,depositPayment,1));
    const outstanding=await h.db.payment.create({data:{...channel,billId:adjustment[0].id,customerId:customer.id,
     amount:1,status:'PENDING',idempotencyKey:randomUUID()}});
    ctx.mock.timers.tick(1000);
    const event={...channel,amount:1,transactionId:'test-payment-'+randomUUID(),status:'SUCCEEDED' as const,succeededAt:new Date().toISOString()};
    await assert.rejects(cash.settle(outstanding.id,{...event,amount:charge}));
    const done=await cash.settle(outstanding.id,event);
    assert.equal(done.reconciliationRequired,false,done.reconciliationReason??'');
    await cash.settle(outstanding.id,event);
    const paid=await h.db.bill.findUniqueOrThrow({where:{id:adjustment[0].id}});
    assert.equal(paid.paidAmount,1);assert.equal(paid.status,'PAID');
    const last=await h.get(rich,customer);
    assert.equal(last.posting.unpaidFen,0);assert.equal(last.posting.appliedFen,charge-1);
    assert.equal(last.amounts.balanceDueFen,1);
    // The earlier reserve is outside the maturity ticket, but still owed to this customer.
    const stillWaiting=await closeState();
    assert.ok(stillWaiting.blockers.includes('REFUND_PENDING'));
    assert.ok(stillWaiting.blockers.includes('CASH_REVIEW'));
    assert.equal(stillWaiting.blockers.includes('UNPAID'),false);
    await h.reject(closure,closeBody(stillWaiting),h.finance,'DRAW_CLOSURE_PENDING');
    assert.equal((await h.db.order.findUniqueOrThrow({where:{id:order.id}})).status,'SETTLING');
    assert.equal(await h.db.luxuryPointsJournal.count({where:{customerId:customer.id}}),1);
    assert.equal(h.esignCalls+h.externalCalls,0);
    return;
   }
   const payable=await h.db.refundObligation.findMany({where:{orderId:order.id},include:{refunds:true}});
   assert.equal(payable.length,1);assert.equal(payable[0].sourceId,receipt.id);
   assert.equal(payable[0].sourceKind,'SUBSCRIPTION_DEPOSIT');assert.equal(payable[0].amount,accepted.amounts.refundFen);
   assert.equal(+payable[0].triggerAt,+trail[5].happenedAt);assert.equal(payable[0].workingDays,7);
   assert.equal(payable[0].refunds.length,0);assert.equal(reread.posting.returnedFen,0);
   assert.equal(reread.posting.refundPendingFen,payable[0].amount);
   assert.equal(reread.posting.appliedFen,charge);assert.equal(reread.posting.unpaidFen,0);
   assert.equal((await h.db.order.findUniqueOrThrow({where:{id:order.id}})).status,'SETTLING');
   await assert.rejects(h.db.luxurySubscriptionSettlement.update({where:{id:receipt.id},data:{status:'REJECTED'}}));
   const desk='/admin/refunds/orders/'+order.id+'/obligations';
   const refundList=await h.get(desk,h.finance);
   const visible=refundList.items.find((item:any)=>item.id===payable[0].id);
   assert.equal(visible.remainingAmount,payable[0].amount);
   assert.equal(visible.availablePaymentCapacity,payable[0].amount);
   assert.equal(visible.sourceRoute,office);
   assert.deepEqual(refundList.candidates,[]);assert.deepEqual(refundList.amountStatements,[]);assert.deepEqual(refundList.dependencies,[]);
   const {refundObligationGuard}=await import('../src/billing/refund-execution');
   const payment=await h.db.payment.findUniqueOrThrow({where:{id:payable[0].paymentId}});
   await assert.rejects(refundObligationGuard(h.db,payment,1));
   await assert.rejects(refundObligationGuard(h.db,payment,payable[0].amount+1,payable[0].id));
   await refundObligationGuard(h.db,payment,payable[0].amount,payable[0].id);
   const attempt=await h.db.refund.create({data:{customerId:customer.id,paymentId:payment.id,obligationId:payable[0].id,
    amount:payable[0].amount,status:'PROCESSING',requestedBy:h.reviewer.id,approvedBy:h.finance.id,
    reason:'isolated return test',idempotencyKey:randomUUID()}});
   const {BillingService}=await import('../src/billing/billing');
   const cash=new BillingService(h.db,h.payment,()=>new Date());
   assert.equal((await h.get(rich,customer)).posting.returnedFen,0);
   const inFlight=await closeState();
   assert.equal(inFlight.status,'WAITING');assert.ok(inFlight.blockers.includes('REFUND_PENDING'));
   assert.equal((await userCalendar()).balance.state,'EXPIRED');
   const event={status:'SUCCEEDED' as const,providerRefundId:'test-'+randomUUID(),paymentId:payment.id,
    amount:attempt.amount,totalAmount:payment.amount,merchantId:payment.merchantId!,succeededAt:new Date().toISOString()};
   await assert.rejects(cash.settleRefund(attempt.id,{...event,amount:event.amount+1}));
   await cash.settleRefund(attempt.id,event);
   await cash.settleRefund(attempt.id,event);
   assert.equal(await h.db.depositEntry.count({where:{orderId:order.id,refundId:attempt.id}}),1);
   const settled=await h.get(rich,customer);
   assert.deepEqual(settled.amounts,accepted.amounts);
   assert.equal(settled.posting.returnedFen,event.amount);assert.equal(settled.posting.refundPendingFen,0);
   assert.equal((await userCalendar()).balance.state,'EXPIRED');
   assert.equal((await request()).posting.returnedFen,event.amount);
   assert.equal((await h.get(desk,h.finance)).items.find((item:any)=>item.id===payable[0].id).remainingAmount,0);
   assert.equal(await h.db.luxuryPointsJournal.count({where:{customerId:customer.id}}),1);
   await assert.rejects(refundObligationGuard(h.db,payment,1,payable[0].id));
   const ready=await closeState();
   assert.equal(ready.status,'READY',JSON.stringify(ready.blockers));assert.equal(ready.canFinalize,true);
   assert.equal((await h.db.order.findUniqueOrThrow({where:{id:order.id}})).status,'SETTLING');
   assert.doesNotMatch(JSON.stringify(ready),/paymentId|customerId|contractId|appId|settlementId|reviewedBy|ownerId|createdBy/);
   const finish=closeBody(ready);
   assert.equal((await closeState()).sourceHash,finish.sourceHash);
   assert.deepEqual(ready.blockers,[]);
   await h.reject(closure,finish,h.maker,'FORBIDDEN');
   await h.reject(closure,{...finish,confirmed:false},h.finance);
   await h.reject(closure,{...finish,returnedFen:1},h.finance);
   await h.reject(closure,{...finish,revision:ready.revision-1},h.finance,'REVISION_CONFLICT');
   await h.reject(closure,{...finish,sourceHash:inFlight.sourceHash},h.finance,'DRAW_CLOSURE_CHANGED');
   const [complete,replay]=await Promise.all([h.post(closure,finish,h.finance),h.post(closure,finish,h.finance)]);
   assert.deepEqual(replay,complete);
   assert.equal(complete.status,'COMPLETED');assert.equal(complete.canFinalize,false);
   assert.deepEqual(await h.post(closure,finish,h.finance),complete);
   await h.reject(closure,{...finish,idempotencyKey:randomUUID()},h.finance,'REVISION_CONFLICT');
   assert.deepEqual(await closeState(),complete);
   const afterClose=await h.db.order.findUniqueOrThrow({where:{id:order.id}});
   assert.equal(afterClose.status,'COMPLETED');assert.equal(afterClose.revision,ready.revision+1);
   const expiredPack=await h.db.usageAccount.findUniqueOrThrow({where:{orderId:order.id}});
   assert.equal(expiredPack.packStatus,'EXPIRED');assert.ok(expiredPack.returnedOn);assert.ok(expiredPack.returnReadingKm);
   await h.reject(closure,{...finish,sourceHash:inFlight.sourceHash},h.finance,'IDEMPOTENCY_CONFLICT');
   assert.equal((await userCalendar()).balance.state,'EXPIRED');
   assert.deepEqual(await h.get(rich,customer),settled);
   assert.equal(await h.db.depositEntry.count({where:{orderId:order.id,refundId:attempt.id}}),1);
   assert.equal(await h.db.luxuryDrawMaturityEvent.count({where:{orderId:order.id}}),7);
   assert.equal(h.esignCalls+h.externalCalls,0);
   return;
  }
  if(plan.months===12){
   const body={custodyId:used.id,exchangeAt:used.rotationDueAt.toISOString(),handoverLocation:'本地换车场地'};
   const scheduled=await h.post('/admin/luxury/blind-box/orders/'+order.id+'/rotations',body);
   await prebook(+used.rotationDueAt);
   const after=await checkPause(allocation.id,+used.rotationDueAt,640,0,330,2);
   assert.equal(after.balance.validityMonths,15);
   assert.equal((await h.db.luxuryBlindBoxAllocation.findUniqueOrThrow({where:{id:scheduled.id}})).status,'CANCELLED');
   assert.equal(await h.db.vehicleHold.count({where:{blindBoxAllocationId:scheduled.id,status:'HELD'}}),0);
   assert.equal(after.segments[0].months.length,1);
   const back=await bookResume(+used.rotationDueAt,0);
   assert.equal(await h.db.bill.count({where:{orderId:order.id}}),2);
   const quote=await readAdvance();
   assert.equal(quote.sequence,2);
   await payMonth(quote);
   assert.equal((await userCalendar()).balance.state,'PAUSED');
   const restarted=await deliver(back.id,900);
   const afterRestart=await userCalendar();
   assert.equal(afterRestart.balance.continuousMs,0);
   assert.equal(afterRestart.balance.paidLeftMs,flexMillis.period);
   assert.equal(afterRestart.balance.expiresAt,after.balance.expiresAt);
   assert.equal(afterRestart.segments[0].months[1].from,+restarted.deliveredAt);
   if(exchange==='OVERDUE'){
    // This car was delivered in month 13. It is inside the signed 15 months
    // and outside both the initial reservation horizon and R4 calendar term.
    assert.ok(+restarted.deliveredAt>+used.deliveredAt+366*flexMillis.day);
    assert.equal(+restarted.segmentEndAt,after.balance.expiresAt);
    const item=await h.post('/admin/luxury/blind-box/orders/'+order.id+'/rotations',
     {custodyId:restarted.id,exchangeAt:restarted.rotationDueAt.toISOString(),handoverLocation:'隔离轮换场地'});
    await drawAndSign(item.id,true);
    ctx.mock.timers.setTime(+restarted.rotationDueAt+180*60_000);
    await receive(back.id,'ROTATION_RETURN',990);
    await checkOverdue('/admin/luxury/blind-box/orders/'+order.id+'/custodies/'+restarted.id+'/rotation-settlement',restarted.rotationDueAt);
    assert.equal(h.payment.providerCalls+h.esignCalls+h.externalCalls,0);
   }
   return;
  }
  const createRotation='/admin/luxury/blind-box/orders/'+order.id+'/rotations';
  const requestRotation={custodyId:used.id,exchangeAt:used.rotationDueAt.toISOString(),handoverLocation:'本地换车场地'};
  const rotation=await h.post(createRotation,requestRotation);
  assert.deepEqual(await h.post(createRotation,requestRotation),rotation);
  await drawAndSign(rotation.id,true);
  assert.equal((await userCalendar()).balance.rotationAt,+used.rotationDueAt);
  const billInput={sequence:2,sourceHash:'a'.repeat(64),idempotencyKey:randomUUID()};
  ctx.mock.timers.setTime(+used.rotationDueAt-1);
  assert.equal((await readAdvance()).state,'PREPAID');
  await h.reject(renewal,billInput,customer,'DRAW_ADVANCE_NOT_DUE');
  ctx.mock.timers.setTime(+used.rotationDueAt);
  // A signed B02 and the 720-hour mark are not proof of a return.
  assert.equal((await readAdvance()).state,'WAITING');
  await h.reject(renewal,billInput,customer,'DRAW_ADVANCE_NOT_DUE');
  assert.equal(await h.db.bill.count({where:{orderId:order.id}}),2);
  await receive(allocation.id,'ROTATION_RETURN',660);
  assert.equal((await userCalendar()).balance.paidLeftMs,0);
  const due=await readAdvance();
  assert.equal(due.state,'DUE');
  assert.equal(due.sequence,2);
  assert.equal(due.amountFen,plan.blindBoxPackageSnapshot.monthlyFen);
  assert.match(due.sourceHash,/^[a-f0-9]{64}$/);
  assert.doesNotMatch(JSON.stringify(due),/customerId|contractId|allocationId|packageHash|vehicleId|provider|openId|handoverId/);
  await h.reject(renewal,billInput,customer,'DRAW_ADVANCE_CHANGED');
  const submit={...billInput,sourceHash:due.sourceHash};
  await h.reject(renewal,submit,other,'NOT_FOUND');
  await h.reject(renewal,{...submit,sequence:3},customer,'DRAW_ADVANCE_CHANGED');
  const [a,b]=await Promise.all([h.post(renewal,submit,customer),h.post(renewal,submit,customer)]);
  assert.deepEqual(a,b);
  assert.equal(a.amountFen,due.amountFen);
  assert.equal((await readAdvance()).billId,a.billId);
  assert.equal((await readAdvance()).state,'PENDING');
  await h.reject(renewal,{...submit,sequence:3},customer,'IDEMPOTENCY_CONFLICT');
  assert.equal(await h.db.bill.count({where:{orderId:order.id}}),3);
  const blockCharge=await h.db.bill.findUniqueOrThrow({where:{id:a.billId}});
  assert.equal(blockCharge.status,'PENDING');
  assert.equal(blockCharge.type,'SUBSCRIPTION');
  assert.equal(blockCharge.sequence,2);
  assert.equal(blockCharge.amount,due.amountFen);
  const proof=await h.proof(h.maker,'evidence',true);
  await h.reject(physical,{direction:'DELIVERY',allocationId:rotation.id,actualAt:new Date().toISOString(),
   readingKm:700,location:'本地换车场地',inspection:'未续费不得交付轮换车',fileIds:[proof.id],idempotencyKey:randomUUID()},
   h.maker,'DRAW_ADVANCE_REQUIRED');
  assert.equal((await userCalendar()).balance.paidLeftMs,0);
  ctx.mock.timers.tick(1000);
  const {BillingService}=await import('../src/billing/billing');
  const service=new BillingService(h.db,h.payment,()=>new Date());
  const channel={appId:order.originAppId,payerOpenId:identity.openId,merchantId:'synthetic-merchant'};
  const payment=await h.db.payment.create({data:{billId:a.billId,customerId:customer.id,amount:a.amountFen,status:'PENDING',
   idempotencyKey:randomUUID(),...channel}});
  const facts={...channel,amount:a.amountFen,transactionId:'r5-test-'+randomUUID(),status:'SUCCEEDED' as const,succeededAt:new Date().toISOString()};
  await assert.rejects(service.settle(payment.id,{...facts,payerOpenId:'not-this-customer'}));
  await assert.rejects(service.settle(payment.id,{...facts,amount:a.amountFen+1}));
  const old=process.env.LUXURY_POINTS_ACCRUAL_ENABLED;
  process.env.LUXURY_POINTS_ACCRUAL_ENABLED='true';
  try{
   const settled=await service.settle(payment.id,facts);
   assert.equal(settled.reconciliationRequired,false,settled.reconciliationReason??'');
   await service.settle(payment.id,facts);
  }finally{if(old===undefined)delete process.env.LUXURY_POINTS_ACCRUAL_ENABLED;else process.env.LUXURY_POINTS_ACCRUAL_ENABLED=old;}
  assert.equal(await h.db.luxuryPointsJournal.count({where:{customerId:customer.id}}),2);
  assert.equal((await readAdvance()).state,'PREPAID');
  assert.deepEqual(await h.post(renewal,submit,customer),a);
  assert.equal((await userCalendar()).balance.paidLeftMs,flexMillis.period);
  assert.equal(await h.db.usagePeriod.count({where:{orderId:order.id}}),1);
  const next=await deliver(rotation.id,700);
  assert.notEqual(next.vehicleId,used.vehicleId);
  assert.equal(+next.rotationDueAt,+next.deliveredAt+flexMillis.period);
  if(exchange==='FINAL'){
   // 70 continuous days over three cars. A last 20 days may be used in one
   // stretch without a new month or a future rotation hold.
   ctx.mock.timers.setTime(+next.rotationDueAt-72*flexMillis.hour);
   const full=await h.post(createRotation,{custodyId:next.id,exchangeAt:next.rotationDueAt.toISOString(),handoverLocation:'本地交接场地'});
   await drawAndSign(full.id,true);
   ctx.mock.timers.setTime(+next.rotationDueAt);
   await receive(rotation.id,'ROTATION_RETURN',760);
   await payMonth(await readAdvance());
   const after60=await deliver(full.id,810);
   const at=+after60.deliveredAt+10*flexMillis.day;
   await prebook(at);
   const short=await checkPause(full.id,at,850,20,20,4);
   assert.equal(short.balance.continuousMs,70*flexMillis.day);
   const lastBooking=await bookResume(at,20);
   assert.equal((await readAdvance()).state,'PREPAID');
   const last=await deliver(lastBooking.id,860);
   assert.equal(last.noticeDueAt,null);
   assert.equal(+last.segmentEndAt,+last.deliveredAt+20*flexMillis.day);
   const cal=await userCalendar();
   assert.equal(cal.balance.earliestPauseAt,null);
   assert.equal(cal.balance.continuousMs,0);
   assert.deepEqual((await h.get(customerPause,customer)).actions,[]);
   ctx.mock.timers.setTime(+last.segmentEndAt);
   await receive(last.allocationId,'SEGMENT_RETURN',910);
   const complete=await userCalendar();
   assert.equal(complete.balance.state,'USED');
   assert.equal(complete.balance.usedMs,90*flexMillis.day);
   assert.equal(complete.balance.paidLeftMs,0);
   assert.equal(await h.db.bill.count({where:{orderId:order.id}}),4);
   assert.equal(complete.segments[0].months[2].verifiedKm,90);
   const third=await h.db.usagePeriod.findFirstOrThrow({where:{orderId:order.id,sequence:3}});
   const {verifyDrawMonth}=await import('../src/luxury-blindbox/usage-guards');
   await h.db.serial(tx=>verifyDrawMonth(tx,third,new Date()));
   return;
  }
  await prebook(+next.deliveredAt+10*flexMillis.day);
  ctx.mock.timers.setTime(+next.deliveredAt+10*flexMillis.day);
  const later=await userCalendar();
  assert.equal(later.balance.continuousMs,40*flexMillis.day);
  assert.equal(later.balance.totalLeftMs,50*flexMillis.day);
  assert.equal(later.balance.paidLeftMs,20*flexMillis.day);
  assert.equal(later.balance.firstAt,+used.deliveredAt);
  assert.equal(later.segments[0].months.length,2);
  assert.equal(later.segments[0].months[0].verifiedKm,60);
  assert.equal(later.segments[0].months[0].readingPending,false);
  assert.equal(later.segments[0].months[1].readingPending,true);
  assert.equal(later.segments[0].months[1].usedMs,10*flexMillis.day);
  const {verifyDrawMonth}=await import('../src/luxury-blindbox/usage-guards');
  await h.db.serial(async tx=>verifyDrawMonth(tx,await tx.usagePeriod.findUniqueOrThrow({where:{id:currentMonths[0].id}}),new Date()));
  assert.equal(later.balance.expiresAt,customerView.balance.expiresAt);
  const months=await h.db.usagePeriod.findMany({where:{orderId:order.id},orderBy:{sequence:'asc'}});
  assert.equal(months.length,2);
  assert.equal(drawUsageBoundary(months[1])!.start,+next.deliveredAt);
  assert.equal(months[1].startReadingKm,700);
  assert.equal(await h.db.usageSegment.count({where:{assignmentId:next.assignmentId}}),1);
  const rested=await checkPause(rotation.id,+next.deliveredAt+10*flexMillis.day,735,20,50,3);
  assert.equal(rested.segments[0].months[1].verifiedKm,35);
  assert.equal(rested.segments[0].months[1].allowance,1500);
  assert.equal(rested.segments[0].months[1].readingPending,false);
  assert.equal(rested.balance.continuousMs,40*flexMillis.day);
  const resumed=await bookResume(+next.deliveredAt+10*flexMillis.day,20);
  assert.equal((await readAdvance()).state,'PREPAID');
  const again=await deliver(resumed.id,800);
  assert.equal(+again.deliveredAt,resumed.plannedAt);
  assert.equal(+again.rotationDueAt,resumed.plannedAt+flexMillis.period);
  assert.equal(+again.segmentEndAt,resumed.plannedAt+50*flexMillis.day);
  const active=await userCalendar();
  assert.equal(active.balance.continuousMs,0);
  assert.equal(active.balance.usedMs,40*flexMillis.day);
  assert.equal(active.balance.paidLeftMs,20*flexMillis.day);
  assert.equal(active.balance.earliestPauseAt,+again.rotationDueAt);
  assert.equal(active.balance.expiresAt,rested.balance.expiresAt);
  assert.equal(active.segments[0].months.length,2);
  assert.equal(active.segments[0].months[1].verifiedKm,35);
  assert.equal(active.segments[0].months[1].readingPending,true);
  const kept=await h.db.usagePeriod.findFirstOrThrow({where:{orderId:order.id,sequence:2},include:{segments:true}});
  assert.equal(kept.segments.length,2);
  assert.equal(drawUsageBoundary(kept)!.end,resumed.plannedAt+20*flexMillis.day);
  assert.equal((await resumed.get()).state,'IN_USE');
  assert.equal(await h.db.bill.count({where:{orderId:order.id}}),3);
  ctx.mock.timers.tick(20*flexMillis.day-1);
  assert.equal((await readAdvance()).state,'PREPAID');
  ctx.mock.timers.tick(1);
  const third=await readAdvance();
  assert.equal(third.state,'DUE');
  assert.equal(third.sequence,3);
  assert.equal(third.amountFen,due.amountFen);
  assert.equal(await h.db.bill.count({where:{orderId:order.id}}),3);
  await payMonth(third);
  assert.equal(await h.db.bill.count({where:{orderId:order.id}}),4);
  const lastMonth=await h.db.usagePeriod.findFirstOrThrow({where:{orderId:order.id,sequence:3}});
  assert.equal(drawUsageBoundary(lastMonth)!.start,resumed.plannedAt+20*flexMillis.day);
  assert.equal(drawUsageBoundary(lastMonth)!.end,resumed.plannedAt+50*flexMillis.day);
  ctx.mock.timers.setTime(+again.rotationDueAt-3*flexMillis.day);
  const final=await h.post(createRotation,{custodyId:again.id,exchangeAt:again.rotationDueAt.toISOString(),handoverLocation:'本地换车场地'});
  assert.equal((await userCalendar()).balance.continuousMs,27*flexMillis.day);
  await drawAndSign(final.id,true);
  const beforeDue=await userCalendar();
  // Document archiving advances the fixture clock two minutes per signed file.
  assert.equal(beforeDue.balance.continuousMs,Date.now()-resumed.plannedAt);
  assert.equal(beforeDue.balance.earliestPauseAt,+again.rotationDueAt);
  assert.equal(beforeDue.balance.rotationAt,+again.rotationDueAt);
  ctx.mock.timers.setTime(+again.rotationDueAt);
  await receive(again.allocationId,'ROTATION_RETURN',940);
  const part=await userCalendar();
  assert.equal(part.balance.totalLeftMs,20*flexMillis.day);
  assert.equal(part.balance.paidLeftMs,20*flexMillis.day);
  assert.equal(part.balance.continuousMs,30*flexMillis.day);
  const last=await deliver(final.id,950);
  assert.equal(last.noticeDueAt,null);
  assert.equal(+last.segmentEndAt,+last.deliveredAt+20*flexMillis.day);
  ctx.mock.timers.setTime(+last.segmentEndAt);
  await receive(final.id,'SEGMENT_RETURN',980);
  const end=await userCalendar();
  assert.equal(end.balance.usedMs,90*flexMillis.day);
  assert.equal(end.balance.totalLeftMs,0);
  assert.equal(end.balance.state,'USED');
  assert.equal((await readAdvance()).state,'CLOSED');
  assert.equal(await h.db.bill.count({where:{orderId:order.id}}),4);
  assert.equal(await h.db.luxuryDrawAdvance.count({where:{orderId:order.id}}),2);
  assert.equal(await h.db.usagePeriod.count({where:{orderId:order.id}}),3);
  assert.equal(await h.db.luxuryBlindBoxCustody.count({where:{orderId:order.id,returnedAt:null}}),0);
  return;
 }
 assert.equal(drawUsageBoundary(currentMonths[2])!.end,+used.segmentEndAt);
 if(exchange==='PAUSE'){
  const route='/luxury/blind-box/orders/'+order.id+'/pause';
  const user='/customer'+route,staff='/admin'+route;
  const get=()=>h.get(user,customer);
  const act=(s:any,action:string,extras={})=>({action,revision:s.revision,sourceHash:s.sourceHash,idempotencyKey:randomUUID(),...extras});
  await h.reject(user,undefined,other,'NOT_FOUND');
  await h.reject(staff,undefined,h.finance,'FORBIDDEN');
  const before=await get();
  assert.equal(before.state,'NONE');assert.deepEqual(before.actions,['REQUEST']);
  assert.equal(before.policy,'R4_B08_PAUSE_V1');assert.equal(before.enabled,true);
  assert.equal(before.consent,null);
  const opened=process.env.LUXURY_BLIND_BOX_TRANSACTIONS_ENABLED;
  try{
   process.env.LUXURY_BLIND_BOX_TRANSACTIONS_ENABLED='false';
   const disabled=await get();assert.equal(disabled.enabled,false);assert.deepEqual(disabled.actions,[]);
   await assert.rejects(h.post(user,act(before,'REQUEST'),customer),/503 .*BLIND_BOX_TRANSACTIONS_DISABLED/);
  }finally{process.env.LUXURY_BLIND_BOX_TRANSACTIONS_ENABLED=opened;}assert.equal(before.preview,null);
  await h.reject(user,act(before,'CONFIRM',{voluntary:true}),customer,'BLIND_BOX_PAUSE_STATE');
  const request=act(before,'REQUEST');
  const [first,twice]=await Promise.all([h.post(user,request,customer),h.post(user,request,customer)]);
  assert.deepEqual(first,twice);assert.equal(first.state,'REQUESTED');
  await h.reject(user,{...request,revision:9},customer,'IDEMPOTENCY_CONFLICT');
  await h.reject(user,act(before,'REQUEST'),customer,'REVISION_CONFLICT');
  await h.reject(user,request,other,'NOT_FOUND');
  await h.reject(staff,act(first,'APPROVE',{reason:'尚未归还'}),h.reviewer,'BLIND_BOX_PAUSE_STATE');
  const arranged=await h.post(staff,act(first,'ARRANGE',{reason:'已约定交接地点'}),h.reviewer);
  assert.equal(arranged.state,'ARRANGED');
  assert.equal((await h.db.order.findUniqueOrThrow({where:{id:order.id}})).currentAssignmentId,used.assignmentId);
  const cancelled=await h.post(user,act(arranged,'WITHDRAW'),customer);
  assert.equal(cancelled.state,'WITHDRAWN');
  const next=await h.post(user,act(cancelled,'REQUEST'),customer);
  ctx.mock.timers.tick(10*86400000);
  await receive(allocation.id,'SEGMENT_RETURN',1200);
  await h.reject(user,act(next,'CONFIRM',{voluntary:true}),customer,'BLIND_BOX_PAUSE_CHANGED');
  const returned=await get();
  assert.match(returned.consent,/自愿.*不足.*整月/);
  assert.equal((await h.get(staff,h.reviewer)).orderId,order.id);
  assert.equal(returned.preview.used,1);assert.equal(returned.preview.balance,2);
  assert.equal(returned.preview.allowance,Math.ceil(15000/returned.preview.monthDays));
  assert.equal(returned.preview.heldRentFen,2*plan.monthlyFeeAmount);
  assert.equal(returned.preview.depositReview,false);
  assert.equal(returned.preview.expiresAt,pre.expiresAt);
  for(const secret of [order.id,used.id,used.vin,used.receiptEventId,used.vehicleId,used.assignmentId,customer.id,allocation.id].filter(Boolean))
   assert.ok(!JSON.stringify(returned).includes(String(secret)));
  const submit=act(returned,'CONFIRM',{voluntary:true});
  await h.reject(user,{...submit,voluntary:false},customer,'VALIDATION');
  const pending=await h.post(user,submit,customer);assert.equal(pending.state,'SUBMITTED');
  assert.deepEqual(await h.post(user,submit,customer),pending);
  const approve=act(pending,'APPROVE',{reason:'已核对客户保留资格选择、实收和实际交还凭据'});
  await h.reject(user,approve,customer,'VALIDATION');
  await h.reject(staff,approve,h.finance,'FORBIDDEN');
  const deposit=order.bills.find((x:any)=>x.type==='DEPOSIT');
  const paid=await h.db.payment.findFirstOrThrow({where:{billId:deposit.id}});
  await h.db.payment.update({where:{id:paid.id},data:{reconciliationRequired:true}});
  try{
   await h.reject(staff,approve,h.reviewer,'BLIND_BOX_PAUSE_FUNDS');
   assert.equal(await h.db.luxuryBlindBoxPauseEvent.count({where:{orderId:order.id,state:'APPROVED'}}),0);
  }finally{await h.db.payment.update({where:{id:paid.id},data:{reconciliationRequired:false}});}
  await h.db.payment.update({where:{id:paid.id},data:{providerTransactionId:randomUUID()}});
  try{
   const changed=await get();assert.equal(changed.blocked,'CHANGED');
   await h.reject(staff,approve,h.reviewer,'BLIND_BOX_PAUSE_CHANGED');
  }finally{await h.db.payment.update({where:{id:paid.id},data:{providerTransactionId:paid.providerTransactionId}});}
  const declined=await h.post(staff,act(pending,'DECLINE',{reason:'请再次核对暂停意愿'}),h.reviewer);
  assert.equal(declined.state,'DECLINED');
  const verified=await h.post(user,act(declined,'CONFIRM',{voluntary:true}),customer);
  await h.reject(staff,approve,h.reviewer,'REVISION_CONFLICT');
  const command=act(verified,'APPROVE',{reason:approve.reason});
  const [a,b]=await Promise.all([h.post(staff,command,h.reviewer),h.post(staff,command,h.reviewer)]);
  assert.deepEqual(a,b);assert.equal(a.state,'APPROVED');assert.equal(a.effectiveAt,returned.preview.returnedAt);
  assert.deepEqual((await get()).actions,[]);
  assert.deepEqual(await h.post(user,submit,customer),pending);
  const trace=await h.db.luxuryBlindBoxPauseEvent.findMany({where:{orderId:order.id},orderBy:{revision:'asc'}});
  assert.equal((trace[6].source as any).consent,returned.consent);
  assert.deepEqual(trace.map(x=>x.state),['REQUESTED','ARRANGED','WITHDRAWN','REQUESTED','SUBMITTED','DECLINED','SUBMITTED','APPROVED']);
  await assert.rejects(h.db.luxuryBlindBoxPauseEvent.update({where:{id:trace[0].id},data:{reason:'篡改'}}));
  const after=await h.db.usagePeriod.findMany({where:{orderId:order.id},orderBy:{sequence:'asc'}});
  assert.deepEqual(after.map(row=>row.status),['READY','CANCELLED','CANCELLED']);
  assert.equal(await h.db.bill.count({where:{orderId:order.id}}),order.bills.length);
  const p=after[0],extra=600-returned.preview.allowance;
  assert.equal(p.drawPauseAt?.getTime(),returned.preview.returnedAt);
  assert.equal(p.drawPauseAllowanceKm,returned.preview.allowance);
  assert.equal(p.drawPauseEventId,trace.at(-1)?.id);
  assert.equal(p.endReadingKm,1200);
  assert.deepEqual(p.pricingSnapshot,currentMonths[0].pricingSnapshot);
  assert.equal(p.endDate.getTime(),currentMonths[0].endDate.getTime());
  await assert.rejects(h.db.usagePeriod.update({where:{id:p.id},data:{drawPauseAllowanceKm:p.drawPauseAllowanceKm!+1}}));
  await assert.rejects(h.db.usagePeriod.update({where:{id:p.id},data:{drawPauseEventId:null,drawPauseAt:null,drawPauseAllowanceKm:null}}));
  assert.equal(await h.db.bill.count({where:{orderId:order.id,type:'MILEAGE_EXCESS'}}),0);
  const settle={revision:p.revision,idempotencyKey:randomUUID()};
  const url='/admin/usage-periods/'+p.id+'/settle';
  const frozen=await h.db.usageSegment.findFirstOrThrow({where:{periodId:p.id}});
  await h.db.usageSegment.update({where:{id:frozen.id},data:{endReadingKm:1199}});
  try{await h.reject(url,settle,h.finance,'BLIND_BOX_MONTH_EVIDENCE');}
  finally{await h.db.usageSegment.update({where:{id:frozen.id},data:{endReadingKm:frozen.endReadingKm}});}
  const close=()=>h.post(url,settle,h.finance);
  const [actual,again]=await Promise.all([close(),close()]);
  assert.deepEqual(again,actual);assert.equal(actual.status,'SETTLED');assert.equal(actual.usedKm,600);
  assert.equal(actual.baseAllowanceKm,returned.preview.allowance);assert.equal(actual.excessKm,extra);
  assert.equal(actual.excessAmount,extra*1500);assert.equal(Date.parse(actual.effectiveEndAt),a.effectiveAt);
  await h.reject(url,{...settle,idempotencyKey:randomUUID()},h.finance,'IDEMPOTENCY_CONFLICT');
  const lateBills=await h.db.bill.findMany({where:{orderId:order.id,type:'MILEAGE_EXCESS'}});
  assert.equal(lateBills.length,1);assert.equal(lateBills[0].amount,extra*1500);
  assert.equal(await h.db.usageSegment.count({where:{periodId:p.id,status:'FROZEN'}}),1);
  const savedPause=await get();assert.equal(savedPause.state,'APPROVED');
  assert.equal(savedPause.sourceHash,a.sourceHash);assert.equal(savedPause.blocked,null);
  assert.equal(savedPause.preview.heldRentFen,returned.preview.heldRentFen);
  assert.equal(await h.db.payment.count({where:{bill:{orderId:order.id}}}),order.bills.length);
  assert.equal(await h.db.luxuryBlindBoxAllocation.count({where:{orderId:order.id}}),1);
  assert.equal(h.payment.providerCalls+h.esignCalls+h.externalCalls,0);
  return;
 }
 if(exchange==='RETAIN'){
  const base='/admin/luxury/blind-box/orders/'+order.id;
  const first=await retain(used);
  const rotation=await h.post(base+'/rotations',{custodyId:used.id,exchangeAt:first.end.toISOString(),handoverLocation:'本地换车场地'});
  await drawAndSign(rotation.id,true);
  ctx.mock.timers.setTime(+first.end);
  await receive(allocation.id,'ROTATION_RETURN',630);
  await first.settle(120,8325);
  // Hand the next car over at the instant the first is physically received.
  const next=await deliver(rotation.id,700);
  assert.notEqual(next.vehicleId,used.vehicleId);
  const second=await retain(next);
  assert.notEqual(first.cross,second.cross);
  ctx.mock.timers.setTime(+next.rotationDueAt+30*60_000);
  await receive(rotation.id,'SEGMENT_RETURN',710);
  const usage=await userCalendar(),segment=usage.segments[0];
  assert.ok(!JSON.stringify(usage).includes(used.vin)&&!JSON.stringify(usage).includes(used.assignmentId));
  assert.equal(segment.id,undefined);assert.equal(segment.state,'EARLY_RETURN');
  assert.equal(segment.first,+used.deliveredAt);assert.equal(segment.returned,Date.now());
  assert.equal(segment.months.length,3);assert.equal(usage.expiresAt,pre.expiresAt);
  assert.equal(segment.months[0].from,+startsAt);
  assert.deepEqual(segment.flags,[]);
  assert.equal(segment.voluntary.balance,3-segment.voluntary.used);
  assert.equal(segment.months.find((m:any)=>m.state==='PARTIAL').allowance,null);
  const verify=await staffCalendar();assert.equal(verify.segments[0].id,used.segmentReservationId);
  assert.deepEqual(verify.segments[0].months,segment.months);
  assert.equal(await h.db.luxuryBlindBoxCustody.count({where:{orderId:order.id}}),2);
  await second.settle(30,2081);
  const {checkDrawMonths}=await import('./partner-draw-month-fixture');
  await checkDrawMonths(h,used,next,startsAt);
  // Verify a month that includes either part of the first assignment or
  // both cars. Only one true boundary needs a customer photo.
  const p=currentMonths[0],meterRoute='/customer/usage-segments/';
  const entries=await h.db.usageSegment.findMany({where:{periodId:p.id},orderBy:{startAt:'asc'}});
  const tail=entries.at(-1)!;assert.equal(tail.status,'OPEN');
  const evidence=await h.proof(customer,'mileage',true);
  const payload={readingKm:entries.length===1?610:704,recordedAt:new Date(firstClock.end).toISOString(),
   fileIds:[evidence.id],idempotencyKey:randomUUID()};
  const path=meterRoute+tail.id+'/readings';
  await h.reject(path,payload,other,'NOT_FOUND');
  await h.reject(path,{...payload,recordedAt:new Date(firstClock.end-1).toISOString()},customer,'BOUNDARY_EVIDENCE');
  const reading=await h.post(path,payload,customer);
  assert.equal((await h.post(path,payload,customer)).id,reading.id);
  await h.reject('/customer/files/'+evidence.id,undefined,customer,'NOT_FOUND');
  const afterMonth=await h.db.usageSegment.findFirstOrThrow({where:{periodId:currentMonths[1].id}});
  await h.reject(meterRoute+afterMonth.id+'/readings',{...payload,idempotencyKey:randomUUID()},customer,'NOT_FOUND');
  await h.post('/admin/mileages/'+reading.id+'/review',{decision:'APPROVED',boundaryConfirmed:true,note:'模拟实际月界照片，逐车核验'});
  const ready=await h.db.usagePeriod.findUniqueOrThrow({where:{id:p.id}});
  assert.equal(ready.status,'READY');
  const confirm={revision:ready.revision,idempotencyKey:randomUUID()};
  const close=()=>h.post('/admin/usage-periods/'+p.id+'/settle',confirm,h.finance);
  const result=await close();
  assert.equal(result.usedKm,entries.length===1?10:34);
  assert.equal(result.excessAmount,0);assert.deepEqual(await close(),result);
  assert.equal(await h.db.bill.count({where:{orderId:order.id,type:'MILEAGE_EXCESS'}}),0);
  assert.equal(await h.db.usageSegment.count({where:{periodId:p.id,status:'FROZEN'}}),entries.length);
  const {exerciseAdditionalStatement}=await import('./partner-base-statement-fixture');
  const agreement=await h.db.partnerAgreementVehicle.findUniqueOrThrow({where:{vehicleId:next.vehicleId}});
  const rentUrl='/admin/partners/'+agreement.ownerId+'/additional-rent?'+new URLSearchParams({
   vehicleId:next.vehicleId,assignmentId:next.assignmentId,agreementVersionId:agreement.agreementVersionId});
  assert.equal((await h.get(rentUrl)).result.posting.state,'OPEN');
  ctx.mock.timers.setTime(Date.now()+35*86400000);
  const operator=await h.staff('OPERATIONS','retention-close');
  await exerciseAdditionalStatement(h.db,()=>h.get(rentUrl,operator),'RETENTION');
  assert.equal(h.esignCalls+h.externalCalls+h.payment.providerCalls,0);
  return;
 }
 if(exchange==='OVERDUE')throw new Error('Overdue scenario requires a flex order');
 const pendingDesignation=await designationJourney(h,used,customer,other,archive,exchange,ctx,{sign:drawAndSign,deliver,adjustRent});
 if(exchange){
  const refunds=exchange==='DELIVER'?2:exchange==='LATE'?0:1;
  assert.equal(h.payment.refunds.size,refunds);
  assert.equal(h.payment.providerCalls,refunds*2); // isolated refunds with synthetic payment queries
  assert.equal(h.esignCalls+h.externalCalls,0);
  return;
 }
 const originalPeriods=await h.db.usagePeriod.findMany({where:{orderId:order.id},orderBy:{sequence:'asc'},select:{id:true,startDate:true,endDate:true}});
 const tasksPath='/admin/luxury/blind-box/rotation-tasks';
 const task=async()=> (await h.get(tasksPath+'?orderId='+order.id)).items.find((item:any)=>item.custodyId===used.id);
 const currentTask=await task();
 assert.equal(currentTask.state,'PLAN');
 const car=await h.db.vehicle.findUniqueOrThrow({where:{id:used.vehicleId}});
 assert.equal(currentTask.vehicleId,car.id);
 assert.equal(currentTask.plateNumber,car.plateNumber);
 assert.equal(currentTask.title,car.title);
 await h.reject(tasksPath,undefined,h.finance,'FORBIDDEN');
 const create='/admin/luxury/blind-box/orders/'+order.id+'/rotations';
 const planRotation={custodyId:used.id,exchangeAt:used.rotationDueAt.toISOString(),handoverLocation:'本地换车场地'};
 const original=await h.post(create,planRotation);
 assert.deepEqual(await h.post(create,planRotation),original);
 assert.equal((await task()).state,'AWAITING_RECEIPT');
 const inbox=async()=> (await h.get('/customer/luxury/blind-box/rotation-notices',customer)).items.filter((n:any)=>n.orderId===order.id);
 const [first]=await inbox();
 const {checkRotationDisclosure}=await import('../src/luxury-blindbox/rotation-notice-scan');
 const recheck=()=>h.db.serial(tx=>checkRotationDisclosure(tx,{id:original.id,orderId:order.id},new Date()));
 await Promise.all([recheck(),recheck()]);
 assert.deepEqual(await inbox(),[first]);
 assert.equal((await h.get('/customer/luxury/blind-box/rotation-notices',other)).items.some((r:any)=>r.orderId===order.id),false);
 assert.equal(first.status,'AWAITING_RECEIPT');
 assert.equal(first.receivedAt,null);
 assert.equal(first.allocationId,original.id);
 assert.equal(first.deadlineAt,used.rotationDueAt.toISOString());
 assert.equal(first.location,planRotation.handoverLocation);
 assert.equal(/vehicleId|vin|lessorId|packageHash|customerId|fallback/i.test(JSON.stringify(Object.keys(first))),false);
 const rotation=await h.post(create,{...planRotation,expectedRevision:original.revision,handoverLocation:'新交接场地'});
 assert.notEqual(rotation.revision,original.revision);
 const revised=await inbox();
 assert.equal(revised.length,1);
 assert.equal(revised[0].location,'新交接场地');
 assert.notEqual(revised[0].id,first.id);
 assert.equal(await h.db.luxuryBlindBoxRotationNotice.count({where:{allocationId:rotation.id}}),2);
 assert.ok((await h.db.luxuryBlindBoxRotationNotice.findUniqueOrThrow({where:{id:first.id}})).withdrawnAt);
 // A verified supply loss must invalidate the previous receipt even if the same supply returns.
 const route='/customer/luxury/blind-box/allocations/'+rotation.id;
 const candidates=await h.get(route+'/candidates?round=FIRST',customer);
 const acknowledgement={revision:candidates.revision,candidateFingerprint:candidates.fingerprint};
 await h.post(route+'/acknowledge-rotation',acknowledgement,customer);
 const ready=await h.db.luxuryBlindBoxAllocation.findUniqueOrThrow({where:{id:rotation.id}});
 await h.db.vehicle.update({where:{id:ready.currentVehicleId!},data:{holdId:null}});
 try{
  await recheck();
  await recheck();
  assert.deepEqual(await inbox(),[]);
  assert.equal((await task()).state,'VERIFY');
 }finally{
  await h.db.vehicle.update({where:{id:ready.currentVehicleId!},data:{holdId:ready.currentHoldId}});
 }
 await recheck();
 const [restored]=await inbox();
 assert.equal(restored.status,'AWAITING_RECEIPT');
 assert.equal(restored.revision,ready.revision+1);
 await h.reject(route+'/acknowledge-rotation',acknowledgement,customer,'BLIND_BOX_CANDIDATES_CHANGED');
 const stale=await h.db.luxuryBlindBoxRotationNotice.findUniqueOrThrow({where:{id:revised[0].id}});
 assert.equal(stale.withdrawalCode,'SUPPLY_LOST');
 assert.ok(stale.receivedAt&&stale.receiptHash);
 await drawAndSign(rotation.id,true);
 assert.equal((await task()).state,'AWAITING_RETURN');
 assert.deepEqual(await inbox(),[]);
 assert.equal(await h.db.luxuryBlindBoxCustody.count({where:{orderId:order.id,returnedAt:null}}),1);
 ctx.mock.timers.setTime(+used.rotationDueAt);
 async function receive(allocationId:string,direction:'ROTATION_RETURN'|'SEGMENT_RETURN',readingKm:number){
  const returned={direction,allocationId,actualAt:new Date().toISOString(),readingKm,location:'本地换车场地',inspection:'已实际收回查验',
   fileIds:[(await h.proof(h.maker,'evidence',true)).id],idempotencyKey:randomUUID()};
  const received=await h.post(physical,returned);
  assert.deepEqual(await h.post(physical,returned),received);
  const closed=await h.db.luxuryBlindBoxCustody.findFirstOrThrow({where:{allocationId}});
  assert.equal(closed.returnKind,direction==='ROTATION_RETURN'?'ROTATION':'SEGMENT_RETURN');assert.equal(closed.returnHandoverId,received.id);
  const fact=await h.db.vehicleReceiptEvent.findUniqueOrThrow({where:{id:closed.receiptEventId!}});
  assert.equal(fact.readingKm,readingKm);assert.equal(closed.returnedAt?.toISOString(),fact.receivedAt.toISOString());
  const receiptView=await h.get('/customer/handovers/'+received.id,customer);assert.equal(receiptView.signingReadiness.stage,'RECEIVED');
 }
 const rotationBill=(custodyId:string)=>'/admin/luxury/blind-box/orders/'+order.id+'/custodies/'+custodyId+'/rotation-settlement';
 const base=rotationBill(used.id);
 await h.reject(base,undefined,h.finance,'FORBIDDEN');
 await h.reject(base,undefined,h.reviewer,'BLIND_BOX_RETENTION_RETURN');
 ctx.mock.timers.tick(180*60000);
 await receive(allocation.id,'ROTATION_RETURN',640);
 assert.equal((await h.db.luxuryBlindBoxDesignation.findUniqueOrThrow({where:{id:pendingDesignation}})).status,'EXPIRED');
 const overdueWhere=await checkOverdue(base,used.rotationDueAt);
 assert.equal(await task(),undefined);
 ctx.mock.timers.tick(60000);
 const replacement=await deliver(rotation.id,700);
 assert.notEqual(replacement.vehicleId,used.vehicleId);
 assert.equal(replacement.segmentReservationId,used.segmentReservationId);
 const {requireElectronicSwapChain}=await import('../src/vehicle-changes/electronic-source');
 const checkChain=()=>h.db.serial(async tx=>requireElectronicSwapChain(tx,await tx.order.findUniqueOrThrow({where:{id:order.id}})));
 assert.equal((await checkChain()).ready,true);
 await assert.rejects(h.db.serial(async tx=>requireElectronicSwapChain(tx,{...await tx.order.findUniqueOrThrow({where:{id:order.id}}),vehicleId:used.vehicleId})));
 const back=await h.post('/admin/luxury/blind-box/orders/'+order.id+'/rotations',{custodyId:replacement.id,exchangeAt:replacement.rotationDueAt.toISOString(),handoverLocation:'本地换车场地'});
 await drawAndSign(back.id,true);
 ctx.mock.timers.setTime(+replacement.rotationDueAt);
 await receive(rotation.id,'ROTATION_RETURN',730);
 const onTime=await h.get(rotationBill(replacement.id),h.reviewer);
 assert.equal(onTime.amountFen,0);
 assert.deepEqual(onTime.events,[]);
 assert.equal(await h.db.bill.count({where:overdueWhere}),1);
 ctx.mock.timers.tick(60000);
 const again=await deliver(back.id,800);
 assert.equal(again.vehicleId,used.vehicleId);
 assert.notEqual(again.id,used.id);
 assert.equal((await checkChain()).ready,true);
 assert.equal(+again.rotationDueAt,+again.deliveredAt+720*3600000);
 assert.deepEqual(await h.db.usagePeriod.findMany({where:{orderId:order.id},orderBy:{sequence:'asc'},select:{id:true,startDate:true,endDate:true}}),originalPeriods);
 ctx.mock.timers.tick(3600000);
 await receive(back.id,'SEGMENT_RETURN',810);
 const ended=await userCalendar();assert.equal(ended.segments[0].first,+startsAt+60_000);
 assert.equal(ended.segments[0].state,'EARLY_RETURN');
 assert.ok(ended.segments[0].flags.includes('SHORT_WINDOW')&&ended.segments[0].flags.includes('GAP'));
 assert.equal(ended.segments[0].voluntary,null);
 assert.equal(ended.expiresAt,pre.expiresAt);
 assert.equal((await checkChain()).ready,true);
 assert.equal(await h.db.usageAccount.count({where:{orderId:order.id}}),1);
 for(const kind of ['BLIND_BOX_ALLOCATION','BLIND_BOX_CROSS_ALLOCATION','BLIND_BOX_CROSS_LESSOR']){
  const signed=await h.db.electronicSigningTask.findFirstOrThrow({where:{orderId:order.id,kind,status:'ARCHIVED'},include:{parties:true}});
  assert.equal(signed.parties.length,kind==='BLIND_BOX_ALLOCATION'?3:4);assert.ok(signed.parties.every(p=>p.status==='SIGNED'));
 }
 assert.equal(h.payment.providerCalls+h.esignCalls+h.externalCalls,0);
}
