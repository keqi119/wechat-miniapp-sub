import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import type {JourneyHarness} from './seven-module-journey-fixtures';
import {readBillBalance} from '../src/billing/bill-balance';
import {refundObligationGuard} from '../src/billing/refund-execution';
import {refundObligationPerformance} from '../src/billing/refund-obligations';

export async function cancellationJourney(h:JourneyHarness,customer:any,other:any,path:string,paymentId:string,late:boolean){
 const list=path+'/settlements',mine=list+'/'+paymentId,staff=mine.replace('/customer/','/admin/');
 const read=async()=>(await h.get(list,customer)).items.find((x:any)=>x.paymentId===paymentId);
 const pay=await h.db.payment.findUniqueOrThrow({where:{id:paymentId},include:{bill:true}});
 const amount=pay.amount;
 await h.reject(list,undefined,other,'NOT_FOUND');
 const start=await read();
 assert.equal(start.amountFen,amount);assert.equal(start.unapplied,late);assert.equal(start.revision,0);
 assert.equal(start.canRequest,!late);
 assert.equal(JSON.stringify(start).includes(pay.providerTransactionId!),false);
 const cb=await h.proof(h.maker,'evidence',true),cost=await h.proof(h.maker);
 const request={revision:0,idempotencyKey:randomUUID(),note:'申请取消本次换车'};
 await h.reject(mine+'/request',request,other,'NOT_FOUND');
 if(late)await h.reject(mine+'/request',request,customer,'BLIND_BOX_CANCELLATION_STATE');
 else{
  const posted=await h.post(mine+'/request',request,customer);
  assert.deepEqual(await h.post(mine+'/request',request,customer),posted);
  await h.reject(mine+'/request',{...request,note:'改为暂停'},customer,'IDEMPOTENCY_MISMATCH');
  assert.equal((await read()).stage,'REQUESTED');
  assert.equal(await h.db.vehicleHold.count({where:{designationOfferId:start.offerId,status:'HELD'}}),2);
 }
 const submit={revision:late?0:1,idempotencyKey:randomUUID(),cause:late?'UNAPPLIED':'CUSTOMER',noDelivery:true,
  basisId:cb.id,reason:'核实未交付并提供已脱敏的费用证明',shareEvidence:true,
  costs:late?[]:[{kind:'PREPARATION',line:'service',incurredFen:5700,returnedFen:500,avoidedFen:200,disputedFen:1800,
   evidenceId:cost.id,detail:'清洁整备',unavoidable:true}]};
 await h.reject(staff+'/assessment',submit,h.finance,'FORBIDDEN');
 await h.reject(staff+'/assessment',{...submit,cause:late?'SUPPLIER':'UNAPPLIED'},h.maker,'BLIND_BOX_CANCELLATION_STATE');
 await h.reject(staff+'/assessment',{...submit,basisId:(await h.proof(h.reviewer)).id},h.maker,'BLIND_BOX_CANCELLATION_EVIDENCE');
 await h.reject(staff+'/assessment',{...submit,amount:1},h.maker,'VALIDATION');
 const created=await h.post(staff+'/assessment',submit);
 assert.deepEqual(await h.post(staff+'/assessment',submit),created);
 const view=await read();assert.equal(view.stage,'REVIEW');assert.equal(view.assessment.refundFen,amount-(late?0:5000));
 assert.equal(view.assessment.disputedFen,late?0:1800);assert.equal(view.authorizedFen,0);
 assert.equal(await h.db.vehicleHold.count({where:{designationOfferId:start.offerId,status:'HELD'}}),0);
 assert.equal(await h.db.vehicle.count({where:{holdId:{in:(await h.db.vehicleHold.findMany({where:{designationOfferId:start.offerId}})).map(v=>v.id)}}}),0);
 assert.equal((await h.db.luxuryBlindBoxDesignationOffer.findUniqueOrThrow({where:{id:start.offerId}})).status,late?'EXPIRED':'CANCELLED');
 const file=mine+'/evidence/'+cb.id;
 await h.reject(file,undefined,other,'NOT_FOUND');
 assert.equal((await fetch(h.base+'/api'+file,{headers:customer.headers})).status,200);
 await h.reject(mine+'/evidence/'+randomUUID(),undefined,customer,'NOT_FOUND');
 const review={revision:view.revision,idempotencyKey:randomUUID(),decision:'APPROVE',note:'核定无争议应退金额',sourceHash:view.assessment.sourceHash};
 await h.reject(staff+'/review',review,h.maker);
 await h.reject(staff+'/review',{...review,sourceHash:'0'.repeat(64)},h.reviewer,'BLIND_BOX_CANCELLATION_STATE');
 await h.post(mine+'/opinion',{revision:view.revision,idempotencyKey:randomUUID(),note:'请提供费用明细'},customer);
 await h.reject(staff+'/review',review,h.reviewer,'BLIND_BOX_CANCELLATION_CHANGED');
 review.revision++;
 const finance='/admin/payments/'+paymentId+'/reconciliations';
 await h.reject(finance,undefined,h.maker);
 const financeView=(await h.get(finance,h.finance)).designationSettlement;
 assert.equal(financeView.paymentId,paymentId);
 assert.equal(financeView.canAssess,false);
 assert.equal(financeView.canReview,true);
 assert.equal((await fetch(h.base+'/api'+finance+'/designation/evidence/'+cb.id,{headers:h.finance.headers})).status,200);
 const reviewed=await h.post(finance+'/designation/review',review,h.finance);
 assert.deepEqual(await h.post(finance+'/designation/review',review,h.finance),reviewed);
 const approved=await read(),due=await h.db.refundObligation.findFirstOrThrow({where:{paymentId}});
 assert.equal(approved.authorizedFen,view.assessment.refundFen);assert.equal(approved.refundedFen,0);
 assert.equal(due.amount,approved.authorizedFen);assert.equal(due.workingDays,7);
 assert.equal(+due.triggerAt,+due.amountConfirmedAt);
 await h.db.serial(async tx=>{
  await refundObligationPerformance(tx,due);
  await assert.rejects(refundObligationGuard(tx,pay,1),(e:any)=>e.getResponse().error.code==='BLIND_BOX_DESIGNATION_REFUND_REQUIRED');
  if(late)await assert.rejects(refundObligationGuard(tx,pay,due.amount,due.id),(e:any)=>e.getResponse().error.code==='PAYMENT_RECONCILIATION_REQUIRED');
  else await refundObligationGuard(tx,pay,due.amount,due.id);
  await assert.rejects(refundObligationGuard(tx,pay,due.amount+1,due.id));
 });
 const reviewer=await h.staff('FINANCE','换车退款复核');
 const localRefund=h.payment.refund.bind(h.payment);
 h.payment.refund=async input=>{
  assert.equal(input.merchantId,pay.merchantId);assert.equal(input.appId,pay.appId);
  assert.equal(input.paymentId,paymentId);assert.equal(input.payerOpenId,pay.payerOpenId);
  const verified={...await localRefund(input),merchantId:pay.merchantId!,succeededAt:new Date().toISOString()};
  h.payment.refunds.set(input.refundId,{...h.payment.refunds.get(input.refundId),...verified});
  return verified;
 };
 h.payment.payments.set(paymentId,{status:'SUCCEEDED',amount,transactionId:pay.providerTransactionId});
 const reconcile=async(resolution:'REFUND_ONLY'|'REFUNDED')=>{
  const path='/admin/payments/'+paymentId+'/reconciliations';
  const now=await h.db.payment.findUniqueOrThrow({where:{id:paymentId}});
  const input={revision:now.revision,idempotencyKey:randomUUID(),resolution,note:'合成流水核对',
   evidenceFileIds:[(await h.proof(h.finance)).id],...(resolution==='REFUND_ONLY'?{obligationId:due.id,refundAmount:due.amount}:{})};
  const review=await h.post(path,input,h.finance);
  await h.post(path+'/'+review.id+'/review',{decision:'APPROVED',revision:review.paymentRevision,note:'合成核对通过',idempotencyKey:randomUUID()},reviewer);
 };
 if(late)await reconcile('REFUND_ONLY');
 if(!late){
  const revision=approved.revision;
  const next={...submit,revision,idempotencyKey:randomUUID(),costs:[{...submit.costs[0],disputedFen:0,returnedFen:2300}]};
  await h.reject(staff+'/assessment',{...next,costs:[{...submit.costs[0],incurredFen:6700}]},h.maker,'BLIND_BOX_CANCELLATION_ADJUSTMENT');
  await h.post(staff+'/assessment',next);
  const pending=await read();
  await h.post(staff+'/review',{...review,idempotencyKey:randomUUID(),revision:pending.revision,sourceHash:pending.assessment.sourceHash},h.reviewer);
  assert.equal((await read()).authorizedFen,amount-3200);
  const increments=await h.db.refundObligation.findMany({where:{paymentId}});
  assert.equal(increments.length,2);assert.equal(increments.find(i=>i.id!==due.id)?.amount,1800);
  assert.equal((await readBillBalance(h.db,pay.billId)).cashRefundDueAmount,amount-3200);
 }
  const body={paymentId,amount:due.amount,reason:'预约取消应退',idempotencyKey:randomUUID()};
  await h.reject('/admin/refunds',body,h.finance,'BLIND_BOX_DESIGNATION_REFUND_REQUIRED');
  const r=await h.post('/admin/refunds',{...body,obligationId:due.id},h.finance);
  assert.equal(r.status,'PENDING_APPROVAL');
  assert.equal('refundIds' in (await read()).obligations[0],false);
  const tracking=(await h.get(finance,h.finance)).designationSettlement;
  assert.deepEqual(tracking.obligations.find((item:any)=>item.id===due.id).refundIds,[r.id]);
  assert.equal((await read()).refundedFen,0);assert.equal((await read()).pendingFen,due.amount);
  await h.reject('/admin/refunds/'+r.id+'/approve',{},h.finance);
  await h.post('/admin/refunds/'+r.id+'/approve',{},reviewer);
  assert.equal((await read()).refundedFen,due.amount);
  assert.equal((await read()).pendingFen,0);
  if(late)await reconcile('REFUNDED');
  const balance=await readBillBalance(h.db,pay.billId);
  assert.equal(balance.payableAmount,0);assert.equal(balance.cashRefundDueAmount,late?0:1800);
  assert.equal((await h.db.payment.findUniqueOrThrow({where:{id:paymentId}})).reconciliationRequired,false);
  assert.equal(await h.db.partnerRevenueEvent.count({where:{paymentId}}),0);
}
