import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import PDFDocument from 'pdfkit';
import {segmentedJourney} from './segmented-lifecycle-journey';
import {command} from './seven-module-journey-fixtures';
import {v31FixtureContent} from './v31-cooperation-fixture';
import {finishVirtualTask} from './v31-virtual-fixture';
import {prepareElectronicDocument} from '../src/electronic-documents/prepare';
import {ContractPdfArtifactWriterService} from '../src/contract/contract-pdf-artifact-writer.service';
import {WorkflowsController} from '../src/operations/workflows';
import {FilesController} from '../src/files/files';
import {BillingService} from '../src/billing/billing';

async function endAnnual(h:any,order:any,customer:any,delivered:boolean){
 const db=h.db,initial=await db.electronicSigningTask.findFirstOrThrow({where:{orderId:order.id,kind:'SUBSCRIPTION'}}),ownerIds=[initial.ownerId,initial.platformSubjectId];
 await db.ownerSeal.updateMany({where:{ownerId:{in:ownerIds}},data:{checkedAt:new Date()}});
 await db.ownerESignAccount.updateMany({where:{ownerId:{in:ownerIds}},data:{checkedAt:new Date(),certCheckedAt:new Date(),certValidUntil:new Date(Date.now()+370*86400000)}});
 await db.eSignAccount.update({where:{customerId:customer.id},data:{checkedAt:new Date(),certCheckedAt:new Date()}});
 await db.adminSession.updateMany({where:{adminId:{in:[h.maker.id,h.reviewer.id,h.finance.id]}},data:{expiresAt:new Date(Date.now()+370*86400000)}});
 const annualBefore=await h.get('/customer/luxury/subscriptions/'+order.id,customer);
 if(!delivered){
  const part=annualBefore.currentSegment;
  const requested=await h.post('/customer/luxury/subscriptions/'+order.id+'/segments/'+part.id+'/cancel',{...command(part.revision),reason:'整体取消用车，先取消尚未交付预约'},customer);
  await h.post('/admin/luxury/subscriptions/'+order.id+'/segments/'+part.id+'/cancel',{...command(requested.segments.find((s:any)=>s.id===part.id).revision),reason:'未发生额外实际成本，经核验取消该次启用',costAmount:0,evidenceFileIds:[]});
  assert.equal(await db.handover.count({where:{orderId:order.id}}),0);assert.equal((await db.order.findUniqueOrThrow({where:{id:order.id}})).serviceAnchor,null);
 }
 const templateType='ELECTRONIC_V31_EARLY_TERMINATION';
 await db.legalDocument.create({data:{type:templateType,version:((await db.legalDocument.aggregate({where:{type:templateType},_max:{version:true}}))._max.version??0)+1,title:'本地合成分段订阅提前终止',content:v31FixtureContent('06'),status:'PUBLISHED',confirmedBy:h.reviewer.id,confirmedAt:new Date(),publishedAt:new Date()}});
 const source=await h.get('/admin/orders/'+order.id+'/termination'),proof=await h.proof(h.maker);
 const input={...command(source.orderRevision),sourceHash:source.sourceHash,reasonKind:'PERSONAL',reason:'双方确认提前终止全部剩余年度资格',plannedReturnAt:new Date(Date.now()+86400000).toISOString(),returnPlace:'本单约定交接点',evidenceFileIds:[proof.id]};
 const proposed=await h.post('/admin/orders/'+order.id+'/termination',input),reviewed=await h.post('/admin/terminations/'+proposed.id+'/review',{...command(proposed.revision),decision:'VERIFIED',note:'核对本单年度合同及真实交还事实'},h.reviewer),confirmed=await h.post('/customer/terminations/'+proposed.id+'/confirm',{...command(reviewed.revision),proposalHash:proposed.proposalHash,accepted:true},customer);
 const text:string[]=[],original=PDFDocument.prototype.text,previousFontFace=process.env.CONTRACT_CJK_FONT_FACE,previousBoldPath=process.env.CONTRACT_CJK_BOLD_FONT_PATH,previousBoldFace=process.env.CONTRACT_CJK_BOLD_FONT_FACE;let prepared:any;
 process.env.CONTRACT_CJK_FONT_FACE='MicrosoftYaHei';
 process.env.CONTRACT_CJK_BOLD_FONT_PATH='C:/Windows/Fonts/msyhbd.ttc';process.env.CONTRACT_CJK_BOLD_FONT_FACE='MicrosoftYaHei-Bold';
 PDFDocument.prototype.text=function(value:any,...args:any[]){text.push(String(value));return(original as any).call(this,value,...args);};
 try{prepared=await db.serial((tx:any)=>prepareElectronicDocument(tx,{kind:'EARLY_TERMINATION',resourceId:proposed.id,...command(confirmed.revision)},h.reviewer.id,new ContractPdfArtifactWriterService(db),{fontPath:'C:/Windows/Fonts/msyh.ttc'}));}finally{PDFDocument.prototype.text=original;if(previousFontFace===undefined)delete process.env.CONTRACT_CJK_FONT_FACE;else process.env.CONTRACT_CJK_FONT_FACE=previousFontFace;if(previousBoldPath===undefined)delete process.env.CONTRACT_CJK_BOLD_FONT_PATH;else process.env.CONTRACT_CJK_BOLD_FONT_PATH=previousBoldPath;if(previousBoldFace===undefined)delete process.env.CONTRACT_CJK_BOLD_FONT_FACE;else process.env.CONTRACT_CJK_BOLD_FONT_FACE=previousBoldFace;}
 const rendered=text.join('').replace(/\s/g,''),task=await db.electronicSigningTask.findUniqueOrThrow({where:{id:prepared.taskId},include:{parties:true}});
 assert.match(rendered,/年度资格/);assert.match(rendered,delivered?/实际归还/:/尚无实际交车/);assert.doesNotMatch(rendered,/原服务日号|undefined/);
 const archive=await db.archiveVersion.findUniqueOrThrow({where:{id:task.archiveVersionId}}),frozen=archive.scopeSnapshot.v31Sources.snapshot.segmentedSubscription;
 assert.equal(frozen.contractEffectiveAt,(await db.luxurySubscription.findUniqueOrThrow({where:{orderId:order.id}})).contractEffectiveAt.toISOString());
 assert.equal(frozen.segments.filter((s:any)=>s.actualDeliveryAt).length,delivered?1:0);assert.equal(task.parties.length,3);assert.ok(task.parties.every((p:any)=>p.mode==='MANUAL'));
 const actors=[{kind:'CUSTOMER',id:customer.id}];for(const ownerId of ownerIds){const owner=await db.ownerESignAccount.findUniqueOrThrow({where:{ownerId}});actors.push({kind:'OWNER',id:owner.managerCustomerId,ownerId} as any);}
 await finishVirtualTask(h,task,actors);
 const legal=await h.get('/admin/orders/'+order.id+'/termination');assert.ok(legal.case.effectiveAt);assert.ok(legal.case.archivedAt);assert.equal(legal.case.sourceHash,source.sourceHash);assert.equal(!!legal.custody,delivered);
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
