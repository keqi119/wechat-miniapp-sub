import {receiveResumedCar} from './direct-resume-cases';
import type {TestContext} from 'node:test';
import type {FirstOrderExample} from './segmented-lifecycle-journey';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {segmentedJourney} from './segmented-lifecycle-journey';
import {firstMainCar,handover,refreshProof} from './maincar-monthly-fixture';
import {runScenarioJourney} from './luxury-scenario-fulfillment-fixture';
import {command} from './seven-module-journey-fixtures';
import {earliestSegmentDay} from '../src/luxury-subscription/rules';
import {ensureNextMonthlyRent} from '../src/luxury-subscription/monthly-rent';
import {appId} from './maincar-request-fixture';
import {BillingService} from '../src/billing/billing';

const day=86400000;
const fee=3899900,deposit=7799800;

type Phase='PAUSE_APPROVED'|'PAUSED'|'RESERVED'|'RESUMED'|'SCENE_OUT'|'SCENE_BACK'|'DUE_2'|'MONTH_2'|'DUE_3'|'MONTH_3'|'RETURNED'|'MATURITY'|'REFUND_READY'|'CLOSED'|'RECONCILED';
export type MainCarCheck={
 phase:Phase;orderId:string;requestId:string;orderStatus:string;model:string|null;vehicleId:string|null;
 paidMs:number;remainingMs:number;usedMs:number;receivedFen:number;returnedFen:number;excessFen:number;
 partnerReceipts:{id:string;ownerId:string;vehicleId:string;kind:string;fen:number;settlementId:string}[];
};
type Observation=Pick<FirstOrderExample,'submit'|'staffAction'|'checkpoint'>&{
 through?:'CUSTOMER_CLOSED';directCheckout?:boolean;crossRenewal?:boolean;
 inspect?:(state:MainCarCheck)=>Promise<void>;
};

