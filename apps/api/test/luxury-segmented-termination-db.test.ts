import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {segmentedJourney} from './segmented-lifecycle-journey';
import {command} from './seven-module-journey-fixtures';
import {WorkflowsController} from '../src/operations/workflows';
import {FilesController} from '../src/files/files';
import {BillingService} from '../src/billing/billing';

import {signAnnualTermination} from './subscription-termination-fixture';

async function endAnnual(h:any,order:any,customer:any,delivered:boolean){
 const db=h.db;
 await signAnnualTermination(h,order,customer,delivered);
 const base='/admin/luxury/subscriptions/'+order.id,preview=await h.post(base+'/settlement-preview',{kind:'VOLUNTARY_TERMINATION'},h.finance);
 assert.deepEqual(preview.blockers,[]);assert.equal(preview.amounts.chargeAmount,4499900);
 let settlement=await h.post(base+'/settlements',{...command(preview.revision),sourceHash:preview.sourceHash,kind:'VOLUNTARY_TERMINATION'},h.finance);
 settlement=await h.post(base+'/settlements/'+settlement.id+'/review',command(settlement.revision),h.reviewer);
 settlement=await h.post(base.replace('/admin/','/customer/')+'/settlements/'+settlement.id+'/confirm',{...command(settlement.revision),sourceHash:settlement.sourceHash},customer);
 settlement=await h.post(base+'/settlements/'+settlement.id+'/execute',{...command(settlement.revision),sourceHash:settlement.sourceHash},h.finance);assert.equal(settlement.status,'EXECUTED');
 const charge=settlement.chargeBillId&&await db.bill.findUniqueOrThrow({where:{id:settlement.chargeBillId}});
 if(charge&&charge.status!=='PAID'){
  if(charge.status==='DRAFT')await h.post('/admin/bills/'+charge.id+'/review',{decision:'APPROVED',note:'已三方生效并确认终局补偿'},h.reviewer);
  if(['DRAFT','REVIEWED'].includes(charge.status))await h.post('/admin/bills/'+charge.id+'/publish',{},h.finance);
  const billing=new BillingService(db,h.payment),payment=await billing.pay(await db.customer.findUniqueOrThrow({where:{id:customer.id}}),charge.id,randomUUID());h.payment.capture(payment.paymentId);await billing.settle(payment.paymentId,{...await h.payment.query(payment.paymentId),succeededAt:new Date().toISOString()});
 }
 for(const obligation of await db.refundObligation.findMany({where:{orderId:order.id,sourceKind:'SUBSCRIPTION_DEPOSIT'}})){
  const refund=await h.post('/admin/refunds',{paymentId:obligation.paymentId,obligationId:obligation.id,amount:obligation.amount,reason:'按双方确认全约结算原路退款',idempotencyKey:randomUUID()},h.finance);await h.post('/admin/refunds/'+refund.id+'/approve',{},h.reviewer);
 }
 const finance=await h.get(base+'/finance',h.finance);await h.post(base+'/finance/recheck',command(finance.revision),h.finance);
 assert.equal((await db.order.findUniqueOrThrow({where:{id:order.id}})).status,'COMPLETED');assert.ok((await db.luxurySubscription.findUniqueOrThrow({where:{orderId:order.id}})).closedAt);
 assert.equal(await db.vehicleReceiptEvent.count({where:{orderId:order.id}}),delivered?1:0);assert.equal(h.externalCalls+h.esignCalls+h.identityCalls,0);
}

test('signed annual contract cancels its unstarted first segment then ends through actual three-party 06 and finance without a fictitious receipt',{skip:process.env.NODE_ENV!=='test'},async t=>{
 t.mock.timers.enable({apis:['Date'],now:new Date('2026-12-03T10:00:00+08:00')});
 await segmentedJourney(t.mock.timers,undefined,async(h,order,customer)=>endAnnual(h,order,customer,false));
});
test('a returned and paused annual segment ends through the three-party 06 document with its actual service facts',{skip:process.env.NODE_ENV!=='test'},async t=>{
 t.mock.timers.enable({apis:['Date'],now:new Date('2026-12-03T10:00:00+08:00')});
 await segmentedJourney(t.mock.timers,async(h,order,customer)=>{
  t.mock.timers.setTime(Date.parse('2026-12-15T10:00:00+08:00'));const db=h.db;
  await db.eSignAccount.update({where:{customerId:customer.id},data:{checkedAt:new Date(),certCheckedAt:new Date()}});await db.adminSession.updateMany({where:{adminId:{in:[h.maker.id,h.reviewer.id,h.finance.id]}},data:{expiresAt:new Date(Date.now()+370*86400000)}});
  const proof=await h.proof(h.maker,'handover',true),controller=new WorkflowsController(db,{} as any,{} as any),ctx={admin:await db.adminUser.findUniqueOrThrow({where:{id:h.maker.id}})},current=()=>db.order.findUniqueOrThrow({where:{id:order.id}});
  const draft=await controller.handover({orderId:order.id,type:'RETURN',segmentReturnReason:'CUSTOMER_VOLUNTARY',actualAt:new Date().toISOString(),readingKm:551,fileIds:[proof.id],checklist:[{label:'conditionChecklist',value:'先真实归还暂停'}],...command((await current()).revision)},ctx),published:any=await controller.publishHandover(draft.id,ctx,command(draft.revision));
  await new FilesController(db).customerRead(proof.id,{customer:{id:customer.id}},{setHeader:()=>{},send:()=>{}});
  await controller.confirmHandover(published.id,{...command(published.revision),manifestHash:published.manifestHash,readFileIds:[proof.id],fileIds:[],documentId:published.onlineRecordSnapshot.documentId,termsVersion:published.onlineRecordSnapshot.termsVersion,termsHash:published.onlineRecordSnapshot.termsHash,termsAccepted:true},{customer:{id:customer.id}});
  await h.post('/admin/handovers/'+published.id+'/received',{...command(),receivedAt:new Date().toISOString(),readingKm:551,storageLocation:'合成正常暂停库位',evidenceFileIds:[proof.id],handoverRevision:published.revision,manifestHash:published.manifestHash});await controller.complete(published.id,ctx,command(published.revision));
  for(const p of await db.usagePeriod.findMany({where:{orderId:order.id,status:{notIn:['SETTLED','CANCELLED']}}}))await h.post('/admin/usage-periods/'+p.id+'/settle',command(p.revision),h.finance);
  for(const obligation of await db.refundObligation.findMany({where:{orderId:order.id,sourceKind:'SEGMENT_REDUCTION'}})){const refund=await h.post('/admin/refunds',{paymentId:obligation.paymentId,obligationId:obligation.id,amount:obligation.amount,reason:'已暂停的未开始月份原路退款',idempotencyKey:randomUUID()},h.finance);await h.post('/admin/refunds/'+refund.id+'/approve',{},h.reviewer);}
  await endAnnual(h,await current(),customer,true);
 });
});
