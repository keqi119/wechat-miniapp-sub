import test from 'node:test';
import {pendingReceiptSibling} from './luxury-scenario-receipt-siblings';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {runScenarioJourney} from './luxury-scenario-fulfillment-fixture';
import {command} from './seven-module-journey-fixtures';
import {finishVirtualTask} from './v31-virtual-fixture';
import {v31FixtureContent} from './v31-cooperation-fixture';
import {prepareElectronicDocument} from '../src/electronic-documents/prepare';
import {ContractPdfArtifactWriterService} from '../src/contract/contract-pdf-artifact-writer.service';
import {BillingService} from '../src/billing/billing';
import {publishBillAutomatically} from '../src/billing/auto-publication';
import {readBillBalance} from '../src/billing/bill-balance';

for(const entry of ['scene-first','general-first','already-collected'])test('actual 72h cross-month exit and deposit refund through '+entry,async t=>{
 await runScenarioJourney(t,'RESTORE_MAINCAR',async({h,db,order,customer,booking,ret,endAt,owner,platform,physical,refreshTestIdentity})=>{
  const where={orderId:order.id},ord='/admin/orders/'+order.id,mine='/customer/orders/'+order.id;
  const bill=await db.bill.findUniqueOrThrow({where:{orderId_type_sequence:{...where,type:'SUBSCRIPTION',sequence:2}}});
  const p2=await db.usagePeriod.findFirstOrThrow({where:{...where,sequence:2}});
  const boundary=Date.parse(p2.startDate.toISOString().slice(0,10)+'T00:00:00+08:00');
  assert.ok(+endAt<boundary);
  t.mock.timers.setTime(Math.max(boundary+86400000,+endAt+73*3600000,+bill.dueDate));await refreshTestIdentity();
  const at=new Date(),finance=await h.staff('FINANCE','场景终止财务'),other=await h.staff('FINANCE','保证金复核');
  if(bill.status==='DRAFT')await publishBillAutomatically(db,bill.id,at);
  const payer=await db.customer.findUniqueOrThrow({where:{id:customer.id}}),billing=new BillingService(db,h.payment);
  const payment=await billing.pay(payer,bill.id,randomUUID());h.payment.capture(payment.paymentId);
  await billing.settle(payment.paymentId,{...await h.payment.query(payment.paymentId),succeededAt:at.toISOString()});
  const proof=await h.proof(h.maker),current=await db.luxuryScenarioBooking.findUniqueOrThrow({where:{id:booking.id}});
  const c=await h.post('/admin/luxury/scenarios/'+booking.id+'/exception',command(current.revision));
  const url='/admin/luxury/fulfillment-cases/'+c.id;
  const fact=await h.post(url+'/responsibilities',{...command(c.revision),kind:'PLATFORM_RESTORE_DELAY',startAt:endAt.toISOString(),endAt:at.toISOString(),evidenceId:proof.id});
  const proposal=await h.post(url+'/settlements',{...command(fact.revision),asOf:at.toISOString()});
  assert.equal(proposal.calculation.qualifiesForExit,true);
  const settle='/admin/luxury/settlements/'+proposal.id;
  const review=await h.post(settle+'/review',{...command(proposal.revision),sourceHash:proposal.sourceHash},finance);
  const accepted=await h.post('/customer/luxury/settlements/'+proposal.id+'/respond',{...command(review.revision),sourceHash:proposal.sourceHash,decision:'ACCEPTED'},customer);
  const exit=await h.post('/customer/luxury/fulfillment-cases/'+c.id+'/exit-request',{...command(fact.revision),sourceHash:proposal.sourceHash,settlementId:proposal.id},customer);
  const executed=await h.post(settle+'/execute',{...command(accepted.revision),sourceHash:proposal.sourceHash},finance);
  const adjustments=await db.billAdjustment.findMany({where:{line:{settlementId:proposal.id}},include:{bill:true}});
  assert.deepEqual(adjustments.map((a:any)=>a.bill.sequence).sort(),[1,2]);
  assert.equal(await db.orderTermination.count({where}),0);
  const settlementInput={...command(executed.revision),sourceHash:proposal.sourceHash,exitFactHash:exit.fact.sourceHash};
  await h.reject(settle+'/unperformed',{...settlementInput,exitAmountHash:'0'.repeat(64)},finance,'EXIT_AMOUNT_CONFIRMATION_REQUIRED');
  const type='ELECTRONIC_V31_EARLY_TERMINATION',version=await db.legalDocument.aggregate({where:{type},_max:{version:true}});
  await db.legalDocument.create({data:{type,version:(version._max.version??0)+1,title:'合成三方无责提前终止',content:v31FixtureContent('06'),status:'PUBLISHED',confirmedBy:h.reviewer.id,confirmedAt:at}});
  if(entry==='already-collected'){
   const b=await db.luxuryScenarioBooking.findUniqueOrThrow({where:{id:booking.id}}),q=await db.delayQuote.findUniqueOrThrow({where:{id:ret.activeQuoteId}});
   await h.post('/customer/luxury/scenarios/'+b.id+'/confirm-return',{...command(b.revision),quoteId:q.id,commercialHash:q.commercialHash},customer);
   await physical('SWAP_RETURN',ret.id,8350);
   assert.equal(await db.returnSettlement.count({where}),0);assert.equal(await db.vehicleHold.count({where:{changeId:ret.id,status:'HELD'}}),1);
  }
  const source=await h.get(ord+'/termination',h.maker);
  const offer=await h.post(ord+'/termination',{...command(source.orderRevision),sourceHash:source.sourceHash,reasonKind:'NO_FAULT',reason:'主驾恢复持续超时，三方同意终止未履行服务',plannedReturnAt:at.toISOString(),returnPlace:'原交付点',evidenceFileIds:[proof.id]});
  const approved=await h.post('/admin/terminations/'+offer.id+'/review',{...command(offer.revision),decision:'VERIFIED',note:'逐项核对三方无责终止及报价来源'},h.reviewer);
  const confirmed=await h.post('/customer/terminations/'+offer.id+'/confirm',{...command(approved.revision),proposalHash:offer.proposalHash,accepted:true},customer);
  const prepared=await db.serial((tx:any)=>prepareElectronicDocument(tx,{kind:'EARLY_TERMINATION',resourceId:offer.id,...command(confirmed.revision)},h.reviewer.id,new ContractPdfArtifactWriterService(db),{fontPath:process.env.CONTRACT_CJK_FONT_PATH}));
  const task=await db.electronicSigningTask.findUniqueOrThrow({where:{id:prepared.taskId}});
  const frozen=(await db.archiveVersion.findUniqueOrThrow({where:{id:task.archiveVersionId}})).scopeSnapshot.v31Sources.snapshot.sceneTerms;
  assert.ok(frozen.charges.some((b:any)=>b.type==='LUXURY_SCENE'&&b.amountFen>0));
  assert.deepEqual(frozen.reductions.map((r:any)=>r.adjustmentId).sort(),adjustments.map((a:any)=>a.id).sort());
  assert.ok(frozen.customerAddress);
  await finishVirtualTask(h,task,[{kind:'CUSTOMER',id:customer.id},{kind:'OWNER',id:owner.managerCustomerId,ownerId:owner.ownerId},{kind:'OWNER',id:platform.managerCustomerId,ownerId:platform.ownerId}]);
  const effect=(await h.get(ord+'/termination',h.maker)).case;
  assert.ok(effect.effectiveAt);
  const ready=await h.get(url,h.maker);
  assert.ok(ready.availableActions.includes('termination'));
  assert.deepEqual(ready.terminationCommand,{exitFactHash:exit.fact.sourceHash,terminationId:offer.id,effectiveFactHash:effect.effectiveFactHash});
  const closeInput={...command(exit.revision),...ready.terminationCommand};
  await h.reject(url+'/termination',{...closeInput,effectiveFactHash:'1'.repeat(64)},h.maker,'SCENE_TERMINATION_SOURCE');
  if(entry==='already-collected'){
   const corrections=await pendingReceiptSibling(h,ret);
   await h.reject(url+'/termination',closeInput,h.maker,'SCENE_RECEIPT_RECONCILIATION');
   assert.equal(await db.returnSettlement.count({where}),0);assert.equal(await db.vehicleHold.count({where:{changeId:ret.id,status:'HELD'}}),1);
   await corrections.rejectRemaining();
  }
  const stopped=await h.post(url+'/termination',closeInput);
  assert.deepEqual(await h.post(url+'/termination',closeInput),stopped);
  assert.equal(stopped.fact.kind,'TERMINATION_EXIT');
  assert.equal(await db.vehicleHold.count({where:{...where,scenarioId:booking.id,capacityRole:'RETURN',status:'HELD'}}),0);
  if(entry==='already-collected'){
   const event=await db.swapReceiptEvent.findFirstOrThrow({where:{changeId:ret.id,previousEventId:null}}),f=await db.luxuryExceptionFact.findUniqueOrThrow({where:{id:stopped.fact.id}});
   assert.equal(f.sourceJson.terminalReceipt.eventId,event.id);assert.equal(f.sourceJson.terminalReceipt.factHash,event.factHash);assert.equal(await db.vehicleReceiptEvent.count({where}),0);
   assert.equal(await db.returnSettlement.count({where}),1);assert.equal((await h.get(ord+'/termination',h.maker)).custody.id,event.id);
  }else{
   assert.equal(await db.vehicleAssignment.count({where:{...where,status:'ACTIVE'}}),1);
   const hand=await physical('RETURN',null,8350);
   assert.equal((await db.luxuryScenarioBooking.findUniqueOrThrow({where:{id:booking.id}})).finalHandoverId,hand.id);
  }
  assert.equal(await db.vehicleAssignment.count({where:{...where,status:'ACTIVE'}}),0);
  const term=(await h.get(ord+'/termination',h.maker)).settlementSource;
  assert.equal(term.amounts.compensationAmount,0);
  await h.post(mine+'/exit-amounts/respond',{sourceHash:term.hash,responseVersion:term.responses.version,predecessorId:term.responses.headId,decision:'CONFIRM',reason:'核实归还与当前实收，未履行服务退还',idempotencyKey:randomUUID()},customer);
  const unperformed=await h.get(settle+'/finance',finance);
  assert.deepEqual(unperformed.unperformedCommand,{exitFactHash:exit.fact.sourceHash,exitAmountHash:term.hash});
  const obligationUrl='/admin/refunds/orders/'+order.id+'/obligations';
  if(entry==='general-first'){
   const funds=await h.get(obligationUrl,finance);assert.ok(funds.dependencies.some((r:any)=>r.code==='LUXURY_UNPERFORMED'));
   await h.post(obligationUrl,{idempotencyKey:randomUUID(),sourceHash:funds.sourceHash},finance);
  }
  await h.post(settle+'/unperformed',{...settlementInput,...unperformed.unperformedCommand},finance);
  const future=await db.luxurySettlementLine.findFirstOrThrow({where:{settlementId:proposal.id,kind:'UNPERFORMED_SERVICE_REDUCTION',adjustments:{some:{billId:bill.id}}}});
  const due=await db.refundObligation.findFirstOrThrow({where:{orderId:order.id,paymentId:payment.paymentId,sourceKind:'LUXURY_REDUCTION',sourceId:future.id}});
  assert.equal(due.workingDays,3);
  const allocated=future.sourceJson.allocation;
  assert.equal(due.amount+adjustments.find((a:any)=>a.billId===bill.id).amount+allocated.remainingEarnedFen,bill.amount);
  assert.equal(allocated.priorEarned,adjustments.find((a:any)=>a.billId===bill.id).amount);
  assert.equal(allocated.priorUnused,0);
  assert.ok(future.sourceJson.allocation.intervals.length>0);
  const v=await h.get(obligationUrl,finance),portion=v.amountStatements.find((s:any)=>s.refs.earlyDepositPortion);
  assert.ok(portion);
  const approve=async(o:any)=>{
   const req=await h.post('/admin/refunds',{paymentId:o.paymentId,obligationId:o.id,amount:o.amount,reason:'按确认金额退还实际原款',idempotencyKey:randomUUID()},finance);
   await h.post('/admin/refunds/'+req.id+'/approve',{},other);
   assert.equal((await db.refund.findUniqueOrThrow({where:{id:req.id}})).status,'SUCCEEDED');
  };
  await h.reject(mine+'/refund-amounts/confirm',{accepted:true,sourceHash:portion.amountStatementHash,idempotencyKey:randomUUID()},customer,'UNDISPUTED_DEPOSIT_PORTION_REQUIRED');
  await h.post(mine+'/refund-amounts/confirm',{accepted:true,undisputedAmount:1000,sourceHash:portion.amountStatementHash,idempotencyKey:randomUUID()},customer);
  const currentFunds=await h.get(obligationUrl,finance);
  await h.post(obligationUrl,{idempotencyKey:randomUUID(),sourceHash:currentFunds.sourceHash},finance);
  const deposit=await db.refundObligation.findFirstOrThrow({where:{orderId:order.id,paymentId:portion.paymentId,amount:1000}});
  assert.equal(deposit.workingDays,3);await approve(deposit);
  const depositBill=await db.bill.findUniqueOrThrow({where:{id:portion.billId}}),depositBalance=await readBillBalance(db,depositBill.id);
  assert.equal(depositBalance.netCashAppliedAmount,depositBill.amount-1000);
  const returnRecord=await db.returnSettlement.findUniqueOrThrow({where});
  await h.reject('/admin/return-settlements/'+returnRecord.id+'/complete',command(returnRecord.revision),finance,'RETURN_NOT_SETTLED');
  for(const r of await db.refundObligation.findMany({where:{paymentId:payment.paymentId,sourceKind:'LUXURY_REDUCTION'}}))await approve(r);
  const paid=(await h.get(obligationUrl,finance)).items.filter((r:any)=>r.paymentId===payment.paymentId&&r.sourceKind==='LUXURY_REDUCTION');
  assert.equal(paid.length,2);
  assert.ok(paid.every((r:any)=>!r.requiresRefundSourceReview&&!r.remainingAmount));
  const bal=await readBillBalance(db,bill.id);
  assert.equal(bal.cashRefundDueAmount,0);assert.equal(bal.payableAmount,0);assert.ok(due.amount>0);
 },'CUSTOMER_SCENE');
});
