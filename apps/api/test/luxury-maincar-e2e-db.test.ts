import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {runScenarioJourney} from './luxury-scenario-fulfillment-fixture';
import {command} from './seven-module-journey-fixtures';
import {UsageService} from '../src/usage/usage.service';
import {BillingService} from '../src/billing/billing';
import {publishBillAutomatically} from '../src/billing/auto-publication';
import {readBillBalance} from '../src/billing/bill-balance';

test('new App maincar lifecycle: paid seven-day scene, four physical facts, 5000km quarter, final custody and actual deposit refund',{skip:process.env.NODE_ENV!=='test'},async t=>{
 await runScenarioJourney(t,'RESTORE_MAINCAR',async({h,db,order,customer,booking,ret,task,physical,refreshTestIdentity,startAt,endAt})=>{
  assert.equal(+endAt-+startAt,7*86400000);
  const where={orderId:order.id},url='/customer/luxury/scenarios/'+booking.id;
  const detail=await h.get(url,customer);
  assert.equal(detail.quote.contractId,task.contractId);
  assert.equal(detail.returnQuote.contractId,task.contractId);
  assert.equal(detail.customerId,customer.id);
  const q=await db.delayQuote.findUniqueOrThrow({where:{id:ret.activeQuoteId}});
  await h.post(url+'/confirm-return',{...command(detail.revision),quoteId:q.id,commercialHash:q.commercialHash},customer);
  t.mock.timers.setTime(+endAt);await refreshTestIdentity();
  await physical('SWAP_RETURN',ret.id,8350);await physical('SWAP_DELIVERY',ret.id,625);
  assert.ok((await db.luxuryScenarioBooking.findUniqueOrThrow({where:{id:booking.id}})).closedAt);
  const facts=await db.handover.findMany({where:{...where,type:{in:['SWAP_RETURN','SWAP_DELIVERY']}}});
  assert.equal(facts.length,4);
  assert.equal(await db.electronicSigningTask.count({where:{...where,kind:'VEHICLE_SWAP'}}),1);
  const charges=await db.bill.findMany({where:{scenarioId:booking.id},include:{payments:true}});
  assert.equal(charges.length,1);assert.equal(charges[0].status,'PAID');
  assert.equal(charges[0].payments.filter((p:any)=>p.status==='SUCCEEDED').length,1);

  const usage=new UsageService(db,()=>new Date()),billing=new BillingService(db,h.payment);
  const payer=await db.customer.findUniqueOrThrow({where:{id:customer.id}});
  const pay=async(b:any)=>{
   const payment=await billing.pay(payer,b.id,randomUUID());h.payment.capture(payment.paymentId);
   const receipt={...await h.payment.query(payment.paymentId),succeededAt:new Date().toISOString()};
   await billing.settle(payment.paymentId,receipt);await billing.settle(payment.paymentId,receipt);
  };
  const periods=await db.usagePeriod.findMany({where,orderBy:{sequence:'asc'}});
  const readings=[2655,3655,5155];
  for(let i=0;i<periods.length;i++){
   const p=periods[i],boundary=Date.parse(p.endDate.toISOString().slice(0,10)+'T00:00:00+08:00');
   t.mock.timers.setTime(boundary+(i===2?0:8*3600000));await refreshTestIdentity();
   const segments=await db.usageSegment.findMany({where:{periodId:p.id,status:'OPEN'}});
   assert.equal(segments.length,1);
   const photo=await h.proof(customer,'mileage',true);
   const reading=await h.post('/customer/usage-segments/'+segments[0].id+'/readings',{readingKm:readings[i],recordedAt:new Date().toISOString(),fileIds:[photo.id],idempotencyKey:randomUUID()},customer);
   await h.post('/admin/mileages/'+reading.id+'/review',{decision:'APPROVED',boundaryConfirmed:true,note:'合成真实月界照片与同一辆车分段核验'});
   const ready=await db.usagePeriod.findUniqueOrThrow({where:{id:p.id}}),input=command(ready.revision);
   const result=await usage.settle(p.id,input,h.reviewer.id);
   assert.deepEqual(await usage.settle(p.id,input,h.reviewer.id),result);
   assert.equal(result.excessAmount,0);
   assert.equal(await db.bill.count({where:{...where,type:'MILEAGE_EXCESS'}}),i===2?1:0);
   if(i<2){
    const next=await db.bill.findUniqueOrThrow({where:{orderId_type_sequence:{...where,type:'SUBSCRIPTION',sequence:i+2}}});
    assert.equal((await publishBillAutomatically(db,next.id,new Date())).published,true);await pay(next);
   }
  }
  const account=await db.usageAccount.findUniqueOrThrow({where});
  const quarter=await db.usageQuarterSettlement.findUniqueOrThrow({where:{accountId_quarterSequence:{accountId:account.id,quarterSequence:1}}});
  assert.equal(quarter.usedKm,5000);assert.equal(quarter.excessKm,500);assert.equal(quarter.excessAmount,125000);
  const settled=await db.usagePeriod.findMany({where,orderBy:{sequence:'asc'}});
  assert.deepEqual(settled.map((p:any)=>p.usedKm),[2500,1000,1500]);
  const finance=await h.staff('FINANCE','全链账单经办'),verifier=await h.staff('FINANCE','全链退款复核');
  const excess=await db.bill.findUniqueOrThrow({where:{id:quarter.billId}});
  await h.post('/admin/bills/'+excess.id+'/review',{decision:'APPROVED',note:'核对季度500公里超额与分段凭据'},finance);
  await h.post('/admin/bills/'+excess.id+'/publish',{},finance);await pay(excess);
  const returned=await physical('RETURN',null,5155);
  assert.equal(await db.vehicleAssignment.count({where:{...where,status:'ACTIVE'}}),0);
  assert.equal(await db.vehicleReceiptEvent.count({where}),1);
  assert.equal(returned.type,'RETURN');
  const termination=await h.get('/admin/orders/'+order.id+'/termination');
  const statement=termination.settlementSource;assert.equal(statement.legalBasis,'NORMAL_EXPIRY');
  await h.post('/customer/orders/'+order.id+'/exit-amounts/respond',{sourceHash:statement.hash,responseVersion:statement.responses.version,predecessorId:statement.responses.headId,decision:'CONFIRM',reason:'核对完整履行、车辆归还及实收',idempotencyKey:randomUUID()},customer);
  const refunds='/admin/refunds/orders/'+order.id+'/obligations';
  const amounts=await h.get(refunds,finance),deposit=amounts.amountStatements.find((r:any)=>r.refs.kind==='DEPOSIT');
  assert.ok(deposit);assert.equal(deposit.amount,6000000);assert.equal(deposit.workingDays,3);
  if(deposit.refs.earlyDepositPortion){
   const gate=await (await import('../src/orders/termination-amount-source')).exitFinancialGate(db,await db.order.findUniqueOrThrow({where:{id:order.id}}));
   assert.fail('Normal expiry must qualify for full deposit: '+JSON.stringify({blockers:gate.blockers,amounts:statement.amounts,periodStates:settled.map((p:any)=>p.status)}));
  }
  await h.post('/customer/orders/'+order.id+'/refund-amounts/confirm',{accepted:true,sourceHash:deposit.amountStatementHash,idempotencyKey:randomUUID()},customer);
  const confirmed=await h.get(refunds,finance);await h.post(refunds,{sourceHash:confirmed.sourceHash,idempotencyKey:randomUUID()},finance);
  const due=await db.refundObligation.findFirstOrThrow({where:{...where,paymentId:deposit.paymentId}});
  const refund=await h.post('/admin/refunds',{paymentId:due.paymentId,obligationId:due.id,amount:due.amount,reason:'正常到期全额退押',idempotencyKey:randomUUID()},finance);
  await h.post('/admin/refunds/'+refund.id+'/approve',{},verifier);
  assert.equal((await db.refund.findUniqueOrThrow({where:{id:refund.id}})).status,'SUCCEEDED');
  assert.equal((await readBillBalance(db,deposit.billId)).netCashAppliedAmount,0);
  const finish=await db.returnSettlement.findUniqueOrThrow({where}),complete=command(finish.revision);
  const done=await h.post('/admin/return-settlements/'+finish.id+'/complete',complete,finance);
  assert.deepEqual(await h.post('/admin/return-settlements/'+finish.id+'/complete',complete,finance),done);
  assert.equal((await db.order.findUniqueOrThrow({where:{id:order.id}})).status,'COMPLETED');
  assert.equal(h.externalCalls,0);
 },'CUSTOMER_SCENE',false,7);
});
