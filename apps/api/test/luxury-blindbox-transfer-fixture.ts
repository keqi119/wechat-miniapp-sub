import {lateJourney} from './luxury-blindbox-late-fixture';
import {performanceJourney} from './luxury-blindbox-performance-fixture';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import type {TestContext} from 'node:test';
import type {LuxuryBlindBoxCustody} from '@prisma/client';
import type {JourneyHarness} from './seven-module-journey-fixtures';

export type RecoveryFlows={excuse?:boolean;pause?:{prebook:(plannedAt:number)=>Promise<void>;prepared:boolean};crossing?:{boundary:'IN_USE'|'BACK'|'OUT';pay:()=>Promise<number>};adjustRent?:boolean;sign:(id:string,rotation:boolean)=>Promise<void>;deliver:(id:string,km:number)=>Promise<LuxuryBlindBoxCustody>};
export async function transferJourney(h:JourneyHarness,used:LuxuryBlindBoxCustody,customer:any,other:any,
 path:string,paymentId:string,d:any,ctx:TestContext,{sign,deliver,adjustRent,crossing,pause,excuse}:RecoveryFlows,late=false){
 const {orderId}=used,route=path+'/transfers',ops=route.replace('/customer/','/admin/');
 const head=()=>h.get(ops,h.maker),mine=()=>h.get(route,customer);
 const order=()=>h.db.order.findUniqueOrThrow({where:{id:orderId}});
 const periods=()=>h.db.usagePeriod.findMany({where:{orderId},orderBy:{sequence:'asc'},select:{id:true,startDate:true,endDate:true}});
 const before=await periods();
 const offerId=d.offerId;
 const locks=()=>h.db.vehicleHold.findMany({where:{designationOfferId:offerId,status:'HELD'}});
 const assigned=(await locks()).find(r=>r.capacityRole==='OUTBOUND')!.vehicleId;
 const car=await h.db.vehicle.findUniqueOrThrow({where:{id:assigned}});
 const start=Date.parse(d.startsAt);
 let monthPaid=0;
 const due=+used.deliveredAt+30*86400000;
 const advance=()=>h.get('/customer/luxury/blind-box/orders/'+orderId+'/advance',customer);
 if(crossing?.boundary==='OUT'){
  ctx.mock.timers.setTime(due-1);
  assert.equal((await advance()).state,'PREPAID');
 }
 ctx.mock.timers.setTime(start);
 await h.db.eSignAccount.update({where:{customerId:customer.id},data:{checkedAt:new Date()}});
 await h.reject(route,undefined,other,'NOT_FOUND');
 await h.reject(ops,undefined,h.finance,'FORBIDDEN');
 const custody=()=>h.get('/admin/luxury/blind-box/orders/'+orderId+'/custody',h.maker);
 assert.equal((await custody()).items[0].exchangeBooked,true);
 const first=await head();
 assert.equal(first.nextLeg,'ORIGINAL_RETURN');assert.equal((await mine()).version,undefined);
 const evidence=async()=> (await h.proof(h.maker,'evidence',true)).id;
 const common={actualAt:new Date().toISOString(),agent:'出租方交接专员',energy:'油量 80%',location:'本地交接区',authorityChecked:true,
  inspection:'外观与车内、功能已核对，原划痕见附件',accessories:'钥匙和证件完整',opinion:'无异议'};
 const old={...common,leg:first.nextLeg,readingKm:610,fileIds:[await evidence()],version:first.version,idempotencyKey:randomUUID()};
 await h.reject(ops,{...old,leg:'DESIGNATED_DELIVERY',qualificationChecked:true},h.maker,'BLIND_BOX_TRANSFER_CHANGED');
 await h.reject(ops,{...old,readingKm:1},h.maker,'MILEAGE_REGRESSION');
 await h.reject(ops,{...old,fileIds:[(await h.proof(h.reviewer,'evidence',true)).id]},h.maker,'FILE_OWNERSHIP');
 const original=await h.post(ops,old);
 assert.equal((await h.post(ops,old)).id,original.id);
 await h.reject(ops,{...old,readingKm:611},h.maker,'IDEMPOTENCY_CONFLICT');
 assert.equal((await order()).currentAssignmentId,null);
 assert.equal((await h.get('/customer/handovers/'+original.id,customer)).signingReadiness.stage,'RECEIVED');
 assert.equal((await h.db.luxuryBlindBoxCustody.findUniqueOrThrow({where:{id:used.id}})).returnKind,'EXCHANGE_RETURN');
 assert.equal((await locks()).length,2);
 const interim=(await h.get(path+'/settlements',customer)).items[0];
 assert.equal(interim.canRequest,false);assert.equal(interim.transferStarted,true);assert.equal(interim.performance,undefined);
 await h.reject(path+'/settlements/'+paymentId+'/request',{revision:0,idempotencyKey:randomUUID(),note:'已交还'},customer,'BLIND_BOX_CANCELLATION_STATE');
 const previous=process.env.LUXURY_POINTS_ACCRUAL_ENABLED;
 ctx.after(()=>{if(previous===undefined)delete process.env.LUXURY_POINTS_ACCRUAL_ENABLED;else process.env.LUXURY_POINTS_ACCRUAL_ENABLED=previous;});
 process.env.LUXURY_POINTS_ACCRUAL_ENABLED='true';
 const customerId=used.customerId;
 const points=async()=>((await h.db.luxuryPointsAccount.findUnique({where:{customerId}}))?.state as any)?.netConsumptionFen??0;
 const beforePoints=await points();
 const journal=async()=>h.db.luxuryPointsJournal.count({where:{customerId}});
 const postings=await journal();
 if(crossing?.boundary==='OUT'){
  monthPaid=await crossing.pay();
  assert.equal(await points(),beforePoints+monthPaid);
  assert.equal(await journal(),postings+1);
  common.actualAt=new Date().toISOString();
 }
 const second=await head();
 const orig=await h.db.luxuryBlindBoxDesignationTransfer.findUniqueOrThrow({where:{handoverId:original.id}});
 await h.db.luxuryBlindBoxDesignationTransfer.update({where:{id:orig.id},data:{sourceHash:'0'.repeat(64)}});
 await h.reject(route,undefined,customer,'BLIND_BOX_TRANSFER_CHANGED');
 await h.db.luxuryBlindBoxDesignationTransfer.update({where:{id:orig.id},data:{sourceHash:orig.sourceHash}});
 assert.equal(second.nextLeg,'DESIGNATED_DELIVERY');
 const drive={...common,leg:second.nextLeg,readingKm:car.mileageKm+1,fileIds:[await evidence()],qualificationChecked:true,
  version:second.version,idempotencyKey:randomUUID()};
 await h.reject(ops,{...drive,version:first.version},h.maker,'BLIND_BOX_TRANSFER_CHANGED');
 await h.db.vehicle.update({where:{id:car.id},data:{conditionDisclosure:'刚更改的披露'}});
 await h.reject(ops,drive,h.maker,'BLIND_BOX_TRANSFER_CAR');
 await h.db.vehicle.update({where:{id:car.id},data:{conditionDisclosure:car.conditionDisclosure}});
 const pending=await h.post(ops,drive);
 assert.equal((await mine()).steps[1].status,'PUBLISHED');
 assert.equal((await order()).currentAssignmentId,null);
 const note=await h.get('/customer/handovers/'+pending.id,customer);
 await h.reject('/customer/handovers/'+pending.id,undefined,other,'NOT_FOUND');
 await h.reject('/customer/files/'+drive.fileIds[0],undefined,other,'NOT_FOUND');
 await h.post('/customer/handovers/'+pending.id+'/object',{revision:note.revision,manifestHash:note.manifestHash,
  readFileIds:drive.fileIds,fileIds:[],reason:'请更正油量',idempotencyKey:randomUUID()},customer);
 const amended=await head();
 assert.equal(amended.nextLeg,'DESIGNATED_DELIVERY');
 const fix={...drive,version:amended.version,energy:'油量 70%',fileIds:[await evidence()],idempotencyKey:randomUUID()};
 await h.reject(ops,fix,h.maker,'BLIND_BOX_TRANSFER_CHANGED');
 const next=await h.post(ops,{...fix,previousRevision:1});
 const customerView=await h.get('/customer/handovers/'+next.id,customer);
 const {revision,manifestHash,onlineRecord:{documentId,termsVersion,termsHash}}=customerView;
 assert.equal(revision,2);
 assert.equal((await h.raw('/customer/files/'+fix.fileIds[0],undefined,customer)).status,200);
 await h.post('/customer/handovers/'+next.id+'/confirm',{revision,manifestHash,readFileIds:fix.fileIds,fileIds:[],
  documentId,termsVersion,termsHash,termsAccepted:true,idempotencyKey:randomUUID()},customer);
 assert.equal((await order()).currentAssignmentId,null);
 assert.equal((await locks()).length,2);
 const finish='/admin/handovers/'+next.id+'/complete',done={revision,idempotencyKey:randomUUID()};
 await h.post(finish,done);await h.post(finish,done);
 assert.equal(await points(),beforePoints+monthPaid+379700);
 assert.equal(await journal(),postings+(monthPaid?1:0)+3);
 const active=await order();
 assert.equal(active.vehicleId,assigned);assert.ok(active.currentAssignmentId);
 assert.deepEqual((await locks()).map(l=>l.capacityRole),['RETURN']);
 assert.equal((await mine()).steps[1].status,'COMPLETED');
 assert.ok((await custody()).items[0].returnedAt);
 assert.equal(await h.db.luxuryBlindBoxCustody.count({where:{orderId}}),1);
 assert.equal(await h.db.vehicleAssignment.count({where:{orderId}}),2);
 if(crossing?.boundary==='OUT')assert.equal((await periods()).length,2);
 else assert.deepEqual(await periods(),before);
 const third=await head();
 assert.equal(third.nextLeg,'DESIGNATED_RETURN');
 assert.equal(third.canPrepareReturn,true);
 const list='/customer/luxury/blind-box/designation-orders';
 if(crossing){
  const root='/customer/luxury/blind-box/orders/'+orderId;
  const state=await h.get(root+'/designations',customer);
  assert.equal(state.ruleVersionId,'BLIND_BOX_FLEX_30D_V1');
  assert.equal((await h.get(root+'/segments',customer)).balance.designatedDueAt,Date.parse(d.endsAt));
 }
 assert.ok((await h.get(list,customer)).items.some((item:any)=>item.orderId===orderId));
 assert.deepEqual((await h.get(list,other)).items,[]);
 const prepare=ops.replace('/transfers','/return-allocation');
 const input={version:third.version,idempotencyKey:randomUUID()};
 await h.reject(prepare,input,h.finance,'FORBIDDEN');
 await h.reject(prepare,{...input,version:input.version==='0'.repeat(64)?'1'.repeat(64):'0'.repeat(64)},h.maker,'REVISION_CONFLICT');
 const oldHold=(await locks())[0];
 assert.notEqual(oldHold.vehicleId,used.vehicleId);
 if(excuse){
  const when=Date.parse(d.endsAt);
  const staffPath='/admin/luxury/blind-box/orders/'+orderId+'/flex-pause';
  const minePath=staffPath.replace('/admin/','/customer/');
  assert.ok(!(await h.get(staffPath,h.maker)).actions.includes('EXCUSE'));
  ctx.mock.timers.setTime(when);
  const back={...common,leg:third.nextLeg,readingKm:drive.readingKm+18,actualAt:new Date(when).toISOString(),
   fileIds:[await evidence()],version:third.version,idempotencyKey:randomUUID()};
  const returned=await h.post(ops,back);
  assert.deepEqual(await h.post(ops,back),returned);
  const review=await h.get(staffPath,h.maker);
  assert.equal(review.state,'REVIEW');
  assert.deepEqual(review.actions,['EXCUSE']);
  assert.ok(!(await h.get(minePath,customer)).actions.includes('EXCUSE'));
  assert.equal((await locks()).length,1);
  const body={action:'EXCUSE',cause:'SUPPLIER',reason:'模拟供方不能继续安排车辆，已核对收回记录与凭据',
   fileIds:[await evidence()],revision:review.revision,sourceHash:review.sourceHash,idempotencyKey:randomUUID()};
  await h.reject(staffPath,body,h.finance,'FORBIDDEN');
  await h.reject(staffPath,{...body,sourceHash:'0'.repeat(64)},h.maker,'DRAW_PAUSE_CHANGED');
  const done=await h.post(staffPath,body);
  assert.deepEqual(await h.post(staffPath,body),done);
  assert.equal(done.effectiveAt,when);
  assert.equal((await head()).pausedAt,when);
  assert.equal((await locks()).length,0);
  return;
 }
 if(pause){
  const next=pause.prepared?await h.post(prepare,input):null;
  assert.equal(Date.parse(d.endsAt),due);
  await pause.prebook(due);
  const fresh=await head();
  assert.equal(fresh.canPrepareReturn,false);
  assert.equal(fresh.pauseAt,due);
  assert.equal((await mine()).pauseAt,due);
  const customerRecord=(await h.get(path.slice(0,path.lastIndexOf('/')),customer)).items[0];
  assert.equal(customerRecord.pauseAt,due);
  assert.equal(customerRecord.recovery,undefined);
  if(!next)await h.reject(prepare,{...input,version:fresh.version},h.maker,'DRAW_PAUSE_BOOKED');
  ctx.mock.timers.setTime(due);
  assert.equal((await advance()).state,'WAITING');
  const back={...common,leg:fresh.nextLeg,readingKm:drive.readingKm+18,actualAt:new Date(due).toISOString(),
    fileIds:[await evidence()],version:fresh.version,idempotencyKey:randomUUID()};
  const returned=await h.post(ops,back);
  assert.deepEqual(await h.post(ops,back),returned);
  const final=await head();
  assert.equal(final.nextLeg,null);
  assert.equal(final.canPrepareReturn,false);
  assert.equal(final.recovery,undefined);
  assert.equal(final.pausedAt,due);
  assert.equal((await locks()).length,0);
  if(next){
   assert.equal((await h.db.luxuryBlindBoxAllocation.findUniqueOrThrow({where:{id:next.id}})).status,'CANCELLED');
   assert.equal(await h.db.vehicleHold.count({where:{blindBoxAllocationId:next.id,status:'HELD'}}),0);
  }
  assert.equal((await order()).currentAssignmentId,null);
  assert.equal((await advance()).state,'PAUSED');
  const receipt=await h.db.vehicleReceiptEvent.findFirstOrThrow({where:{orderId,handoverId:returned.id}});
  assert.notEqual(receipt.handoverId,original.id);
  const last=await h.db.luxuryDrawPause.findFirstOrThrow({where:{orderId,action:'RECEIVE'}});
  assert.equal((last.source as any).receipt.id,receipt.id);
  assert.equal((last.source as any).receipt.proof,returned.id);
  assert.equal((await h.get(path.slice(0,path.lastIndexOf('/')),customer)).items[0].transferStage,'PAUSED');
  assert.equal(await points(),beforePoints+379700);
  return;
 }
 const setReady=(id:string,ready:boolean)=>h.db.vehicle.update({where:{id},data:{catalogPublished:ready}});
 await setReady(oldHold.vehicleId,false);
 await setReady(used.vehicleId,false);
 await h.reject(prepare,input,h.maker,'BLIND_BOX_RETURN_SHORTAGE');
 assert.equal((await locks())[0].id,oldHold.id);
 await setReady(used.vehicleId,true);
 const recovery=await h.post(prepare,input);
 assert.deepEqual(await h.post(prepare,input),recovery);
 assert.equal((await mine()).recovery.id,recovery.id);
 assert.equal((await head()).canPrepareReturn,false);
 assert.equal((await locks()).length,0);
 const allocation='/customer/luxury/blind-box/allocations/'+recovery.id;
 const candidates=allocation+'/candidates?round=FIRST';
 await h.reject(candidates,undefined,other,'NOT_FOUND');
 const selection=await h.get(candidates,customer);
 assert.equal(selection.mechanism,'ORIGINAL_MODEL');
 assert.equal(selection.items.length,1);
 await setReady(used.vehicleId,false);
 await setReady(oldHold.vehicleId,true);
 const changed=await h.get(candidates,customer);
 assert.notEqual(changed.fingerprint,selection.fingerprint);
 await h.reject(allocation+'/draw',{round:'FIRST',revision:selection.revision,candidateFingerprint:selection.fingerprint,
  idempotencyKey:randomUUID()},customer,'BLIND_BOX_CANDIDATES_CHANGED');
 assert.equal(await h.db.luxuryBlindBoxDraw.count({where:{allocationId:recovery.id}}),0);
 await setReady(used.vehicleId,true);
 await setReady(oldHold.vehicleId,false);
 const mineList='/customer/luxury/blind-box/orders/'+orderId+'/allocations';
 const opened=(await h.get(mineList,customer)).items.find((r:any)=>r.id===recovery.id);
 assert.equal(opened.kind,'RETURN');assert.ok(opened.location);assert.equal(opened.designationId,d.designationId);
 await sign(recovery.id,false);
 const ready=await h.db.luxuryBlindBoxAllocation.findUniqueOrThrow({where:{id:recovery.id}});
 assert.equal(ready.currentVehicleId,used.vehicleId);
 assert.equal(ready.status,'CONFIRMED');
 assert.equal((await h.db.luxuryBlindBoxDraw.findFirstOrThrow({where:{allocationId:ready.id}})).pointsSpent,0);
 assert.equal((await order()).vehicleId,assigned);
 assert.equal(await h.db.luxuryBlindBoxCustody.count({where:{orderId}}),1);
 if(crossing?.boundary==='IN_USE'){
  ctx.mock.timers.setTime(due-1);
  assert.equal((await advance()).state,'PREPAID');
  ctx.mock.timers.setTime(due);
  monthPaid=await crossing.pay();
  assert.equal((await periods()).length,2);
 }
 const receiptClock=Date.parse(d.endsAt)+(late?3*3600000:0);
 ctx.mock.timers.setTime(receiptClock);
 await h.reject('/admin/luxury/blind-box/orders/'+orderId+'/handovers',{direction:'DELIVERY',allocationId:ready.id,
  actualAt:new Date().toISOString(),readingKm:611,location:'本地交接场地',inspection:'实际尚未归还',
  fileIds:[await evidence()],idempotencyKey:randomUUID()},h.maker,'BLIND_BOX_RECOVERY_RECEIPT');
 const back={...common,leg:third.nextLeg,readingKm:drive.readingKm+18,actualAt:new Date(late?receiptClock:start+2*86400000).toISOString(),
  fileIds:[await evidence()],version:third.version,idempotencyKey:randomUUID()};
 const last=await h.post(ops,back);
 assert.equal((await order()).currentAssignmentId,null);
 assert.equal((await mine()).steps[2].status,'COMPLETED');
 assert.equal((await h.get('/customer/handovers/'+last.id,customer)).signingReadiness.stage,'RECEIVED');
 assert.equal((await h.post(ops,back)).id,last.id);
 assert.equal((await locks()).length,0);
 assert.equal(await h.db.vehicleReceiptEvent.count({where:{orderId}}),2);
 assert.equal((await h.db.vehicle.findUniqueOrThrow({where:{id:assigned}})).mileageKm,back.readingKm);
 if(crossing?.boundary==='BACK'){
  assert.equal((await periods()).length,1);
  monthPaid=await crossing.pay();
  assert.equal((await periods()).length,1);
 }else if(crossing)assert.equal((await periods()).length,2);
 else assert.deepEqual(await periods(),before);
 const scoped=(await h.get(path.slice(0,path.lastIndexOf('/')),customer)).items[0];
 assert.equal(scoped.transferStage,'RETURN_DUE');
 assert.deepEqual(scoped.handovers.map((w:any)=>w.id).sort(),[original.id,next.id,last.id].sort());
 assert.equal(scoped.recovery.id,ready.id);
 assert.equal(scoped.recovery.status,'CONFIRMED');
 const finishRefund=late?await lateJourney(h,customer,other,path,paymentId,last.id):await performanceJourney(h,customer,other,path,paymentId,last.id);
 ctx.mock.timers.setTime(receiptClock+60_000);
 const restored=await deliver(ready.id,611);
 const afterSwap=(await h.get(mineList,customer)).items;
 assert.equal(afterSwap.find((x:any)=>x.id===used.allocationId)?.vehicleUse,'RETURNED');
 assert.equal(afterSwap.find((x:any)=>x.id===ready.id)?.vehicleUse,'ACTIVE');
 assert.equal(restored.vehicleId,used.vehicleId);assert.notEqual(restored.id,used.id);
 assert.equal(+restored.deliveredAt,receiptClock+60_000);
 assert.equal(restored.segmentReservationId,used.segmentReservationId);
 assert.equal(+restored.rotationDueAt-+restored.deliveredAt,720*3600000);
 assert.equal(await h.db.vehicleAssignment.count({where:{orderId}}),3);
 assert.equal(await h.db.luxuryBlindBoxCustody.count({where:{orderId,returnedAt:null}}),1);
 assert.equal((await h.db.luxuryBlindBoxDesignation.findUniqueOrThrow({where:{id:d.designationId}})).status,'CLOSED');
 assert.equal((await h.get(path.slice(0,path.lastIndexOf('/')),customer)).items[0].transferStage,'RESTORED');
 assert.equal((await h.get(list,customer)).items.filter((v:any)=>v.orderId===orderId).length,1);
 const afterPeriods=await periods();
 if(ready.ruleVersionId==='BLIND_BOX_FLEX_30D_V1'){
  assert.equal(before.length,1);assert.equal(afterPeriods.length,crossing?2:1);
  assert.equal(afterPeriods[0].id,before[0].id);
  assert.equal(+afterPeriods[0].startDate,+before[0].startDate);
  const originalEnd=+used.deliveredAt+30*86400000;
  const gap=+restored.deliveredAt-Date.parse(back.actualAt)+Date.parse(drive.actualAt)-start;
  assert.equal(afterPeriods[0].endDate.toISOString().slice(0,10),new Date(originalEnd+(crossing?0:gap)+8*3600000).toISOString().slice(0,10));
  const ledger=await h.get('/customer/luxury/blind-box/orders/'+orderId+'/segments',customer);
  assert.equal(ledger.balance.usedMs,+restored.deliveredAt-+used.deliveredAt-gap);
  assert.equal(ledger.balance.paidLeftMs,originalEnd-+restored.deliveredAt+gap+(crossing?30*86400000:0));
  if(crossing){
   assert.equal(ledger.balance.paidMonths,2);
   assert.equal(ledger.balance.designatedDueAt,null);
   assert.equal(ledger.balance.continuousMs,ledger.balance.usedMs);
   assert.equal(await h.db.luxuryDrawAdvance.count({where:{orderId}}),1);
   const {drawUsageBoundary}=await import('../src/luxury-blindbox/usage-clock');
   const periods=await h.db.usagePeriod.findMany({where:{orderId},orderBy:{sequence:'asc'}});
   assert.equal(drawUsageBoundary(periods[1])!.end,+restored.deliveredAt+ledger.balance.paidLeftMs);
   assert.equal(drawUsageBoundary(periods[0])!.end,due);
   if(crossing.boundary!=='IN_USE'){
    const {UsageService}=await import('../src/usage/usage.service');
    const usage=new UsageService(h.db,()=>new Date());
    const input={idempotencyKey:randomUUID(),revision:periods[0].revision};
    const record=await usage.settle(periods[0].id,input,h.maker.id);
    assert.equal(record.usedKm,crossing.boundary==='BACK'?28:10);
    assert.equal(record.packUsedKm,0);
    assert.equal(record.excessAmount,0);
    assert.deepEqual(await usage.settle(periods[0].id,input,h.maker.id),record);
   }
  }
  assert.equal(ledger.balance.rotationAt,+restored.deliveredAt+30*86400000);
 }else assert.deepEqual(afterPeriods,before);
 const {requireElectronicSwapChain}=await import('../src/vehicle-changes/electronic-source');
 const supplySequence:import('../src/partners/rent-performance-policy').Supply[]=[];
 const checkChain=(target?:typeof supplySequence,replaceHead=false)=>h.db.serial(async tx=>{
  const snapshot=await tx.order.findUniqueOrThrow({where:{id:orderId}});
  return requireElectronicSwapChain(tx,replaceHead?{...snapshot,vehicleId:assigned}:snapshot,target);
 });
 assert.ok((await checkChain(supplySequence)).ready);
 assert.deepEqual(supplySequence.map(e=>e.source),['DRAW','DESIGNATED','DRAW']);
 assert.deepEqual(supplySequence.map(e=>e.vehicleId),[used.vehicleId,assigned,restored.vehicleId]);
 assert.deepEqual(supplySequence.map(e=>e.assignmentId),[used.assignmentId,active.currentAssignmentId,restored.assignmentId]);
 assert.ok(supplySequence.every(e=>e.ownerId&&e.agreementVersionId&&e.archiveIds.length&&e.vin));
 const rejected:typeof supplySequence=[];
 await assert.rejects(checkChain(rejected,true));
 assert.deepEqual(rejected,[],'the supplied vehicle must match the effective order before any evidence is released');
 await h.db.luxuryBlindBoxAllocation.update({where:{id:ready.id},data:{readinessSnapshot:{...ready.readinessSnapshot as any,priorModelKey:'changed'}}});
 await assert.rejects(checkChain());
 await h.db.luxuryBlindBoxAllocation.update({where:{id:ready.id},data:{readinessSnapshot:ready.readinessSnapshot as any,updatedAt:ready.updatedAt}});
 assert.ok((await checkChain()).ready);
 if(ready.ruleVersionId==='BLIND_BOX_FLEX_30D_V1'){
  const frozen=ready.readinessSnapshot as any;
  assert.ok(frozen.position.paidLeftMs>0);
  await h.db.luxuryBlindBoxAllocation.update({where:{id:ready.id},data:{updatedAt:ready.updatedAt,
   readinessSnapshot:{...frozen,position:{...frozen.position,paidLeftMs:frozen.position.paidLeftMs-1}}}});
  await assert.rejects(checkChain());
  await h.db.luxuryBlindBoxAllocation.update({where:{id:ready.id},data:{readinessSnapshot:frozen,updatedAt:ready.updatedAt}});
  assert.ok((await checkChain()).ready);
 }
 const view=supplySequence[1];
 const rentUrl='/admin/partners/'+view.ownerId+'/additional-rent?'+new URLSearchParams({assignmentId:view.assignmentId,
  vehicleId:view.vehicleId,agreementVersionId:view.agreementVersionId});
 if(!late){
  const waiting=await h.get(rentUrl);
  assert.equal(waiting.result.state,'REVIEW');
  assert.equal(waiting.result.line,undefined);
 }
 const prior=adjustRent?async()=>{
  const {exerciseAdditionalStatement}=await import('./partner-base-statement-fixture');
  ctx.mock.timers.setTime(Date.now()+35*86400000);
  return exerciseAdditionalStatement(h.db,()=>h.get(rentUrl),'DESIGNATION',true);
 }:undefined;
 await finishRefund(late?undefined:rentUrl,prior);
 if(!late){
  const {result}=await h.get(rentUrl);
  assert.equal(result.state,'READY');
  assert.equal(result.kind,'DESIGNATION');
  assert.equal(result.line.receivedFen,299700);
  assert.equal(result.line.reductionFen,99900);
  assert.equal(result.line.basisFen,199800);
  assert.equal(result.line.partnerFen,151848);
  assert.equal(result.line.serviceFen,80000);
  assert.equal(result.line.transportFen,9450);
  assert.equal(result.line.sourceHash,(await h.get(rentUrl)).result.line.sourceHash);
  assert.equal((await h.raw(rentUrl+'&partnerRateBps=9900')).status,400);
  if(!adjustRent){
   const {exerciseAdditionalStatement}=await import('./partner-base-statement-fixture');
   ctx.mock.timers.setTime(Date.now()+35*86400000);
   await exerciseAdditionalStatement(h.db,()=>h.get(rentUrl),'DESIGNATION');
  }
 }
 assert.equal(await points(),beforePoints+monthPaid+(late?379700:199800));
 assert.equal(await journal(),postings+(monthPaid?1:0)+(late?3:6));
 assert.ok((await checkChain()).ready);
}
