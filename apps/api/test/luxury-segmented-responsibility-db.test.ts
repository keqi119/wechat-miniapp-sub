import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {segmentedJourney} from './segmented-lifecycle-journey';
import {command} from './seven-module-journey-fixtures';
import {WorkflowsController} from '../src/operations/workflows';
import {FilesController} from '../src/files/files';

for(const compensationAmount of [0,35000])test('ordinary provider responsibility retains annual qualification after refunds and compensation '+compensationAmount,{skip:process.env.NODE_ENV!=='test'},async t=>{
 t.mock.timers.enable({apis:['Date'],now:new Date('2026-12-03T10:00:00+08:00')});
 await segmentedJourney(t.mock.timers,async(h,order,customer)=>{
  t.mock.timers.setTime(Date.parse('2026-12-15T10:00:00+08:00'));
  await h.db.eSignAccount.update({where:{customerId:customer.id},data:{checkedAt:new Date(),certCheckedAt:new Date()}});
  await h.db.adminSession.updateMany({where:{adminId:{in:[h.maker.id,h.reviewer.id,h.finance.id]}},data:{expiresAt:new Date(Date.now()+370*86400000)}});
  const photo=await h.proof(h.maker,'handover',true),ctx={admin:await h.db.adminUser.findUniqueOrThrow({where:{id:h.maker.id}})},controller=new WorkflowsController(h.db,{} as any,{} as any),current=()=>h.db.order.findUniqueOrThrow({where:{id:order.id}});
  const h0:any=await controller.handover({orderId:order.id,type:'RETURN',segmentReturnReason:'PROVIDER_FAULT',actualAt:new Date().toISOString(),readingKm:601,fileIds:[photo.id],checklist:[{label:'conditionChecklist',value:'合成出租方责任归还'}],...command((await current()).revision)},ctx);
  const published:any=await controller.publishHandover(h0.id,ctx,command(h0.revision));
  await new FilesController(h.db).customerRead(photo.id,{customer:{id:customer.id}},{setHeader:()=>{},send:()=>{}});
  await controller.confirmHandover(published.id,{...command(published.revision),manifestHash:published.manifestHash,readFileIds:[photo.id],fileIds:[],documentId:published.onlineRecordSnapshot.documentId,termsVersion:published.onlineRecordSnapshot.termsVersion,termsHash:published.onlineRecordSnapshot.termsHash,termsAccepted:true},{customer:{id:customer.id}});
  await h.post('/admin/handovers/'+published.id+'/received',{...command(),receivedAt:new Date().toISOString(),readingKm:601,storageLocation:'本地合成库位',evidenceFileIds:[photo.id],handoverRevision:published.revision,manifestHash:published.manifestHash});
  await controller.complete(published.id,ctx,command(published.revision));
  const annual=await h.get('/customer/luxury/subscriptions/'+order.id,customer),segment=annual.segments[0];
  assert.equal(segment.responsibilitySettlementRequired,true);assert.equal(segment.responsibilityFinanceAvailable,true);assert.equal(segment.returnReason,'PROVIDER_FAULT');assert.equal(annual.canRequestSegment,false);
  const base='/admin/luxury/subscriptions/'+order.id+'/segments/'+segment.id+'/responsibility',customerBase=base.replace('/admin/','/customer/');
  const before=await h.get(base,h.finance),proof=await h.proof(h.finance);
  assert.equal(before.reason,'PROVIDER_FAULT');assert.equal(before.bills.length,2);
  const input={...command(before.revision),sourceHash:before.sourceHash,chargedMonths:1,compensationAmount,basis:'合成责任事实已核定：保留一个服务月，减免其中部分费用并计入最低承诺，未来月份全退。',evidenceFileIds:[proof.id],reductions:before.bills.map((b:any,index:number)=>({billId:b.id,amount:index===0?100000:b.amount,commitmentCreditAmount:index===0?100000:0}))};
  await h.reject(base+'/propose',input,h.maker,'FORBIDDEN');
  let view=await h.post(base+'/propose',input,h.finance);assert.equal((await h.post(base+'/propose',input,h.finance)).settlement.id,view.settlement.id);
  const action=(v:any)=>({...command(v.settlement.revision),sourceHash:v.settlement.sourceHash});
  await h.reject(base+'/review',action(view),h.finance,'INDEPENDENT_FINANCE_REQUIRED');
  view=await h.post(base+'/review',action(view),h.reviewer);
  await h.reject(base+'/execute',action(view),h.finance,'RESPONSIBILITY_CONFIRMATION_REQUIRED');
  view=await h.post(customerBase+'/confirm',action(view),customer);assert.ok(view.settlement.customerConfirmedAt);
  const execute=action(view);view=await h.post(base+'/execute',execute,h.finance);
  assert.equal(view.settlement.status,'EXECUTED');assert.equal((await h.post(base+'/execute',execute,h.finance)).settlement.revision,view.settlement.revision);
  assert.equal(view.responsibilitySettlementRequired,true,'creating an agreement and refund obligation does not mean refunds were paid');
  const obligations=await h.db.refundObligation.findMany({where:{orderId:order.id,sourceKind:'SEGMENT_REDUCTION'}});assert.equal(obligations.length,2);assert.equal(obligations.reduce((n:number,r:any)=>n+r.amount,0),4599900);
  for(const obligation of obligations){assert.equal(obligation.workingDays,7);const refund=await h.post('/admin/refunds',{paymentId:obligation.paymentId,obligationId:obligation.id,amount:obligation.amount,reason:'合成双方确认出租方责任减免原路退还',idempotencyKey:randomUUID()},h.finance);await h.reject('/admin/refunds/'+refund.id+'/approve',{},h.finance,'DUAL_APPROVAL');await h.post('/admin/refunds/'+refund.id+'/approve',{},h.reviewer);assert.equal((await h.db.refund.findUniqueOrThrow({where:{id:refund.id}})).status,'SUCCEEDED');}
  if(compensationAmount){
   view=await h.get(base,h.finance);view=await h.post(base+'/recheck',action(view),h.finance);assert.equal(view.responsibilitySettlementRequired,true,'unpaid compensation still blocks continuation');
   const person=await h.db.customer.findUniqueOrThrow({where:{id:customer.id}}),accountNumber='6222021234567890';
   view=await h.post(customerBase+'/payout-account',{...action(view),accountName:person.name,accountNumber,accepted:true},customer);
   const bank=await h.proof(h.finance,'refund-bank'),record={...action(view),evidenceFileId:bank.id,bankCode:'LOCAL',payerName:'本地合成出租方',externalReceipt:randomUUID(),recipientHash:view.settlement.recipient.recipientHash,accountNumber,amount:compensationAmount,paidAt:new Date().toISOString(),result:'SETTLED'};
   view=await h.post(base+'/payout-record',record,h.finance);assert.equal(view.settlement.payoutStatus,'RECORDED');assert.equal(view.responsibilitySettlementRequired,true);
   assert.equal(view.settlement.payoutReceipt.fileId,bank.id);assert.equal((await h.raw(base+'/payout-file',undefined,h.reviewer)).status,200);
   const customerView=await h.get(customerBase,customer);assert.deepEqual(Object.keys(customerView.settlement.payoutReceipt).sort(),['amount','paidAt']);
   const review={...action(view),receiptHash:view.settlement.receiptHash,verifiedBankReceipt:true};await h.reject(base+'/payout-review',review,h.finance,'INDEPENDENT_FINANCE_REQUIRED');
   view=await h.post(base+'/payout-review',review,h.reviewer);assert.equal(view.settlement.payoutStatus,'CONFIRMED');
   const claims=await h.db.$queryRaw`SELECT identity FROM "LuxuryBankReceiptClaim" WHERE owner_id=${view.settlement.id}`;assert.equal(claims.length,2,'same bank reference and evidence hash are reserved across all payouts and refunds');
  }
  view=await h.get(base,h.finance);view=await h.post(base+'/recheck',action(view),h.finance);assert.equal(view.responsibilitySettlementRequired,false);
  const latest=await h.get('/customer/luxury/subscriptions/'+order.id,customer);assert.equal(latest.status,'PAUSED');assert.equal(latest.canRequestSegment,true);assert.equal(latest.usedMonths,1);assert.equal(latest.commitmentCreditAmount,100000);assert.equal(latest.minimumShortfallAmount,8999800,'minimum commitment cannot claw back agreed credit or count the unused second month refund');
  assert.equal(await h.db.luxurySegmentBillReduction.count({where:{segmentId:segment.id}}),2);
  assert.equal((await current()).status,'ACTIVE');assert.equal((await current()).currentAssignmentId,null);
 });
});
