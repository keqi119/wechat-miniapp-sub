import assert from 'node:assert/strict';
import {paidOrder} from './direct-pay-cases';
import {command} from './seven-module-journey-fixtures';
import {FilesController} from '../src/files/files';
export async function startDirect(clock:any,h:any,c:any,input:any,options:{
  testInsuranceAtActivation?:boolean;
  revise?:(ctx:any)=>Promise<any>;
  beforeStart?:(ctx:any)=>Promise<void>;
 }={}){
 const {id,root,customer}=await paidOrder(h,c,input);
 const where={orderId:id},tasks=await h.db.fieldHandoverTask.findMany({where});
 assert.equal(tasks.length,1,'automatic pending assignment');
 const [task]=tasks;
 assert.equal(task.status,'AWAITING_ASSIGNMENT');
 assert.equal(task.assigneeId,null);
 assert.equal((await h.get(root)).delivery.taskId,task.id);
 const field=await h.staff('FIELD','交车'),other=await h.staff('FIELD','其他现场');
 const fieldUrl='/admin/field-tasks/'+task.id,assignUrl='/admin/handover-tasks/'+task.id+'/assign';
 await h.reject(fieldUrl,undefined,field);
 const assign={...command(task.version),assigneeId:field.id,note:'合成任务，核对档期与交车读数'};
 await h.reject(assignUrl,assign,h.finance);
 await h.reject(assignUrl,{...assign,assigneeId:h.reviewer.id},h.maker);
 const assigned=await h.post(assignUrl,assign);
 assert.equal(assigned.status,'ASSIGNED');
 assert.deepEqual(assigned,await h.post(assignUrl,assign));
 await h.reject(assignUrl,{...assign,...command(0),assigneeId:other.id},h.reviewer);
 await h.reject(fieldUrl,undefined,other);
 assert.equal((await h.get(customer,c)).phase,'HANDOVER');
 const details=await h.get(fieldUrl,field);
 assert.equal(details.orderId,id);
 assert.equal(details.canEdit,true);
 const actualAt=new Date(input.requestedStartDate+'T10:07:10+08:00');
 const expiresAt=new Date(+actualAt+86400000);
 await h.db.adminSession.updateMany({where:{adminId:{in:[h.maker.id,h.reviewer.id,field.id]}},data:{expiresAt}});
 await h.db.customerSession.updateMany({where:{customerId:c.id},data:{expiresAt}});
 clock.setTime(+actualAt+2000);
 const kind='ONLINE_HANDOVER_TERMS';
 const terms=await h.db.legalDocument.create({data:{type:kind,version:((await h.db.legalDocument.aggregate({where:{type:kind},_max:{version:true}}))._max.version||0)+1,title:'合成交接约定',content:'合成电子交接确认',status:'PUBLISHED',confirmedBy:h.reviewer.id,confirmedAt:new Date(),publishedAt:new Date()}});
 const {readDeliveryBusinessReady}=await import('../src/orders/business-gates');
 const check=async()=>readDeliveryBusinessReady(h.db,id,actualAt);
 const gate=await check();
 assert.ok(gate.blockers.some(b=>b.code==='ELECTRONIC_IDENTITY_REQUIRED'));
 // A stale real-name result should be re-queried on the same customer, never
 // marked fresh by the workflow. No synthetic channel call may escape.
 const {CustomerESignOnboardingService}=await import('../src/esign/customer-esign-onboarding.service');
 const account=h.app.get(CustomerESignOnboardingService);
 let queries=0;
 account.refresh=async(customerId:string,identityOnly:boolean)=>{
   assert.equal(customerId,c.id);assert.equal(identityOnly,true);
   if(++queries===1)throw new Error('synthetic temporary identity service outage');
   await h.db.eSignAccount.update({where:{customerId},data:{checkedAt:new Date()}});
 };
 const photo=await h.post(fieldUrl+'/files',h.form({version:details.version},'handover',true),field);
 const draft={actualAt:actualAt.toISOString(),readingKm:501,batteryPercent:65,place:'上海',accessories:'钥匙一把',condition:'核对正常',openItems:'无',resolutionPlan:'无',fileIds:[photo.id]};
 const publishedUrl=fieldUrl+'/publish';
 await h.reject(publishedUrl,{version:photo.task.version,checked:true,idempotencyKey:command().idempotencyKey},field);
 const saved=await h.post(fieldUrl+'/draft',{version:photo.task.version,draft},field);
 const publish={version:saved.version,checked:true,idempotencyKey:command().idempotencyKey};
 await h.reject(publishedUrl,publish,field,'MAINCAR_IDENTITY_REFRESH_PENDING');
 assert.equal(await h.db.handover.count({where}),0);
 const htask=await h.post(publishedUrl,publish,field);
 assert.equal(queries,2);
 const first=htask.handover;
 assert.equal(first.status,'PUBLISHED');
 assert.equal((await h.post(publishedUrl,publish,field)).handover.id,first.id);
 const facts=options.revise?await options.revise({id,root,customer,task,field,fieldUrl,draft,publishedUrl,first}):first;
 const info=await h.get(customer,c);
 assert.equal(info.phase,'CONFIRM_HANDOVER');
 assert.equal(info.delivery.handoverId,facts.id);
 const acceptUrl='/customer/handovers/'+facts.id;
 const form=await h.get(acceptUrl,c);
 assert.equal(form.actualAt,draft.actualAt);
 const completeUrl='/admin/handovers/'+facts.id+'/complete';
 await h.reject(completeUrl,command(facts.revision),h.maker);
 const ok={...command(facts.revision),manifestHash:facts.manifestHash,readFileIds:[photo.id],fileIds:[],documentId:terms.id,termsVersion:form.onlineRecord.termsVersion,termsHash:form.onlineRecord.termsHash,termsAccepted:true};
 await h.reject(acceptUrl+'/confirm',ok,c);
 await new FilesController(h.db).customerRead(photo.id,{customer:{id:c.id}},{setHeader:()=>{},send:()=>{}});
 const confirmed=await h.post(acceptUrl+'/confirm',ok,c);
 if(options.beforeStart){
  assert.deepEqual(await h.post(acceptUrl+'/confirm',ok,c),confirmed);
  await options.beforeStart({id,root,customer,task,field,fieldUrl,draft,completeUrl,facts,confirmed,actualAt});
 }
 const ready=await h.get(root);
 assert.equal(ready.phase,'CONFIRM_START');
 assert.equal(ready.delivery.actualAt,draft.actualAt);
 if(options.testInsuranceAtActivation){
  assert.equal(ready.delivery.canStart,true);
  assert.ok(ready.delivery.customerConfirmedAt);
 }
 assert.equal(await h.db.usageAccount.count({where}),0);
 clock.setTime(+actualAt+20*60000);
 const go=command(facts.revision);
 await h.reject(completeUrl,go,field);
 if(options.testInsuranceAtActivation){
  const policy=await h.db.insurancePolicyVersion.findFirstOrThrow({where:{vehicleIds:{has:task.vehicleId},status:'APPROVED'}});
  const fullEnd=new Date(+actualAt+720*3600000);
  await h.db.insurancePolicyVersion.update({where:{id:policy.id},data:{endAt:new Date(+fullEnd-1000)}});
  const waiting=await h.get(root);
  assert.equal(waiting.phase,'EXCEPTION','实交起保不足一秒时不能提示运营可起租');
  assert.match(waiting.issue,/10:07:09.*10:07:10/);
  const privateView=await h.get(customer,c);
  assert.equal(privateView.phase,'EXCEPTION');
  assert.doesNotMatch(privateView.issue,/10:07:09|保单|单号|退款|押金/);
  const blocked=await h.raw(completeUrl,go);
  assert.equal(blocked.status,409);
  assert.match(blocked.data.error.message,/保险|商业险|交强险/);
  assert.match(blocked.data.error.message,/10:07:09.*10:07:10/);
  assert.doesNotMatch(blocked.data.error.message,/退款|押金|支付/);
  assert.equal(await h.db.usageAccount.count({where}),0);
  assert.equal(await h.db.vehicleAssignment.count({where}),0);
  await h.db.insurancePolicyVersion.update({where:{id:policy.id},data:{endAt:fullEnd}});
 }
 if(options.testInsuranceAtActivation){
  const recovered=await h.get(root);
  assert.equal(recovered.phase,'CONFIRM_START');assert.equal(recovered.delivery.canStart,true);
 }
 const complete=await h.post(completeUrl,go);
 assert.deepEqual(await h.post(completeUrl,go),complete);
 assert.equal((await h.get(customer,c)).phase,'ACTIVE');
 assert.equal((await h.get(root)).phase,'ACTIVE');
 const receipt=await h.db.mainCarCheckout.findUniqueOrThrow({where:{id}});
 assert.equal(+receipt.handoverAt,+actualAt);
 assert.equal(+receipt.activatedAt,Date.now());
 assert.equal((await h.get(root)).activeSince,draft.actualAt);
 assert.equal((await h.get(customer,c)).confirmedAt,new Date().toISOString());
 assert.equal(await h.db.usageAccount.count({where}),1);
 assert.equal(await h.db.usagePeriod.count({where}),3);
 assert.equal(await h.db.vehicleAssignment.count({where:{...where,startAt:actualAt,startReadingKm:501}}),1);
 assert.equal(await h.db.luxuryServiceSegment.count({where:{...where,actualDeliveryAt:actualAt,status:'ACTIVE'}}),1);
 assert.equal(await h.db.fieldHandoverTask.count({where:{...where,status:'COMPLETED'}}),1);
 assert.equal(queries,2);
 assert.equal(h.externalCalls,0);
 return {id,actualAt};
}