// Test-only observation points are outside the write transactions. Each can
// pause the synthetic clock without holding a database lock or advancing time.
export async function exerciseFirstOrder(t:TestContext,overLimit:boolean,observe:Observation={}){
 const customerOnly=observe.through==='CUSTOMER_CLOSED';
 let requestId='';
 const example={...firstMainCar.example,submit:observe.submit,staffAction:observe.staffAction,
  async checkpoint(phase:Parameters<NonNullable<FirstOrderExample['checkpoint']>>[0],ids:Record<string,string>){
   if(!requestId)requestId=ids.requestId;
   assert.ok(requestId&&requestId===ids.requestId);
   await observe.checkpoint?.(phase,ids);
  }
 };
 const clock=t.mock.timers;
 clock.enable({apis:['Date'],now:new Date('2026-12-17T10:00:00+08:00')});
 await segmentedJourney(clock,async(h,order,customer,main)=>{
  const db=h.db,where={orderId:order.id},started=observe.directCheckout?+(await db.luxuryServiceSegment.findFirstOrThrow({where})).actualDeliveryAt:Date.now();
  const path='/customer/luxury/subscriptions/'+order.id,admin='/admin/luxury/subscriptions/'+order.id;
  const read=()=>h.get(path,customer);
  const current=()=>db.order.findUniqueOrThrow({where:{id:order.id}});
  const inspect=async(phase:Phase)=>{
   if(!observe.inspect)return;
   const record=await current(),item=await read();
   if(observe.directCheckout){
    const buyer=await h.get('/customer/luxury/maincar-orders/'+order.id,customer);
    const staff=await h.get('/admin/luxury/maincar-orders/'+order.id);
    assert.equal(buyer.number,order.id);
    assert.equal(staff.number,order.id);
    assert.equal(staff.phase,buyer.phase);
    assert.equal(staff.next,buyer.next);
    assert.equal(+new Date(buyer.activeSince),started,'换用和暂停不应改变首次起租时点');
    assert.notEqual(buyer.phase,'EXCEPTION',phase);
    if(['PAUSE_APPROVED','PAUSED','RESERVED','RESUMED','SCENE_OUT','SCENE_BACK','DUE_2','MONTH_2','MONTH_3'].includes(phase)){
     assert.ok(buyer.usage,'直订详情应直接显示同一订单已付余额与剩余总权益');
     assert.deepEqual(staff.usage,buyer.usage);
     assert.equal(buyer.reservedPlate,undefined);
     if(phase==='RESERVED'){
      const bookedCar=await db.vehicle.findUniqueOrThrow({where:{id:record.vehicleId},select:{plateNumber:true}});
      assert.ok(bookedCar.plateNumber);
      assert.equal(staff.reservedPlate,bookedCar.plateNumber);
     }
     assert.equal(buyer.usage.remainingMs,item.monthlyUse.remainingMs,phase);
     assert.equal(buyer.usage.prepaidRemainingMs,item.monthlyPayment.prepaidRemainingMs,phase);
     assert.equal(buyer.usage.validUntil,item.validUntil);
     assert.equal(buyer.usage.nextDueAt,item.monthlyPayment.nextDueAt);
     assert.equal(buyer.usage.status,item.monthlyUse.status);
    }
    if(phase==='PAUSE_APPROVED'){
     assert.equal(buyer.phase,'ACTIVE');
     assert.match(buyer.label,/待收车/);
     assert.match(buyer.next,/继续计时/);
     assert.equal(buyer.usage.remainingMs,82*day);
     assert.equal(buyer.usage.prepaidRemainingMs,22*day);
    }
    if(phase==='PAUSED'){
     assert.equal(buyer.phase,'PAUSED');
     assert.equal(buyer.usage.nextDueAt,null);
     assert.equal(buyer.usage.prepaidRemainingMs,20*day);
    }
    if(phase==='RESERVED'){
     assert.equal(buyer.phase,'PENDING_ASSIGNMENT');
     assert.match(buyer.label,/恢复/);
     assert.ok(!buyer.delivery?.handoverId&&!staff.delivery?.handoverId&&!staff.delivery?.canStart,'恢复待交车时不得操作首次交付的回执');
     assert.ok(staff.delivery?.taskId,'恢复已确认且预付余额充足时，后台同号订单必须可以指派新的现场交接任务');
     assert.equal(staff.delivery.resumed,true);
     assert.equal(buyer.usage.deliveryCar.model,'488 Spider');
     assert.equal(buyer.usage.deliveryCar.year,2018);
     assert.deepEqual(Object.keys(buyer.usage.deliveryCar).sort(),['brand','model','year']);
     assert.equal(staff.usage.deliveryCar.model,buyer.usage.deliveryCar.model);
     assert.equal(buyer.delivery?.taskId,undefined);
     assert.equal(buyer.delivery?.assignee,undefined);
     const tasks=await db.fieldHandoverTask.findMany({where:{orderId:order.id,type:'DELIVERY'}});
     assert.equal(tasks.filter((t:any)=>t.status!=='CANCELLED').length,2);
     assert.equal(tasks.filter((t:any)=>t.status==='COMPLETED').length,1);
     const task=tasks.find((t:any)=>t.id===staff.delivery.taskId);
     assert.equal(task?.status,'AWAITING_ASSIGNMENT');
     assert.equal(task?.luxurySegmentId,item.currentSegment.id);
     assert.equal(task?.vehicleId,record.vehicleId);
    }
    if(['PAUSED','RESUMED','SCENE_OUT','SCENE_BACK','CLOSED'].includes(phase)){
     assert.equal(buyer.delivery.status,'COMPLETED');
     assert.equal(+new Date(buyer.delivery.actualAt),started);
     assert.equal(buyer.delivery.canStart,false);
    }
    if(phase==='SCENE_BACK'||phase==='MONTH_3')assert.equal(buyer.phase,'ACTIVE');
    if(phase==='REFUND_READY')assert.equal(buyer.phase,'SETTLING');
    if(phase==='CLOSED')assert.equal(buyer.phase,'COMPLETED');
   }
   const assignment=record.currentAssignmentId?await db.vehicleAssignment.findUniqueOrThrow({where:{id:record.currentAssignmentId}}):null;
   const vehicle=assignment?await db.vehicle.findUniqueOrThrow({where:{id:assignment.vehicleId}}):null;
   const gross=await db.payment.aggregate({where:{bill:where,status:'SUCCEEDED'},_sum:{amount:true}});
   const refunds=await db.refund.aggregate({where:{obligation:where,status:'SUCCEEDED'},_sum:{amount:true}});
   const excess=await db.bill.aggregate({where:{...where,type:'MILEAGE_EXCESS',status:{not:'VOID'}},_sum:{amount:true}});
   const claims=customerOnly?[]:await db.partnerSettlementLine.findMany({where:{...where,rentClaimKey:{not:null}},
    select:{settlementId:true,ownerId:true,sourceSnapshot:true,sourceType:true,payableAmount:true}});
   const receipts=customerOnly?[]:await db.partnerSettlementPayment.findMany({
    where:{settlementId:{in:claims.map((c:{settlementId:string})=>c.settlementId)},reconciledAt:{not:null}},
    select:{id:true,ownerId:true,settlementId:true,amount:true},orderBy:{id:'asc'}
   });
   const partnerReceipts:MainCarCheck['partnerReceipts']=[];
   for(const {id,settlementId,ownerId,amount} of receipts){
    const source=claims.filter((c:{settlementId:string})=>c.settlementId===settlementId);
    assert.equal(source.length,1);
    const [c]=source,agreement=c.sourceSnapshot.preview.agreement;
    assert.ok(agreement.vehicleId&&agreement.ownerId===ownerId&&c.ownerId===ownerId);
    assert.equal(c.payableAmount,amount);
    partnerReceipts.push({id,settlementId,ownerId,vehicleId:agreement.vehicleId,kind:c.sourceType,fen:amount});
   }
   assert.equal(h.externalCalls+h.esignCalls+h.realSmsSends,0);
   await observe.inspect({phase,orderId:order.id,requestId,orderStatus:record.status,model:vehicle?.model??null,
    vehicleId:vehicle?.id??null,paidMs:item.monthlyPayment.prepaidRemainingMs,remainingMs:item.monthlyUse.remainingMs,
    usedMs:item.monthlyUse.usedMs,receivedFen:gross._sum.amount??0,returnedFen:refunds._sum.amount??0,excessFen:excess._sum.amount??0,
    partnerReceipts
   });
  };
  const scan=()=>db.serial(async(tx:any)=>ensureNextMonthlyRent(tx,await tx.order.findUniqueOrThrow({where:{id:order.id}}),new Date()));
  const rents=()=>db.bill.findMany({where:{...where,type:'SUBSCRIPTION',status:{not:'VOID'}},orderBy:{sequence:'asc'}});
  const fresh=async(at:number)=>{
   clock.setTime(at);
   const expiresAt=new Date(at+370*day);
   await db.customerSession.updateMany({where:{customerId:customer.id},data:{expiresAt}});
   await db.adminSession.updateMany({where:{adminId:{in:[h.maker.id,h.reviewer.id,h.finance.id]}},data:{expiresAt}});
   await db.eSignAccount.update({where:{customerId:customer.id},data:{certValidUntil:expiresAt}});
   const task=await db.electronicSigningTask.findFirstOrThrow({where:{...where,kind:'SUBSCRIPTION'}});
   await db.ownerESignAccount.updateMany({where:{ownerId:{in:[task.ownerId,task.platformSubjectId]}},data:{certValidUntil:expiresAt}});
   await refreshProof(h,order.id,customer);
  };
  const closePeriod=async(periodId:string,usedKm:number)=>{
   const row=await db.usagePeriod.findUniqueOrThrow({where:{id:periodId}});
   assert.equal(row.status,'READY');
   const input=command(row.revision),url='/admin/usage-periods/'+row.id+'/settle';
   const settled=await h.post(url,input,h.finance);
   assert.deepEqual(await h.post(url,input,h.finance),settled);
   assert.equal(settled.usedKm,usedKm);
   if(usedKm===2010){
    assert.equal(settled.subscriptionMonth,1);assert.equal(settled.usedBeforeKm,20);
    assert.equal(settled.remainingMonthKm,0);assert.equal(settled.baseUsedKm,1980);
    assert.equal(settled.excessKm,30);assert.equal(settled.excessAmount,45000);
    const charges=await db.bill.findMany({where:{...where,type:'MILEAGE_EXCESS'}});
    assert.equal(charges.length,1);assert.equal(charges[0].amount,45000);
    assert.match(charges[0].description??'',/第1订阅月累计2030公里，本段新增超额30公里/);
    return;
   }
   assert.equal(settled.excessAmount,0);
   const expected=new Map([[20,[1,0,1980]],[1700,[1,20,280]],[250,[2,0,1750]],
    [310,[1,20,1670]],[1640,[2,0,360]],[300,[3,0,1700]]]);
   assert.deepEqual([settled.subscriptionMonth,settled.usedBeforeKm,settled.remainingMonthKm],expected.get(usedKm));
  };
  const first=await read(),segment='/segments/'+first.currentSegment.id;
  // The direct branch deliberately confirms twenty minutes after actual delivery.
  const elapsed=observe.directCheckout?20*60000:0;
  assert.equal(Date.now()-started,elapsed);
  assert.equal(first.monthlyPayment.prepaidRemainingMs,30*day-elapsed);
  assert.equal(first.monthlyUse.remainingMs,90*day-elapsed);
  await fresh(started+8*day);
  const requestedReturnDate=new Date(started+10*day).toISOString().slice(0,10);
  await h.post(path+segment+'/request-return',{...command(first.currentSegment.revision),requestedReturnDate,reason:'合成客户短暂停用'},customer);
  if(observe.directCheckout){
   const requested=await h.get('/customer/luxury/maincar-orders/'+order.id,customer);
   assert.equal(requested.phase,'ACTIVE');
   assert.match(requested.label,/暂停待审核/);
   assert.equal(requested.usage.requestedReturnDate,requestedReturnDate);
   assert.match(requested.next,/继续计时/);
  }
  await h.post(admin+segment+'/approve-pause',command((await read()).currentSegment.revision));
  await inspect('PAUSE_APPROVED');
  await fresh(started+10*day);
  assert.equal((await read()).monthlyUse.usedMs,10*day,'收车前继续计时');
  await handover(h,order.id,customer,'RETURN',521);
  const paused=await read();
  assert.equal(paused.monthlyUse.status,'PAUSED');
  assert.equal(paused.monthlyPayment.prepaidRemainingMs,20*day);
  assert.equal(paused.monthlyUse.remainingMs,80*day);
  if(observe.directCheckout){
   const forms=await h.get('/admin/luxury/subscriptions/'+order.id+'/confirmation-forms',h.reviewer);
   const rows=forms.forms.find((f:any)=>f.type==='SEGMENT').rows;
   const value=(key:string)=>rows.find((r:any)=>r.key===key).value;
   assert.match(value('balance'),/剩余时长：80天/);
   assert.match(value('balance'),/已付未用：20天/);
   assert.match(value('calendar'),/暂停申请.*平台同意.*实际收车.*暂停生效/);
   assert.doesNotMatch(value('calendar'),/恢复实际交付/);
  }
  assert.equal(paused.depositAvailableAmount,deposit);
  assert.equal(paused.monthlyPayment.nextDueAt,null);
  assert.equal((await current()).currentAssignmentId,null);
  const initialMeter=await db.usagePeriod.findFirstOrThrow({where:{...where,status:{not:'CANCELLED'}}});
  await closePeriod(initialMeter.id,20);
  await inspect('PAUSED');
  await fresh(started+18*day);
  assert.equal(await scan(),false);
  assert.equal((await read()).monthlyPayment.prepaidRemainingMs,20*day);
  const soon=new Date(Date.now()+day).toISOString().slice(0,10);
  await h.reject(path+'/segments',{...command(paused.revision),requestedStartDate:soon},customer,'SEGMENT_NOTICE');
  const requestedStartDate=earliestSegmentDay(new Date(),true);
  if(customerOnly&&observe.directCheckout){
   // An approved cancellation releases only the unused resumption, not the
   // completed initial receipt. The subsequent reservation gets its own task.
   const reserved=await h.post(path+'/segments',{...command(paused.revision),requestedStartDate},customer);
   const firstTry=reserved.segments.find((s:any)=>s.status==='REQUESTED');
   const readyCar=await db.vehicle.update({where:{id:main.id},data:{status:'PUBLISHED',catalogPublished:true}});
   const reservedPath='/segments/'+firstTry.id;
   const booked=await h.post(admin+reservedPath+'/confirm',{...command(firstTry.revision),vehicleId:main.id,vehicleRevision:readyCar.revision});
   const task=await db.fieldHandoverTask.findFirstOrThrow({where:{orderId:order.id,luxurySegmentId:firstTry.id,type:'DELIVERY'}});
   const taskState=async()=>(await db.fieldHandoverTask.findUniqueOrThrow({where:{id:task.id}})).status;
   const reason='合成测试，调整恢复预约';
   const cancelling=await h.post(path+reservedPath+'/cancel',{...command(booked.currentSegment.revision),reason},customer);
   assert.equal(await taskState(),'AWAITING_ASSIGNMENT');
   const hidden=await h.get('/admin/luxury/maincar-orders/'+order.id);
   assert.match(hidden.label,/取消待核对/);
   assert.ok(!hidden.delivery?.taskId&&!hidden.delivery?.canStart);
   const target=cancelling.segments.find((s:any)=>s.id===firstTry.id);
   const cancel={...command(target.revision),reason};
   const cancelled=await h.post(admin+reservedPath+'/cancel',cancel);
   await h.post(admin+reservedPath+'/cancel',cancel);
   assert.equal(await taskState(),'CANCELLED','已取消的预约不应留下待指派的恢复任务');
   assert.equal(cancelled.monthlyUse.remainingMs,80*day);
   assert.equal(cancelled.monthlyPayment.prepaidRemainingMs,20*day);
   assert.equal(cancelled.depositAvailableAmount,deposit);
  }
  const next=await h.post(path+'/segments',{...command((await read()).revision),requestedStartDate},customer);
  const pending=next.segments.find((s:any)=>s.status==='REQUESTED');
  if(observe.directCheckout){
   const queued=await h.get('/customer/luxury/maincar-orders/'+order.id,customer);
   assert.equal(queued.phase,'PAUSED');
   assert.match(queued.label,/恢复预约待确认/);
   assert.equal(queued.usage.requestedStartDate,requestedStartDate);
   assert.ok(!queued.usage.nextDueAt&&!queued.bills);
  }
  const available=await db.vehicle.update({where:{id:main.id},data:{status:'PUBLISHED',catalogPublished:true}});
  if(observe.directCheckout&&customerOnly)await db.eSignAccount.update({where:{customerId:customer.id},data:{checkedAt:new Date(Date.now()-day)}});
  const plan=await h.post(admin+'/segments/'+pending.id+'/confirm',{...command(pending.revision),vehicleId:main.id,vehicleRevision:available.revision});
  assert.deepEqual(plan.currentSegment.bills,[]);
  assert.equal(plan.currentSegment.fundingReady,true);
  if(observe.directCheckout&&customerOnly){
   const {retryAssignments}=await import('../src/maincar-orders/delivery');
   const tasks=()=>db.fieldHandoverTask.count({where:{orderId:order.id,type:'DELIVERY',luxurySegmentId:pending.id}});
   assert.equal(await tasks(),0,'实名凭据过期不可贸然派车');
   const verify=async(id:string,only?:boolean)=>{
    assert.equal(id,customer.id);assert.equal(only,true);
    await db.eSignAccount.update({where:{customerId:customer.id},data:{checkedAt:new Date()}});
   };
   const accounts={refresh:verify} as any;
   clock.setTime(Date.now()+16000);
   await retryAssignments(db,order.id,accounts);
   assert.equal(await tasks(),1,'恢复用车须复核过期实名后自动重试交接任务');
   await retryAssignments(db,order.id,accounts);
   assert.equal(await tasks(),1);
  }
  await inspect('RESERVED');
  const resumedAt=Date.parse(requestedStartDate+'T10:00:00+08:00');
  await fresh(resumedAt);
  if(observe.directCheckout)await receiveResumedCar(h,order.id,customer,pending.id,521);
  else await handover(h,order.id,customer,'DELIVERY',521);
  const resumed=await read();
  assert.equal(resumed.monthlyPayment.prepaidRemainingMs,20*day);
  assert.equal(resumed.monthlyPayment.nextDueAt,new Date(resumedAt+20*day).toISOString());
  assert.equal(resumed.validUntil,first.validUntil);
  assert.equal((await rents()).length,1);
  assert.equal(await db.bill.count({where:{...where,type:'DEPOSIT'}}),1);
  await inspect('RESUMED');

  const cross=!!observe.crossRenewal;
  if(cross)assert.ok(observe.directCheckout&&customerOnly&&!overLimit);
  const payer=await db.customer.findUniqueOrThrow({where:{id:customer.id}});
  const billing=new BillingService(db,h.payment);
  const months=await db.usagePeriod.findMany({where:{...where,luxurySegmentId:pending.id},orderBy:{segmentSequence:'asc'}});
  assert.equal(months.length,3);
  async function renew(sequence:2|3,sceneMonth=false){
   const issuedAt=resumedAt+(17+(sequence-2)*30)*day;
   if(sceneMonth){
    // The first scan is late. The service clock must not rewind during a vehicle exchange.
    assert.equal(Date.now(),resumedAt+18*day+60000);
   }else{
    await fresh(issuedAt-1);
    assert.equal(await scan(),false);
    await fresh(issuedAt);
   }
   assert.equal(await scan(),true);
   assert.equal(await scan(),false);
   const list=await rents();
   assert.equal(list.length,sequence);
   const bill=list[sequence-1];
   assert.equal(bill.amount,fee);
   assert.equal(bill.luxurySegmentId,pending.id);
   await inspect(sequence===2?'DUE_2':'DUE_3');
   const payment=h.payment.identityForApp?await h.post('/customer/bills/'+bill.id+'/pay',{idempotencyKey:randomUUID()},customer):await billing.pay(payer,bill.id,randomUUID());
   h.payment.capture(payment.paymentId);
   const receipt={...await h.payment.query(payment.paymentId),succeededAt:new Date().toISOString()};
   await billing.settle(payment.paymentId,receipt);
   await billing.settle(payment.paymentId,receipt);
   const paid=await read();
   assert.equal(paid.paidMonths,sequence);
   assert.equal(paid.monthlyPayment.prepaidRemainingMs,issuedAt+33*day-Date.now());
   await fresh(issuedAt+3*day);
   const month=months[sequence-2];
   assert.equal(Date.parse(month.pricingSnapshot.monthlySlice.endsAt),Date.now());
   const tail=await db.usageSegment.findFirstOrThrow({where:{periodId:month.id,status:'OPEN'}});
   const photo=await h.proof(customer,'mileage',true);
   const reading=await h.post('/customer/usage-segments/'+tail.id+'/readings',{
    readingKm:sceneMonth?8210:overLimit?2185:sequence===2?1875:2125,recordedAt:new Date().toISOString(),fileIds:[photo.id],idempotencyKey:randomUUID()
   },customer);
   await h.post('/admin/mileages/'+reading.id+'/review',{decision:'APPROVED',boundaryConfirmed:true,note:'合成月界按实车核验仪表'});
   // The first 10 days used only 20 km. Both parts share one 2000 km month.
   await closePeriod(month.id,cross?(sequence===2?310:1640):overLimit?2010:sequence===2?1700:250);
   await inspect(sequence===2?'MONTH_2':'MONTH_3');
  }
  // The fixture reserves the scene vehicle ten days in advance for three days.
  // Resuming with twenty paid days left puts the month boundary inside this trip.
  if(cross)await fresh(resumedAt+8*day);
  await runScenarioJourney(t,'RESTORE_MAINCAR',undefined,'CUSTOMER_SCENE',false,3,true,false,{
   dailyRent:true,signedScene:true,activeOrder:{h,customer,main,order:await current(),sceneMonthlyFeeAmount:4099900,onDelivery:async()=>{
    await inspect('SCENE_OUT');
    if(cross)await renew(2,true);
   }}
  });
  const assignments=await db.vehicleAssignment.findMany({where});
  const scene=assignments.find((a:any)=>a.vehicleId!==main.id);
  assert.ok(scene);
  assert.equal((await db.vehicle.findUniqueOrThrow({where:{id:scene.vehicleId}})).model,'Urus');
  assert.equal(assignments.filter((a:any)=>a.vehicleId===main.id).length,3);
  assert.equal(assignments.find((a:any)=>a.status==='ACTIVE').vehicleId,main.id);
  const binding=await db.partnerAgreementVehicle.findUniqueOrThrow({where:{vehicleId:scene.vehicleId}});
  const ref=new URLSearchParams({agreementVersionId:binding.agreementVersionId,vehicleId:scene.vehicleId,assignmentId:scene.id});
  // Customer closure must be independently testable before partner statements ship.
  const sceneBills=await db.bill.findMany({where:{...where,type:'LUXURY_SCENE',status:{not:'VOID'}},include:{scenarioQuote:true}});
  assert.equal(sceneBills.length,1);
  const [charge]=sceneBills,terms=charge.scenarioQuote?.snapshot as any;
  assert.equal(terms?.orderId,order.id);
  assert.equal(terms?.targetVehicleId,scene.vehicleId);
  assert.equal(terms?.price?.dailyUpgradeFen,80003);
  assert.equal(terms.price.upgradeFen,240009);
  assert.equal(terms.price.serviceFeeFen,80000);
  assert.equal(charge.amount,320009);
  assert.equal(charge.status,'PAID');
  const checkSceneStatement=async()=>{
   const report=await h.get('/admin/partners/'+binding.ownerId+'/scene-rent?'+ref);
   assert.equal(report.orderId,order.id);
   assert.equal(report.result.state,'READY');
   const [line]=report.result.lines;
   assert.equal(line.dailyUpgradeFen,80003);
   assert.equal(line.chargedDays,3);
   assert.equal(line.basisFen,240009);
   assert.equal(line.serviceFen,80000);
   assert.equal(line.partnerFen,182407);
   assert.equal(line.platformFen,57602);
   assert.equal((await db.bill.findUniqueOrThrow({where:{id:line.billId}})).amount,320009);
   assert.equal(line.billId,charge.id);
   return line;
  };
  const line=customerOnly?undefined:await checkSceneStatement();
  assert.equal((await read()).monthlyPayment.nextDueAt,cross?new Date(resumedAt+50*day).toISOString():resumed.monthlyPayment.nextDueAt);
  await inspect('SCENE_BACK');

  if(!cross)await renew(2);
  if(overLimit)return;
  await renew(3);
  await fresh(resumedAt+80*day);
  assert.equal(await scan(),false);
  await handover(h,order.id,customer,'RETURN',2425,'NORMAL_SEGMENT_END');
  const exhausted=await read();
  assert.equal(exhausted.monthlyUse.usedMs,90*day);
  assert.equal(exhausted.monthlyUse.remainingMs,0);
  assert.equal(exhausted.monthlyPayment.prepaidRemainingMs,0);
  assert.equal(exhausted.canRequestSegment,false);
  assert.deepEqual((await rents()).map((r:any)=>[r.amount,r.status]),Array(3).fill([fee,'PAID']));
  await closePeriod(months[2].id,300);
  // The pause cuts the first paid month into two metering slices.
  const periods=await db.usagePeriod.findMany({where:{...where,status:{not:'CANCELLED'}},orderBy:{sequence:'asc'}});
  assert.deepEqual(periods.map((p:any)=>p.usedKm),cross?[20,310,1640,300]:[20,1700,250,300]);
  assert.equal(await db.bill.count({where:{...where,type:'MILEAGE_EXCESS'}}),0);
  await inspect('RETURNED');
  const maturity=()=>h.post(admin+'/settlement-preview',{kind:'MATURITY'},h.finance);
  const expires=Date.parse(first.validUntil);
  await fresh(expires-1);
  assert.ok((await maturity()).blockers.includes('SUBSCRIPTION_NOT_EXPIRED'));
  await fresh(expires);
  const preview=await maturity();
  assert.deepEqual(preview.blockers,[]);
  assert.equal(preview.amounts.minimumShortfallAmount,0);
  assert.equal(preview.amounts.existingDebtAmount,0);
  assert.equal(preview.amounts.refundAmount,deposit);
  await inspect('MATURITY');
  const input={...command(preview.revision),sourceHash:preview.sourceHash,kind:'MATURITY'};
  await h.reject(admin+'/settlements',input,h.maker,'FORBIDDEN');
  const proposed=await h.post(admin+'/settlements',input,h.finance);
  const route='/settlements/'+proposed.id;
  const reviewed=await h.post(admin+route+'/review',command(proposed.revision),h.reviewer);
  if(observe.directCheckout)await (await import('./direct-refund-cases')).checkSettlementStep(h,customer,order.id,'CUSTOMER');
  const accepted=await h.post(path+route+'/confirm',{...command(reviewed.revision),sourceHash:reviewed.sourceHash},customer);
  if(observe.directCheckout)await (await import('./direct-refund-cases')).checkSettlementStep(h,customer,order.id,'PLATFORM');
  const execute={...command(accepted.revision),sourceHash:accepted.sourceHash};
  const done=await h.post(admin+route+'/execute',execute,h.finance);
  assert.equal(done.status,'EXECUTED');
  assert.deepEqual(await h.post(admin+route+'/execute',execute,h.finance),done);
  const refunds=await db.refundObligation.findMany({where:{...where,sourceKind:'SUBSCRIPTION_DEPOSIT'}});
  assert.equal(refunds.length,1);
  const [refund]=refunds;
  assert.equal(refund.amount,deposit);
  assert.equal((await current()).status,'SETTLING');
  await inspect('REFUND_READY');
  const verifyRefund=async(paid:boolean,closed=false)=>{
   if(!observe.directCheckout)return;
   const {checkRefundProgress}=await import('./direct-refund-cases');
   await checkRefundProgress(h,customer,order.id,'MATURITY',paid?'REFUNDED':'PENDING',0,0,deposit,paid?deposit:0,0,closed);
  };
  await verifyRefund(false);
  const form={paymentId:refund.paymentId,obligationId:refund.id,amount:refund.amount,reason:'主驾到期退还保证金',idempotencyKey:randomUUID()};
  const request=await h.post('/admin/refunds',form,h.finance);
  assert.equal((await h.post('/admin/refunds',form,h.finance)).id,request.id);
  await verifyRefund(false);
  await h.post('/admin/refunds/'+request.id+'/approve',{},h.reviewer);
  await verifyRefund(true);
  assert.equal((await db.refund.findUniqueOrThrow({where:{id:request.id}})).status,'SUCCEEDED');
  const finance=await h.get(admin+'/finance',h.finance);
  const closed=await h.post(admin+'/finance/recheck',command(finance.revision),h.finance);
  assert.deepEqual(closed.closure.blockers,[]);
  assert.equal((await current()).status,'COMPLETED');
  assert.equal((await h.get(path+'/finance',customer)).financials.depositAvailableAmount,0);
  assert.equal(await db.auditLog.count({where:{resourceId:order.id,action:'SUBSCRIPTION_ORDER_COMPLETED'}}),1);
  const payments=await db.payment.findMany({where:{bill:where,status:'SUCCEEDED'}});
  assert.equal(payments.length,5);
  assert.equal(payments.reduce((total:number,row:any)=>total+row.amount,0)-refund.amount,12019709);
  assert.equal(await db.depositApplication.count({where}),0);


  // A completed refund under the terminal statement is not a new debt.
  const depositBill=await db.bill.findFirstOrThrow({where:{...where,type:'DEPOSIT'}});
  const returned=await h.get('/customer/records/bills/'+depositBill.id,customer);
  const list=await h.get('/customer/records/bills',customer);
  const dashboard=await h.get('/customer/dashboard',customer);
  const history=await h.get('/customer/records/orders/'+order.id,customer);
  const orderDeposit=history.orderDetail.bills.find((b:any)=>b.id===depositBill.id);
  for(const b of [returned,list.items.find((x:any)=>x.id===depositBill.id),orderDeposit]){
   assert.equal(b.status,'PAID');
   assert.match(b.statusText,/已退/);
   assert.ok(!b.actions?.some((item:any)=>item.id==='pay'));
  }
  assert.equal(dashboard.todos.some((item:any)=>item.url.includes(depositBill.id)),false);
  assert.equal(depositBill.paidAmount,0);
  assert.equal(depositBill.status,'PAID');
  if(!observe.directCheckout)await db.wechatIdentity.create({data:{customerId:customer.id,appId,openId:'qa-'+randomUUID()}});
  const calls=h.payment.providerCalls;
  await h.reject('/customer/bills/'+depositBill.id+'/pay',{idempotencyKey:randomUUID()},customer,observe.directCheckout?'MAINCAR_INITIAL_PAYMENT_REQUIRED':'BILL_NOT_PAYABLE');
  await verifyRefund(true,true);
  await inspect('CLOSED');
  assert.equal(h.payment.providerCalls,calls);
  assert.equal(await db.payment.count({where:{billId:depositBill.id}}),1);

  if(customerOnly)return;
  assert.ok(line);
  const {team,payBaseMonths,exerciseSceneStatement}=await import('./partner-base-statement-fixture');
  const loadScene=()=>h.get('/admin/partners/'+binding.ownerId+'/scene-rent?'+ref);
  const last=assignments.find((a:any)=>a.status==='ACTIVE');
  const baseReport=async(a:any)=>{
   const terms=await db.partnerAgreementVehicle.findUniqueOrThrow({where:{vehicleId:a.vehicleId}});
   const q=new URLSearchParams({vehicleId:a.vehicleId,agreementVersionId:terms.agreementVersionId,assignmentId:a.id});
   return h.get('/admin/partners/'+terms.ownerId+'/service-rent?'+q);
  };
  const primary=await baseReport(last),alternate=await baseReport(scene);
  assert.equal(primary.orderId,order.id);
  assert.equal(alternate.orderId,order.id);
  assert.deepEqual(primary.months.map((m:any)=>m.vehicleMs),[27*day,30*day,30*day]);
  assert.deepEqual(alternate.months.map((m:any)=>m.vehicleMs),[3*day]);
  assert.deepEqual(primary.months.map((m:any)=>m.basisFen),[3509910,fee,fee]);
  assert.equal(alternate.months[0].basisFen,389990);
  assert.equal(alternate.months[0].billId,primary.months[0].billId);
  const mainTeam=await team(db,primary.ownerId);
  const extraTeam=primary.ownerId===alternate.ownerId?mainTeam:await team(db,alternate.ownerId);
  const paid=[...await payBaseMonths(mainTeam,primary),...await payBaseMonths(extraTeam,alternate)];
  const rent=await rents();
  assert.equal(new Set(paid.map(p=>p.id)).size,4);
  for(const b of rent){
   const fromBill=paid.filter(row=>row.billId===b.id);
   assert.equal(fromBill.reduce((n,row)=>n+row.basisFen,0),b.amount);
   assert.equal(fromBill.reduce((n,row)=>n+row.vehicleMs,0),30*day);
  }
  await exerciseSceneStatement(db,loadScene);
  assert.equal((await loadScene()).result.lines[0].posting.state,'CLAIMED');
  assert.ok((await baseReport(last)).months.every((m:any)=>m.posting.state==='CLAIMED'));
  assert.ok((await baseReport(scene)).months.every((m:any)=>m.posting.state==='CLAIMED'));
  const posted=await db.partnerSettlementLine.findMany({where:{...where,rentClaimKey:{not:null}}});
  assert.equal(posted.length,5);
  assert.equal(posted.reduce((n:number,row:any)=>n+row.sourceShareAmount,0),3*fee+line.basisFen);
  assert.equal(posted.reduce((n:number,row:any)=>n+row.payableAmount,0),paid.reduce((n,row)=>n+row.partnerFen,0)+line.partnerFen);
  await inspect('RECONCILED');
  assert.equal(h.externalCalls+h.realSmsSends,0);
 },undefined,{...firstMainCar,example,directCheckout:observe.directCheckout});
}
