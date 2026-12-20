import type {TestContext} from 'node:test';
import assert from 'node:assert/strict';
import {segmentedJourney} from './segmented-lifecycle-journey';
import {firstMainCar,handover,refreshProof} from './maincar-monthly-fixture';
import {command} from './seven-module-journey-fixtures';
import {signAnnualTermination} from './subscription-termination-fixture';

const day=86400000;
const fee=3899900,deposit=7799800;

type ExitCause='PERSONAL'|'STATUTORY'|'EXPIRED';
export async function exerciseCustomerExit(t:TestContext,cause:ExitCause,km:number,scope:'CUSTOMER'|'WITH_PARTNER',directCheckout=false){
 const clock=t.mock.timers;
 clock.enable({apis:['Date'],now:new Date('2026-12-17T10:00:00+08:00')});
 await segmentedJourney(clock,async(h,order,customer,main)=>{
  const db=h.db,where={orderId:order.id},started=directCheckout?+(await db.luxuryServiceSegment.findFirstOrThrow({where})).actualDeliveryAt:Date.now();
  const path='/customer/luxury/subscriptions/'+order.id,admin='/admin/luxury/subscriptions/'+order.id;
  const read=()=>h.get(path,customer);
  const current=()=>db.order.findUniqueOrThrow({where:{id:order.id}});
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
  const first=await read(),segment='/segments/'+first.currentSegment.id;
  // The direct branch deliberately confirms twenty minutes after actual delivery.
  const elapsed=directCheckout?20*60000:0;
  assert.equal(Date.now()-started,elapsed);
  assert.equal(first.monthlyPayment.prepaidRemainingMs,30*day-elapsed);
  assert.equal(first.monthlyUse.remainingMs,90*day-elapsed);
  await fresh(started+8*day);
  const requestedReturnDate=new Date(started+10*day).toISOString().slice(0,10);
  await h.post(path+segment+'/request-return',{...command(first.currentSegment.revision),requestedReturnDate,reason:'合成客户短暂停用'},customer);
  await h.post(admin+segment+'/approve-pause',command((await read()).currentSegment.revision));
  await fresh(started+10*day);
  assert.equal((await read()).monthlyUse.usedMs,10*day,'收车前继续计时');
  await handover(h,order.id,customer,'RETURN',501+km);
  const paused=await read();
  assert.equal(paused.monthlyUse.status,'PAUSED');
  assert.equal(paused.monthlyPayment.prepaidRemainingMs,20*day);
  assert.equal(paused.monthlyUse.remainingMs,80*day);
  assert.equal(paused.depositAvailableAmount,deposit);
  assert.equal(paused.monthlyPayment.nextDueAt,null);
  assert.equal((await current()).currentAssignmentId,null);
  const initialMeter=await db.usagePeriod.findFirstOrThrow({where:{...where,status:{not:'CANCELLED'}}});
  const settleURL='/admin/usage-periods/'+initialMeter.id+'/settle';
  const settled=await h.post(settleURL,command(initialMeter.revision),h.finance);
  assert.equal(settled.excessAmount,0);
  const periodWhere={where:{id:initialMeter.id}};
  const frozenMeter=await db.usagePeriod.findUniqueOrThrow(periodWhere);
  assert.equal(frozenMeter.usedKm,km);
  assert.equal(frozenMeter.baseUsedKm,km);
  const a=await db.vehicleAssignment.findFirstOrThrow({where:{...where,status:'CLOSED'}});
  const binding=await db.partnerAgreementVehicle.findUniqueOrThrow({where:{vehicleId:a.vehicleId}});
  const query=new URLSearchParams({vehicleId:a.vehicleId,agreementVersionId:binding.agreementVersionId,assignmentId:a.id});
  const report=()=>h.get('/admin/partners/'+binding.ownerId+'/service-rent?'+query);
  const shortMonth=async()=>{
   assert.equal((await current()).status,'COMPLETED');
   assert.equal(h.externalCalls+h.esignCalls+h.realSmsSends,0);
   const refunds=await db.refund.aggregate({where:{obligation:where,status:'SUCCEEDED'},_sum:{amount:true}});
   const expected=cause==='EXPIRED'?0:2599933+deposit-(cause==='PERSONAL'?fee+Math.max(0,km-667)*1500:0);
   assert.equal(refunds._sum.amount??0,expected);
   const visible=await h.get('/customer/records/orders/'+order.id,customer);
   assert.equal(visible.status,'COMPLETED');
   if(scope==='CUSTOMER')return;
   const result=await report();
   assert.equal(result.orderId,order.id);
   assert.equal(result.months.length,1);
   const [m]=result.months;
   assert.equal(m.state,'READY');
   assert.equal(m.posting.state,'ELIGIBLE');
   assert.equal(m.terminal.kind,cause==='EXPIRED'?'EXPIRED':'EXIT');
   assert.equal(m.usedMs,10*day);
   assert.equal(m.vehicleMs,10*day);
   assert.equal(m.grossFen,fee);
   assert.equal(m.cashFen,fee);
   assert.equal(m.terminal.returnedFen,cause==='EXPIRED'?0:2599933);
   assert.equal(m.terminal.excludedFen,cause==='EXPIRED'?2599933:0);
   assert.equal(m.basisFen,1299967);
   assert.equal(m.partnerFen,987975);
   assert.equal(m.terminal.eligibleFen,m.basisFen);
   assert.equal(m.lines.length,1);
   assert.equal(m.lines[0].source,'MAIN');
   assert.equal(m.lines[0].assignmentId,a.id);
   const {mainTerminalRent}=await import('../src/partners/rent-main-terminal');
   const {billBalanceInclude}=await import('../src/billing/bill-balance');
   const real=await current(),s=await db.luxurySubscription.findUniqueOrThrow({where});
   const bill=await db.bill.findUniqueOrThrow({where:{id:m.billId},include:billBalanceInclude});
   const old={...real,finalPlanSnapshot:{mainCarSnapshot:{}}};
   assert.equal(await mainTerminalRent(db,old,s,bill,1,10*day,new Date()),undefined);
   assert.equal(await mainTerminalRent(db,{...real,status:'SETTLING'},s,bill,1,10*day,new Date()),undefined);
   const invalid=(e:any)=>e?.getResponse?.().error?.code==='C03_MONTH_SOURCE';
   await assert.rejects(mainTerminalRent(db,real,s,bill,1,10*day-1,new Date()),invalid);
   if(cause==='PERSONAL'){
    const changedPayment={...bill,payments:bill.payments.map((p:any)=>({...p,providerTransactionId:'changed-'+p.id}))};
    await assert.rejects(mainTerminalRent(db,real,s,changedPayment,1,10*day,new Date()),invalid);
    await assert.rejects(mainTerminalRent(db,real,s,{...bill,segmentReductions:[]},1,10*day,new Date()),invalid);
    const missing={...bill,payments:bill.payments.map((p:any)=>({...p,refunds:[]}))};
    await assert.rejects(mainTerminalRent(db,real,s,missing,1,10*day,new Date()),invalid);
   }
   const {team,payBaseMonths}=await import('./partner-base-statement-fixture');
   const staff=await team(db,binding.ownerId);
   const rows=await payBaseMonths(staff,result);
   assert.equal(rows.length,1);
   assert.equal(rows[0].partnerFen,987975);
   const replay=(await report()).months[0];
   assert.equal(replay.posting.state,'CLAIMED');
   assert.equal(replay.sourceHash,m.sourceHash);
   assert.equal(h.externalCalls+h.esignCalls+h.realSmsSends,0);
  };
  if(scope==='WITH_PARTNER'&&km===697)assert.equal((await report()).months[0].state,'INCOMPLETE','暂停不得提前确认未用月费');
  if(cause==='EXPIRED'){
   const expiry=Date.parse(first.validUntil);
   await fresh(expiry);
   const kind='MATURITY';
   const p=await h.post(admin+'/settlement-preview',{kind},h.finance);
   assert.deepEqual(p.blockers,[]);
   assert.equal(p.amounts.minimumShortfallAmount,deposit);
   assert.equal(p.amounts.refundAmount,0);
   assert.equal(p.amounts.exitMileageAmount,undefined);
   const proposed=await h.post(admin+'/settlements',{...command(p.revision),kind,sourceHash:p.sourceHash},h.finance);
   const route=admin+'/settlements/'+proposed.id;
   const reviewed=await h.post(route+'/review',command(proposed.revision),h.reviewer);
   assert.equal(reviewed.automaticMaturity,true);
   if(directCheckout)await (await import('./direct-refund-cases')).checkSettlementStep(h,customer,order.id,'AUTO');
   await h.post(route+'/execute',{...command(reviewed.revision),sourceHash:reviewed.sourceHash},h.finance);
   if((await current()).status!=='COMPLETED'){
    const finance=await h.get(admin+'/finance',h.finance);
    await h.post(admin+'/finance/recheck',command(finance.revision),h.finance);
   }
   assert.equal(await db.refundObligation.count({where}),0);
   if(directCheckout)await (await import('./direct-refund-cases')).checkRefundProgress(
    h,customer,order.id,'MATURITY','NO_REFUND',0,0,0,0,deposit,true);
   return shortMonth();
  }
  const personal=cause==='PERSONAL',mileage=personal?Math.max(0,km-667)*1500:0;
  const charge=personal?fee+mileage:0;
  const kind=personal?'VOLUNTARY_TERMINATION':'PROVIDER_TERMINATION';
  const preview=()=>h.post(admin+'/settlement-preview',{kind},h.finance);
  assert.ok((await preview()).blockers.includes('TERMINATION_EFFECT_REQUIRED'));
  assert.equal(await db.refundObligation.count({where}),0);
  await signAnnualTermination(h,await current(),customer,true,cause);
  const wrong=await h.post(admin+'/settlement-preview',{kind:personal?'PROVIDER_TERMINATION':'VOLUNTARY_TERMINATION'},h.finance);
  assert.ok(wrong.blockers.includes('TERMINATION_REASON_MISMATCH'));
  const p=await preview();
  assert.deepEqual(p.blockers,[]);
  const unused=2599933,earned=fee-unused;
  if(personal){
   assert.equal(p.amounts.exitMileageAmount,mileage);
   assert.equal(p.amounts.exitMileageAllowanceKm,667);
   assert.equal(p.amounts.exitMileageUsedKm,km);
   assert.equal(p.amounts.exitMileageAddedKm,Math.max(0,km-667));
   assert.equal(p.amounts.exitMileagePriceAmount,1500);
  }else assert.equal(p.amounts.exitMileageAmount,undefined);
  assert.equal(p.amounts.compensationAmount,personal?fee:0);
  assert.equal(p.amounts.chargeAmount,charge);
  assert.equal(p.amounts.rentRefundAmount,unused);
  assert.equal(p.amounts.performedRentAmount,earned);
  assert.equal(p.amounts.depositAppliedAmount,charge);
  assert.equal(p.amounts.refundAmount,deposit-charge);
  const request={...command(p.revision),sourceHash:p.sourceHash,kind};
  const candidate=await h.post(admin+'/settlements',request,h.finance);
  assert.equal((await h.post(admin+'/settlements',request,h.finance)).id,candidate.id);
  const endpoint=admin+'/settlements/'+candidate.id;
  const reviewed=await h.post(endpoint+'/review',command(candidate.revision),h.reviewer);
  assert.equal(reviewed.lineItems.find((i:any)=>i.kind==='RENT_REFUND')?.amount,-unused);
  const item=(name:string)=>reviewed.lineItems.filter((i:any)=>i.kind===name).map((i:any)=>i.amount);
  assert.deepEqual(item('TERMINATION_COMPENSATION'),personal?[fee]:[]);
  assert.deepEqual(item('EXIT_MILEAGE'),mileage?[mileage]:[]);
  if(directCheckout)await (await import('./direct-refund-cases')).checkSettlementStep(h,customer,order.id,'CUSTOMER');
  const accepted=await h.post(path+'/settlements/'+candidate.id+'/confirm',{...command(reviewed.revision),sourceHash:p.sourceHash},customer);
  if(directCheckout)await (await import('./direct-refund-cases')).checkSettlementStep(h,customer,order.id,'PLATFORM');
  const run={...command(accepted.revision),sourceHash:p.sourceHash};
  const executed=await h.post(endpoint+'/execute',run,h.finance);
  assert.equal(executed.status,'EXECUTED');
  assert.equal((await h.post(endpoint+'/execute',run,h.finance)).id,executed.id);
  const obligations:import('@prisma/client').RefundObligation[]=await db.refundObligation.findMany({where,orderBy:{amount:'asc'}});
  assert.deepEqual(obligations.map(o=>[o.sourceKind,o.amount,o.workingDays]),[
   ['SEGMENT_REDUCTION',unused,7],['SUBSCRIPTION_DEPOSIT',deposit-charge,7]]);
  const verifyRefund=async(state:'PENDING'|'PARTIAL'|'REFUNDED',closed=false)=>{
   if(!directCheckout)return;
   const {checkRefundProgress}=await import('./direct-refund-cases');
   await checkRefundProgress(h,customer,order.id,kind,state,unused,state==='PENDING'?0:unused,
    deposit-charge,state==='REFUNDED'?deposit-charge:0,charge,closed);
  };
  await verifyRefund('PENDING');
  for(const o of obligations){
   assert.notEqual((await current()).status,'COMPLETED');
   const payment=await db.payment.findUniqueOrThrow({where:{id:o.paymentId}});
   const original=await db.bill.findUniqueOrThrow({where:{id:payment.billId}});
   assert.equal(original.orderId,order.id);
   assert.equal(original.type,o.sourceKind==='SUBSCRIPTION_DEPOSIT'?'DEPOSIT':'SUBSCRIPTION');
   const refund=await h.post('/admin/refunds',{paymentId:o.paymentId,obligationId:o.id,amount:o.amount,
    reason:'合成测试，按整单解除确认与逐笔原收款退回',idempotencyKey:command().idempotencyKey},h.finance);
   await h.post('/admin/refunds/'+refund.id+'/approve',{},h.reviewer);
   const after=await db.bill.findUniqueOrThrow({where:{id:original.id}});
   assert.equal(after.status,'PAID');
   await verifyRefund(original.type==='SUBSCRIPTION'?'PARTIAL':'REFUNDED');
   if(original.type==='SUBSCRIPTION'){
    assert.equal(after.paidAmount,earned);
    const interim=await h.get(admin+'/finance',h.finance);
    assert.ok(interim.closure.blockers.some((b:any)=>(b.code||b)==='SUBSCRIPTION_REFUND_PENDING'));
    assert.equal(interim.financials.paidRentAmount,earned);
    if(scope==='WITH_PARTNER'&&km===697)assert.notEqual((await report()).months[0].state,'READY','仍有客户退补时不得出合作商月结');
   }
  }
  const finance=await h.get(admin+'/finance',h.finance);
  await h.post(admin+'/finance/recheck',command(finance.revision),h.finance);
  assert.equal((await current()).status,'COMPLETED');
  await verifyRefund('REFUNDED',true);
  assert.equal(await db.refundObligation.count({where}),2);
  assert.equal(await db.luxurySegmentBillReduction.count({where:{...where,reason:'MONTHLY_EXIT'}}),1);
  assert.equal(await db.bill.count({where:{...where,type:'LUXURY_SUBSCRIPTION_SETTLEMENT'}}),personal?1:0);
  assert.equal(await db.luxurySubscriptionSettlement.count({where:{...where,status:'EXECUTED'}}),1);
  assert.deepEqual(await db.usagePeriod.findUniqueOrThrow(periodWhere),frozenMeter);
  assert.equal(await db.bill.count({where:{...where,type:'MILEAGE_EXCESS'}}),0);
  if(mileage){
   const bill=await db.bill.findFirstOrThrow({where:{...where,type:'LUXURY_SUBSCRIPTION_SETTLEMENT'}});
   assert.equal(bill.amount,3944900);
   assert.match(bill.description!,/30 公里/);
  }
  if(km===697){
   await fresh(started+65*day);
   await shortMonth();
  }
  assert.equal(h.externalCalls+h.esignCalls+h.realSmsSends,0);
 },undefined,{...firstMainCar,directCheckout});
}
