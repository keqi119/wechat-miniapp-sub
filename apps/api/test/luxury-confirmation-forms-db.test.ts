import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdirSync,writeFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {randomUUID} from 'node:crypto';
import {projectRoot} from '../src/common/config';
import {canonicalHash} from '../src/customers/types';
import {cash} from '../src/luxury-subscription/confirmation-model';
import {runScenarioJourney} from './luxury-scenario-fulfillment-fixture';
import {segmentedJourney} from './segmented-lifecycle-journey';
import {command} from './seven-module-journey-fixtures';
import {WorkflowsController} from '../src/operations/workflows';
import {FilesController} from '../src/files/files';
const samples=resolve(projectRoot,process.env.CONFIRMATION_SAMPLE_DIR||'.runtime/legal-v04-autofill-20261203/samples');
const route=(id:string)=>'/admin/luxury/subscriptions/'+id+'/confirmation-forms';
async function stamp(h:any,orderId:string){return canonicalHash(await Promise.all(['order','luxurySubscription','luxuryServiceSegment','luxuryScenarioBooking','usagePeriod','contract','bill','handover','luxurySubscriptionSettlement','luxuryCustomerChargeClaim','depositApplication'].map(k=>h.db[k].findMany({where:k==='order'?{id:orderId}:{orderId},orderBy:{id:'asc'}})).concat(['storedFile','auditLog','notification'].map(k=>h.db[k].count()))));}
async function download(h:any,path:string,view:any,form:any,name:string,who=h.maker){const r=await fetch(h.base+'/api'+path+'/'+encodeURIComponent(form.id)+'/pdf?expectedSourceHash='+view.sourceHash,{headers:who.headers});assert.equal(r.status,200,await(r.status===200?Promise.resolve(''):r.text()));assert.match(r.headers.get('content-type')!,/application\/pdf/);assert.match(r.headers.get('cache-control')!,/no-store/);const bytes=Buffer.from(await r.arrayBuffer());assert.equal(bytes.subarray(0,4).toString(),'%PDF');mkdirSync(samples,{recursive:true});writeFileSync(resolve(samples,name+'.pdf'),bytes);}
test('V04 real scene and handover/period records auto-fill exact price, preserve RBAC and export with zero writes',{skip:process.env.NODE_ENV!=='test'},async t=>{
 await runScenarioJourney(t,'RESTORE_MAINCAR',async({h,db,order,booking})=>{
  await db.adminSession.updateMany({where:{adminId:{in:[h.finance.id,h.support.id,h.field.id]}},data:{expiresAt:new Date(Date.now()+86400000)}});
  const path=route(order.id),before=await stamp(h,order.id),view=await h.get(path),repeat=await h.get(path);assert.equal(view.sourceHash,repeat.sourceHash);
  const q=(await db.luxuryScenarioBooking.findUniqueOrThrow({where:{id:booking.id},include:{confirmedOutboundQuote:true}})).confirmedOutboundQuote.snapshot;
  const f=view.forms.find((f:any)=>f.id==='scene:'+booking.id);assert.ok(f);
  const upgrade=f.rows.find((r:any)=>r.key==='upgrade');assert.equal(upgrade.state,'AVAILABLE');for(const amount of [q.mainMonthlyFen,q.sceneMonthlyFen,q.price.dailyUpgradeFen,q.price.upgradeFen])assert.ok(upgrade.value.includes(cash(amount)),cash(amount));
  const fees=f.rows.find((r:any)=>r.key==='fees');for(const amount of [q.price.serviceFeeFen,q.price.transportFen,q.price.totalFen])assert.ok(fees.value.includes(cash(amount)));
  assert.match(f.rows.find((r:any)=>r.key==='dates').value,/完整24小时数：3/);
  assert.match(f.rows.find((r:any)=>r.key==='actual').value,/换车交回/);assert.match(f.rows.find((r:any)=>r.key==='actual').value,/换车交付/);assert.doesNotMatch(JSON.stringify(view),/\[object Object\]/);
  assert.match(f.rows.find((r:any)=>r.key==='restoration').value,/fixture.gov.cn/);assert.equal(f.rows.find((r:any)=>r.key==='restoration').state,'AVAILABLE');
  const financial=await h.get(path,h.finance);assert.notEqual(financial.sourceHash,view.sourceHash);assert.ok(!financial.forms[0].rows.find((r:any)=>r.key==='customer').value.includes(order.finalPlanSnapshot.customerProfileSnapshot?.mobile||'NOT-PRESENT'));
  for(const who of [h.support,h.field])assert.equal((await h.raw(path,undefined,who)).status,403);
  assert.equal((await h.raw(path+'/segment:foreign/pdf?expectedSourceHash='+view.sourceHash)).status,404);
  assert.equal((await h.raw(path+'/transaction/pdf?expectedSourceHash='+view.sourceHash,undefined,h.finance)).status,409,'role changes invalidate PDF version');
  for(const type of ['TRANSACTION','SEGMENT','SCENE','SETTLEMENT']){const form=view.forms.find((f:any)=>f.type===type);assert.ok(form);await download(h,path,view,form,type.toLowerCase());}
  assert.equal(await stamp(h,order.id),before,'GET and PDF must not mutate files, audit, notifications, money or business state');
  await db.order.update({where:{id:order.id},data:{revision:{increment:1}}});assert.equal((await h.raw(path+'/transaction/pdf?expectedSourceHash='+view.sourceHash)).status,409);
  writeFileSync(resolve(samples,'scene-view.json'),JSON.stringify(view,null,2));assert.equal(h.externalCalls,0);
 },'CUSTOMER_SCENE',false,3,true,false,{commercialV2:true});
});
test('V04 pre-effective transaction, accident offline bill, monthly and maturity settlement show real records',{skip:process.env.NODE_ENV!=='test'},async t=>{
 t.mock.timers.enable({apis:['Date'],now:new Date('2026-12-03T10:00:00+08:00')});
 await segmentedJourney(t.mock.timers,async(h,order,customer)=>{
  t.mock.timers.setTime(Date.parse('2026-12-15T10:00:00+08:00'));
  await h.db.eSignAccount.update({where:{customerId:customer.id},data:{checkedAt:new Date(),certCheckedAt:new Date()}});
  await h.db.adminSession.updateMany({where:{adminId:{in:[h.maker.id,h.reviewer.id,h.finance.id]}},data:{expiresAt:new Date(Date.now()+370*86400000)}});
  const service=await h.post('/customer/services',{type:'accident',orderId:order.id,location:'合成事故位置',description:'线下事故核定合成测试',mobile:'13800000000',fileIds:[],idempotencyKey:randomUUID()},customer),proof=await h.proof(h.maker),claimRoot='/admin/luxury/subscriptions/'+order.id+'/customer-charges',claims=await h.get(claimRoot);
  let claim=await h.post(claimRoot,{...command(claims.revision),kind:'ACCIDENT',serviceRequestId:service.id,vehicleId:order.vehicleId,assignmentId:order.currentAssignmentId,accidentAt:new Date().toISOString(),loss:'REPAIRABLE',assessmentAmount:1000000,responsible:true,sameLossRecoveredAmount:100000,sameLossRecoveryBasis:'同项折旧损失理赔已收',assessmentReference:'合成定损报告',evidenceFileIds:[proof.id],note:'事故线下核定',offlineHandling:{status:'CONFIRMED',handledAt:new Date().toISOString(),note:'线下核对责任、定损及同项理赔',evidenceFileIds:[proof.id]}});
  claim=await h.post(claimRoot+'/'+claim.id+'/review',command(claim.revision),h.reviewer);claim=await h.post(claimRoot+'/'+claim.id+'/execute',command(claim.revision),h.finance);
  const photo=await h.proof(h.maker,'handover',true),ctx={admin:await h.db.adminUser.findUniqueOrThrow({where:{id:h.maker.id}})},controller=new WorkflowsController(h.db,{} as any,{} as any),current=await h.db.order.findUniqueOrThrow({where:{id:order.id}});
  const draft:any=await controller.handover({orderId:order.id,type:'RETURN',segmentReturnReason:'CUSTOMER_VOLUNTARY',actualAt:new Date().toISOString(),readingKm:601,fileIds:[photo.id],checklist:[{label:'conditionChecklist',value:'合成车况无新增损伤'},{label:'actualTimeAndPlace',value:'合成库位'},{label:'batteryLevel',value:'50%'}],...command(current.revision)},ctx),published:any=await controller.publishHandover(draft.id,ctx,command(draft.revision));
  await new FilesController(h.db).customerRead(photo.id,{customer:{id:customer.id}},{setHeader:()=>{},send:()=>{}});
  await controller.confirmHandover(published.id,{...command(published.revision),manifestHash:published.manifestHash,readFileIds:[photo.id],fileIds:[],documentId:published.onlineRecordSnapshot.documentId,termsVersion:published.onlineRecordSnapshot.termsVersion,termsHash:published.onlineRecordSnapshot.termsHash,termsAccepted:true},{customer:{id:customer.id}});
  await h.post('/admin/handovers/'+published.id+'/received',{...command(),receivedAt:new Date().toISOString(),readingKm:601,storageLocation:'合成测试库位',evidenceFileIds:[photo.id],handoverRevision:published.revision,manifestHash:published.manifestHash});await controller.complete(published.id,ctx,command(published.revision));
  const period=await h.db.usagePeriod.findFirstOrThrow({where:{orderId:order.id,status:{not:'CANCELLED'}}});await h.post('/admin/usage-periods/'+period.id+'/settle',command(period.revision),h.finance);
  for(const o of await h.db.refundObligation.findMany({where:{orderId:order.id,sourceKind:'SEGMENT_REDUCTION'}})){const refund=await h.post('/admin/refunds',{paymentId:o.paymentId,obligationId:o.id,amount:o.amount,reason:'合成未使用月退款',idempotencyKey:randomUUID()},h.finance);await h.post('/admin/refunds/'+refund.id+'/approve',{},h.reviewer);}
  const annual=await h.db.luxurySubscription.findUniqueOrThrow({where:{orderId:order.id}});t.mock.timers.setTime(+annual.validUntil+86400000);
  const base='/admin/luxury/subscriptions/'+order.id,preview=await h.post(base+'/settlement-preview',{kind:'MATURITY'},h.finance);assert.deepEqual(preview.blockers,[]);
  let settled=await h.post(base+'/settlements',{...command(preview.revision),sourceHash:preview.sourceHash,kind:'MATURITY'},h.finance);
  const proposed=await h.get(route(order.id)),proposalForm=proposed.forms.find((f:any)=>f.id==='settlement:'+settled.id);for(const key of ['rent','termination']){const r=proposalForm.rows.find((r:any)=>r.key===key);assert.equal(r.state,'MISSING');assert.match(r.value,/拟计/);assert.doesNotMatch(r.value,/新增应收|严重违约核定/);}await download(h,route(order.id),proposed,proposalForm,'final-maturity-proposed');
  settled=await h.post(base+'/settlements/'+settled.id+'/review',command(settled.revision),h.reviewer);
  const reviewed=await h.get(route(order.id)),reviewForm=reviewed.forms.find((f:any)=>f.id==='settlement:'+settled.id);for(const key of ['rent','termination']){const r=reviewForm.rows.find((r:any)=>r.key===key);assert.equal(r.state,'AVAILABLE');assert.match(r.value,/已复核，待执行/);}await download(h,route(order.id),reviewed,reviewForm,'final-maturity-reviewed');
  settled=await h.post(base+'/settlements/'+settled.id+'/execute',{...command(settled.revision),sourceHash:settled.sourceHash},h.finance);
  const before=await stamp(h,order.id),view=await h.get(route(order.id)),monthly=view.forms.find((f:any)=>f.id==='monthly:'+period.id),final=view.forms.find((f:any)=>f.id==='settlement:'+settled.id);
  assert.match(monthly.rows.find((r:any)=>r.key==='mileage').value,/已核定费用：0.00/);assert.ok(final.rows.find((r:any)=>r.key==='deposit').value.includes(cash(preview.amounts.depositAppliedAmount)));
  for(const key of ['rent','termination'])assert.match(final.rows.find((r:any)=>r.key===key).value,/已执行（独立复核后）/);
  const accident=final.rows.find((r:any)=>r.key==='accident');for(const value of ['10,000.00','3,000.00','1,000.00','2,000.00',claim.billId,'线下核对责任'])assert.ok(accident.value.includes(value),value);assert.equal((await h.db.luxuryCustomerChargeClaim.findUniqueOrThrow({where:{id:claim.id}})).customerDecision,null);
  assert.match(view.forms.find((f:any)=>f.type==='SEGMENT').rows.find((r:any)=>r.key==='inspection').value,/合成车况无新增损伤/);
  assert.equal(final.rows.find((r:any)=>r.key==='opinions').state,'MISSING','automatic expiry cannot invent customer confirmation');
  await download(h,route(order.id),view,final,'final-maturity');await download(h,route(order.id),view,monthly,'monthly-settled');assert.equal(await stamp(h,order.id),before);
 },undefined,{commercialV2:true,useDefaultContactAddress:true,beforeActivation:async(h,order)=>{
  assert.equal(await h.db.luxurySubscription.count({where:{orderId:order.id}}),0);const before=await stamp(h,order.id),v=await h.get(route(order.id));assert.equal(v.forms[0].rows.find((r:any)=>r.key==='effective').state,'MISSING');assert.equal(v.forms.find((f:any)=>f.type==='SEGMENT').id,'segment:missing');
  const frozen=(await h.db.order.findUniqueOrThrow({where:{id:order.id}})).finalPlanSnapshot,mobile=frozen.customerProfileSnapshot.mobile;assert.ok(mobile);assert.ok(frozen.commercialTerms.customerAddress.includes(mobile),'real commercial default embeds the frozen phone');assert.ok(JSON.stringify(v).includes(mobile),'authorized operations view retains full source');
  const financial=await h.get(route(order.id),h.finance);assert.ok(!JSON.stringify(financial).includes(mobile),'no full phone may survive in any finance response string');assert.match(financial.forms[0].rows.find((r:any)=>r.key==='customer').value,/已脱敏/);assert.notEqual(financial.sourceHash,v.sourceHash);
  await download(h,route(order.id),v,v.forms[0],'transaction-pre-effective');await download(h,route(order.id),financial,financial.forms[0],'transaction-finance-masked',h.finance);assert.equal(await stamp(h,order.id),before);
 }});
});
test('retained V1 order cannot acquire V04 report wording',{skip:process.env.NODE_ENV!=='test'},async t=>{
 t.mock.timers.enable({apis:['Date'],now:new Date('2026-12-03T10:00:00+08:00')});
 await segmentedJourney(t.mock.timers,undefined,async(h,order)=>{const result=await h.raw(route(order.id));assert.equal(result.status,409);assert.equal(result.data.error.code,'CONFIRMATION_PRODUCT_UNSUPPORTED');});
});
