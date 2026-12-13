import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import type {JourneyHarness} from './seven-module-journey-fixtures';
import {readBillBalance} from '../src/billing/bill-balance';
import {refundObligationGuard} from '../src/billing/refund-execution';
import {refundObligationPerformance} from '../src/billing/refund-obligations';

export async function performanceJourney(h:JourneyHarness,customer:any,other:any,path:string,paymentId:string,backId:string){
 const list=path+'/settlements',staff=list.replace('/customer/','/admin/'),submit=staff+'/'+paymentId+'/assessment';
 const read=async()=>(await h.get(list,customer)).items.find((x:any)=>x.paymentId===paymentId);
 const pay=await h.db.payment.findUniqueOrThrow({where:{id:paymentId},include:{bill:true}});
 const first=await read(),office=(await h.get(staff,h.maker)).items.find((x:any)=>x.paymentId===paymentId);
 assert.equal(first.canRequest,false);assert.equal(first.canAssess,false);assert.equal(office.canAssess,true);
 assert.equal(first.transferStarted,true);assert.equal(first.performance.returnId,backId);assert.equal(office.performance.early,true);
 assert.equal(office.performance.days,3);assert.equal(office.performance.transportCapFen,9450);
 const proof=await h.proof(h.maker,'evidence',true);
 const proposal={revision:0,idempotencyKey:randomUUID(),cause:'CUSTOMER_EARLY',handoverHash:office.performance.handoverHash,
  reason:'指定车已提前收回，按交还记录及运输凭证核对',performedTransportFen:4200,transportEvidenceId:proof.id,shareEvidence:true};
 await h.reject(submit,proposal,h.finance,'FORBIDDEN');
 await h.reject(submit,{...proposal,handoverHash:'1'.repeat(64)},h.maker,'BLIND_BOX_DESIGNATION_PERFORMANCE');
 await h.reject(submit,{...proposal,transportEvidenceId:(await h.proof(h.reviewer,'evidence',true)).id},h.maker,'BLIND_BOX_CANCELLATION_EVIDENCE');
 await h.reject(submit,{...proposal,days:1},h.maker,'VALIDATION');
 await h.reject(submit,{revision:0,idempotencyKey:randomUUID(),cause:'CUSTOMER',noDelivery:true,basisId:proof.id,
  reason:'已实际交付不能取消',shareEvidence:true,costs:[]},h.maker,'BLIND_BOX_CANCELLATION_STATE');
 const event=await h.post(submit,proposal);
 assert.deepEqual(await h.post(submit,proposal),event);
 await h.reject(submit,{...proposal,reason:'另一笔'},h.maker,'IDEMPOTENCY_MISMATCH');
 const view=await read();
 assert.equal(view.stage,'REVIEW');assert.equal(view.assessment.refundFen,5250);
 assert.equal(view.assessment.usage.days,3);assert.equal(view.assessment.usage.returnId,backId);
 assert.deepEqual(view.assessment.lines.map((l:any)=>l.costFen),[299700,80000,4200]);
 assert.equal(view.authorizedFen,0);
 const evidence=list+'/'+paymentId+'/evidence/'+proof.id;
 await h.reject(evidence,undefined,other,'NOT_FOUND');
 assert.equal((await fetch(h.base+'/api'+evidence,{headers:customer.headers})).status,200);
 const review={revision:view.revision,idempotencyKey:randomUUID(),decision:'APPROVE',note:'复核提前归还差额',sourceHash:view.assessment.sourceHash};
 const finance='/admin/payments/'+paymentId+'/reconciliations';
 await h.reject(staff+'/'+paymentId+'/review',review,h.maker);
 return async(rentUrl?:string,beforeReduction?:()=>Promise<undefined|(()=>Promise<void>)>)=>{
  const record=await h.db.luxuryBlindBoxDesignationTransfer.findUniqueOrThrow({where:{handoverId:backId}});
  const tamper=async(hash:string)=>h.db.luxuryBlindBoxDesignationTransfer.update({where:{id:record.id},data:{sourceHash:hash}});
  await tamper('0'.repeat(64));
  await h.reject(finance+'/designation/review',review,h.finance,'BLIND_BOX_TRANSFER_CHANGED');
  await tamper(record.sourceHash);
  const approved=await h.post(finance+'/designation/review',review,h.finance);
  assert.deepEqual(await h.post(finance+'/designation/review',review,h.finance),approved);
  const due=await h.db.refundObligation.findFirstOrThrow({where:{paymentId}});
  assert.equal(due.amount,5250);assert.equal(due.workingDays,7);
  assert.equal(due.sourceKind,'R4_DESIGNATION_AFTER_DELIVERY');
  assert.equal((await read()).authorizedFen,5250);
  assert.equal((await readBillBalance(h.db,pay.billId)).cashRefundDueAmount,5250);
  await h.reject(submit,{...proposal,revision:2,idempotencyKey:randomUUID(),performedTransportFen:6000},h.maker,'BLIND_BOX_CANCELLATION_ADJUSTMENT');
  await h.db.serial(async tx=>{
   await refundObligationPerformance(tx,due);
   await refundObligationGuard(tx,pay,due.amount,due.id);
   await assert.rejects(refundObligationGuard(tx,pay,due.amount+1,due.id));
  });
  await tamper('1'.repeat(64));
  await assert.rejects(h.db.serial(tx=>refundObligationGuard(tx,pay,due.amount,due.id)));
  await tamper(record.sourceHash);
  const net=async()=>((await h.db.luxuryPointsAccount.findUniqueOrThrow({where:{customerId:pay.customerId}})).state as any).netConsumptionFen;
  const before=await net();
  const reviewer=await h.staff('FINANCE','指定换车结算退款复核');
  const local=h.payment.refund.bind(h.payment);
  h.payment.refund=async input=>{
   assert.equal(input.paymentId,paymentId);assert.equal(input.payerOpenId,pay.payerOpenId);
   const result={...await local(input),merchantId:pay.merchantId!,succeededAt:new Date().toISOString()};
   h.payment.refunds.set(input.refundId,{...h.payment.refunds.get(input.refundId),...result});
   return result;
  };
  h.payment.payments.set(paymentId,{status:'SUCCEEDED',amount:pay.amount,transactionId:pay.providerTransactionId});
  const body={paymentId,amount:due.amount,reason:'已核实原路退还差额',idempotencyKey:randomUUID()};
  await h.reject('/admin/refunds',body,h.finance,'BLIND_BOX_DESIGNATION_REFUND_REQUIRED');
  const r=await h.post('/admin/refunds',{...body,obligationId:due.id},h.finance);
  assert.equal((await read()).pendingFen,5250);
  await h.reject('/admin/refunds/'+r.id+'/approve',{},h.finance);
  await h.post('/admin/refunds/'+r.id+'/approve',{},reviewer);
  assert.equal((await read()).refundedFen,5250);assert.equal((await read()).pendingFen,0);
  assert.equal((await readBillBalance(h.db,pay.billId)).cashRefundDueAmount,0);
  assert.equal(await h.db.refundObligation.count({where:{paymentId}}),1);
  assert.equal(await net(),before); // transport only
  if(rentUrl){
   const {result}=await h.get(rentUrl);
   assert.equal(result.state,'READY');assert.equal(result.line.basisFen,299700);
   assert.equal(result.line.reductionFen,0);
  }
  const afterReduction=await beforeReduction?.();
  const adjustment={...proposal,revision:2,cause:'SUPPLIER_ADJUSTMENT',reason:'依据核实的减免约定调整租金及服务费',
   adjustedRentFen:199800,adjustedServiceFen:0,adjustmentEvidenceId:(await h.proof(h.maker)).id,idempotencyKey:randomUUID()};
  await h.post(submit,adjustment);
  const pending=await read();
  await h.post(finance+'/designation/review',{...review,idempotencyKey:randomUUID(),revision:pending.revision,
   sourceHash:pending.assessment.sourceHash},h.finance);
  const second=await h.db.refundObligation.findFirstOrThrow({where:{paymentId,id:{not:due.id}}});
  assert.equal(second.amount,179900);
  const money=await h.post('/admin/refunds',{...body,amount:second.amount,obligationId:second.id,idempotencyKey:randomUUID()},h.finance);
  assert.equal(await net(),before); // approval is not a receipt
  const pendingRent=rentUrl?(await h.get(rentUrl)).result:null;
  if(rentUrl){
   assert.equal(pendingRent.state,'READY');
   assert.equal(pendingRent.line.reductionFen,99900);
   assert.equal(pendingRent.line.partnerFen,151848);
  }
  process.env.LUXURY_POINTS_ACCRUAL_ENABLED='false';
  await h.post('/admin/refunds/'+money.id+'/approve',{},beforeReduction?await h.staff('FINANCE','后续减免复核'):reviewer);
  assert.equal((await read()).refundedFen,185150);
  if(rentUrl)assert.deepEqual((await h.get(rentUrl)).result,pendingRent,'原路退款到账不得再次减少实车分成');
  await afterReduction?.();
  assert.equal(await net(),before-179900);
  const {recordLuxuryPointsRefund}=await import('../src/luxury-points/financial-sources');
  for(const id of [r.id,money.id])await h.db.serial(tx=>recordLuxuryPointsRefund(tx,id,new Date()));
  assert.equal(await net(),before-179900);
  assert.equal(await h.db.auditLog.count({where:{resourceId:{in:[r.id,money.id,pay.billId]},action:'LUXURY_POINTS_SOURCE_REVIEW'}}),0);
 };
}
