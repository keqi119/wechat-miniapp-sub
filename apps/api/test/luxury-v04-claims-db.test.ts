import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {segmentedJourney} from './segmented-lifecycle-journey';
import {command} from './seven-module-journey-fixtures';
import {BillingService} from '../src/billing/billing';
import {FilesController} from '../src/files/files';
import {responsibilityLegalSource} from '../src/luxury-subscription/responsibility-source';
import {WorkflowsController} from '../src/operations/workflows';
test('V04 accident is settled offline then independently reviewed, billed and paid without online customer consent',{skip:process.env.NODE_ENV!=='test'},async t=>{
 t.mock.timers.enable({apis:['Date'],now:new Date('2026-12-03T10:00:00+08:00')});
 await segmentedJourney(t.mock.timers,async(h,order,customer,vehicle)=>{
  await h.db.adminSession.updateMany({where:{adminId:{in:[h.maker.id,h.reviewer.id,h.finance.id,h.samePersonAlias.id]}},data:{expiresAt:new Date(Date.now()+370*86400000)}});
  const service=await h.post('/customer/services',{type:'accident',orderId:order.id,location:'合成事故位置',description:'合成有责事故，线下核定',mobile:'13800000000',fileIds:[],idempotencyKey:randomUUID()},customer),proof=await h.proof(h.maker);
  const root='/admin/luxury/subscriptions/'+order.id,source=await h.get(root+'/customer-charges',h.maker),input={...command(source.revision),kind:'ACCIDENT',serviceRequestId:service.id,vehicleId:vehicle.id,assignmentId:order.currentAssignmentId,accidentAt:new Date().toISOString(),loss:'REPAIRABLE',assessmentAmount:1000000,responsible:true,sameLossRecoveredAmount:100000,sameLossRecoveryBasis:'同项折旧理赔已到账',assessmentReference:'SYNTHETIC-ASSESSMENT-'+service.id,evidenceFileIds:[proof.id],note:'可修复有责事故，正常磨损不计，未重复维修理赔',offlineHandling:{status:'CONFIRMED',handledAt:new Date().toISOString(),note:'线下已核对事故责任、定损及同项赔款',evidenceFileIds:[proof.id]}};
  await h.reject(root+'/customer-charges',{...input,offlineHandling:undefined},h.maker,'ACCIDENT_OFFLINE_HANDLING_REQUIRED');
  let claim=await h.post(root+'/customer-charges',input,h.maker);assert.equal(claim.amount,200000);assert.equal(claim.status,'PROPOSED');
  await h.reject(root+'/customer-charges',{...input,...command(source.revision),loss:'TOTAL_LOSS'},h.maker,'CUSTOMER_CLAIM_DUPLICATE');
  await h.reject(root+'/customer-charges/'+claim.id+'/execute',command(claim.revision),h.finance,'CLAIM_STATE');
  claim=await h.post(root+'/customer-charges/'+claim.id+'/review',command(claim.revision),h.reviewer);assert.equal(claim.status,'READY');assert.equal(claim.customerDecision,null);
  const customerRoot=root.replace('/admin/','/customer/');const customerView=await h.get(customerRoot+'/customer-charges',customer);assert.equal(customerView.items[0].canRespond,false);
  await h.reject(customerRoot+'/customer-charges/'+claim.id+'/respond',{...command(claim.revision),sourceHash:claim.sourceHash,decision:'ACCEPTED',reason:'不允许新增线上事故确认节点'},customer,'ACCIDENT_HANDLED_OFFLINE');
  const execute=command(claim.revision),done=await h.post(root+'/customer-charges/'+claim.id+'/execute',execute,h.finance);assert.equal(done.status,'EXECUTED');assert.ok(done.billId);assert.deepEqual(await h.post(root+'/customer-charges/'+claim.id+'/execute',execute,h.finance),done);
  const stored=await h.db.luxuryCustomerChargeClaim.findUniqueOrThrow({where:{id:claim.id}});assert.equal(stored.customerDecision,null);assert.equal(stored.customerRespondedAt,null);
  const bill=await h.db.bill.findUniqueOrThrow({where:{id:done.billId}});assert.equal(bill.amount,200000);assert.equal(bill.type,'EXTRA_FEE');assert.equal(bill.status,'PENDING');
  const billing=new BillingService(h.db,h.payment),p=await billing.pay(await h.db.customer.findUniqueOrThrow({where:{id:customer.id}}),bill.id,randomUUID());h.payment.capture(p.paymentId);await billing.settle(p.paymentId,{...await h.payment.query(p.paymentId),succeededAt:new Date().toISOString()});assert.equal((await h.db.bill.findUniqueOrThrow({where:{id:bill.id}})).status,'PAID');
 },undefined,{commercialV2:true});
});
for(const actualCustomerConfirmation of [false,true])test('V04 effective breach custody and independent full settlement, customer return confirmation='+actualCustomerConfirmation,{skip:process.env.NODE_ENV!=='test'},async t=>{
 t.mock.timers.enable({apis:['Date'],now:new Date('2026-12-03T10:00:00+08:00')});
 await segmentedJourney(t.mock.timers,async(h,order,customer)=>{
  t.mock.timers.setTime(Date.parse('2026-12-15T10:00:00+08:00'));
  await h.db.adminSession.updateMany({where:{adminId:{in:[h.maker.id,h.reviewer.id,h.finance.id,h.samePersonAlias.id]}},data:{expiresAt:new Date(Date.now()+370*86400000)}});
  const root='/admin/luxury/subscriptions/'+order.id,customerRoot=root.replace('/admin/','/customer/'),termSource=await h.get('/admin/orders/'+order.id+'/termination'),proof=await h.proof(h.maker),task=await h.db.electronicSigningTask.findFirstOrThrow({where:{orderId:order.id,kind:'SUBSCRIPTION'}}),at=new Date().toISOString();
  const input={...command(termSource.orderRevision),sourceHash:termSource.sourceHash,reason:'违反第十条擅自转租且形成严重损失风险，核验通知后收车',holderId:task.ownerId,senderPersonReference:'synthetic-lessor-authorized-person',senderAuthorityScope:'代表本单出租方发出解除通知',authorityFrom:'2026-12-01T00:00:00+08:00',authorityUntil:'2027-12-01T00:00:00+08:00',authorityEvidenceFileIds:[proof.id],ground:'SERIOUS_BREACH',legalBasis:'第十四条及第十条已约定且经事实核验的严重违约',groundOccurredAt:'2026-12-15T08:00:00+08:00',groundEvidenceFileIds:[proof.id],effectAt:at,noCureLegalBasis:'有证据证明客户将车擅自转租并拒绝停止，已达到严重违约即时解除条件',breach:{category:'USE_VIOLATION',clause:'第十条禁止擅自转租'},notices:[customer.id,task.platformSubjectId].map(recipientId=>({recipientId,channel:'约定通知手机号',channelSource:'签约时确认的通知地址',content:'本单严重违约解除及收车通知',contentVersion:'v04-synthetic',arrivedAt:at,arrivalEvidenceFileIds:[proof.id],promptChannel:'短信提示',promptArrivedAt:at,promptEvidenceFileIds:[proof.id]}))};
  const term=await h.post('/admin/orders/'+order.id+'/unilateral-termination',input,h.maker);
  await h.reject('/admin/terminations/'+term.id+'/review',{...command(term.revision),decision:'VERIFIED',note:'同一实际人员的别名不能复核'},h.samePersonAlias,'TERMINATION_SELF_REVIEW');
  const effective=await h.post('/admin/terminations/'+term.id+'/review',{...command(term.revision),decision:'VERIFIED',note:'独立核验违约事实、出租方权限、送达及生效时点'},h.reviewer);assert.ok(effective.effectiveAt);
  await assert.rejects(()=>responsibilityLegalSource(h.db,{order,source:{physical:{reason:'LEGAL_TERMINATION'}}},term.id),(e:any)=>e.getResponse?.().error?.code==='RESPONSIBILITY_BREACH_SOURCE','ordinary RETURN legal source cannot relabel customer breach as customer no-fault');
  const photo=await h.proof(h.maker,'handover',true),controller=new WorkflowsController(h.db,{} as any,{} as any),ctx={admin:await h.db.adminUser.findUniqueOrThrow({where:{id:h.maker.id}})},current=await h.db.order.findUniqueOrThrow({where:{id:order.id}});
  const draft:any=await controller.handover({orderId:order.id,type:'RETURN',segmentReturnReason:'LEGAL_TERMINATION',actualAt:at,readingKm:601,fileIds:[photo.id],checklist:[{label:'conditionChecklist',value:'实际收回到库，客户未线上确认'}],...command(current.revision)},ctx),published:any=await controller.publishHandover(draft.id,ctx,command(draft.revision));
  const segment=await h.db.luxuryServiceSegment.findFirstOrThrow({where:{orderId:order.id,status:'ACTIVE'}});
  await h.reject(root+'/recoveries',{...command(segment.revision),handoverId:published.id,terminationId:term.id},h.maker,'RECOVERY_CUSTODY_REQUIRED');
  if(actualCustomerConfirmation){await h.db.eSignAccount.update({where:{customerId:customer.id},data:{checkedAt:new Date(),certCheckedAt:new Date()}});await new FilesController(h.db).customerRead(photo.id,{customer:{id:customer.id}},{setHeader:()=>{},send:()=>{}});await controller.confirmHandover(published.id,{...command(published.revision),manifestHash:published.manifestHash,readFileIds:[photo.id],fileIds:[],documentId:published.onlineRecordSnapshot.documentId,termsVersion:published.onlineRecordSnapshot.termsVersion,termsHash:published.onlineRecordSnapshot.termsHash,termsAccepted:true},{customer:{id:customer.id}});}
  await h.post('/admin/handovers/'+published.id+'/received',{...command(),receivedAt:at,readingKm:601,storageLocation:'合成收回专用库位',evidenceFileIds:[photo.id],handoverRevision:published.revision,manifestHash:published.manifestHash},h.maker);
  if(actualCustomerConfirmation){await h.reject('/admin/handovers/'+published.id+'/complete',command(published.revision),h.maker,'RESPONSIBILITY_BREACH_SOURCE');assert.equal((await h.db.luxuryServiceSegment.findUniqueOrThrow({where:{id:segment.id}})).status,'ACTIVE');}
  let recovery=await h.post(root+'/recoveries',{...command(segment.revision),handoverId:published.id,terminationId:term.id},h.maker);
  await h.reject(root+'/recoveries/'+recovery.id+'/complete',command(recovery.revision),h.samePersonAlias,'RECOVERY_INDEPENDENT_REVIEW');
  recovery=await h.post(root+'/recoveries/'+recovery.id+'/complete',command(recovery.revision),h.reviewer);assert.equal(recovery.status,'COMPLETED');
  const handover=await h.db.handover.findUniqueOrThrow({where:{id:published.id}});assert.equal(handover.status,'COMPLETED');if(actualCustomerConfirmation){assert.ok(handover.confirmedAt);assert.ok(handover.onlineConfirmation);}else{assert.equal(handover.confirmedAt,null);assert.equal(handover.onlineConfirmation,null);}assert.equal(handover.segmentReturnReason,'LEGAL_TERMINATION','original immutable published reason is preserved');
  const ended=await h.db.luxuryServiceSegment.findUniqueOrThrow({where:{id:segment.id}});assert.equal(ended.status,'RETURNED');assert.equal(ended.chargedMonths,1);assert.equal(ended.responsibilitySettlementRequired,false);
  const period=await h.db.usagePeriod.findFirstOrThrow({where:{orderId:order.id,status:{not:'CANCELLED'}}});assert.equal(period.pricingSnapshot.earlyReturn.reason,'CUSTOMER_BREACH');assert.ok(period.pricingSnapshot.earlyReturn.allowanceKm<2200);
  await h.post('/admin/usage-periods/'+period.id+'/settle',command(period.revision),h.finance);
  for(const obligation of await h.db.refundObligation.findMany({where:{orderId:order.id,sourceKind:'SEGMENT_REDUCTION'}})){const refund=await h.post('/admin/refunds',{paymentId:obligation.paymentId,obligationId:obligation.id,amount:obligation.amount,reason:'未开始用车月按实际收回原路退回',idempotencyKey:randomUUID()},h.finance);await h.post('/admin/refunds/'+refund.id+'/approve',{},h.reviewer);}
  const financialProof=await h.proof(h.finance),claims=await h.get(root+'/customer-charges',h.finance);
  let claim=await h.post(root+'/customer-charges',{...command(claims.revision),kind:'SERIOUS_BREACH',terminationId:term.id,evidenceFileIds:[financialProof.id],note:'两个锁定月费，不叠加普通解约费或未履行最低承诺'},h.finance);
  claim=await h.post(root+'/customer-charges/'+claim.id+'/review',command(claim.revision),h.reviewer);
  assert.equal(claim.amount,8999800);claim=await h.post(customerRoot+'/customer-charges/'+claim.id+'/respond',{...command(claim.revision),sourceHash:claim.sourceHash,decision:'OBJECTED',reason:'对违约金提出异议，等待有效处理依据'},customer);
  claim=await h.post(root+'/customer-charges/'+claim.id+'/resolve',{...command(claim.revision),basis:'JUDGMENT',reference:'synthetic-effective-judgment',authority:'合成裁判机构',effectiveAt:at,amount:8999700,evidenceFileIds:[financialProof.id],note:'合成已生效裁判对本项违约金调减100分，其他项目不受影响'},h.finance);
  claim=await h.post(root+'/customer-charges/'+claim.id+'/resolve-review',command(claim.revision),h.reviewer);
  const preview=await h.post(root+'/settlement-preview',{kind:'CUSTOMER_BREACH'},h.finance);assert.deepEqual(preview.blockers,[]);assert.equal(preview.amounts.chargeAmount,8999700);assert.equal(preview.amounts.depositAppliedAmount,8999700);assert.equal(preview.amounts.refundAmount,100);assert.equal(preview.amounts.additionalPaymentAmount,0);
  let settlement=await h.post(root+'/settlements',{...command(preview.revision),sourceHash:preview.sourceHash,kind:'CUSTOMER_BREACH'},h.finance);settlement=await h.post(root+'/settlements/'+settlement.id+'/review',command(settlement.revision),h.reviewer);
  settlement=await h.post(customerRoot+'/settlements/'+settlement.id+'/respond',{...command(settlement.revision),sourceHash:settlement.sourceHash,decision:'OBJECTED',reason:'对全部年度核算提出异议，需要线下核对'},customer);
  await h.reject(root+'/settlements/'+settlement.id+'/execute',{...command(settlement.revision),sourceHash:settlement.sourceHash},h.finance,'REVISION_CONFLICT');
  const resolution={...command(settlement.revision),sourceHash:settlement.sourceHash,basis:'THREE_PARTY_SETTLEMENT',reference:'synthetic-all-parties-settlement',authority:'本单三方授权代表',effectiveAt:at,amount:preview.amounts.totalDebtAmount,evidenceFileIds:[financialProof.id],note:'线下三方已核对本版全部应收、真实押金冲抵及应退余额'};
  settlement=await h.post(root+'/settlements/'+settlement.id+'/resolve',resolution,h.finance);settlement=await h.post(root+'/settlements/'+settlement.id+'/resolve-review',{...command(settlement.revision),sourceHash:settlement.sourceHash},h.reviewer);
  const before=await h.db.payment.count({where:{bill:{orderId:order.id}}}),execute={...command(settlement.revision),sourceHash:settlement.sourceHash};
  const done=await h.post(root+'/settlements/'+settlement.id+'/execute',execute,h.finance);assert.equal(done.status,'EXECUTED');assert.equal(done.confirmedAt,null);assert.deepEqual(await h.post(root+'/settlements/'+settlement.id+'/execute',execute,h.finance),done);assert.equal(await h.db.payment.count({where:{bill:{orderId:order.id}}}),before);
  assert.equal((await h.db.depositApplication.aggregate({where:{orderId:order.id},_sum:{amount:true}}))._sum.amount,8999700);
  const refundObligation=await h.db.refundObligation.findFirstOrThrow({where:{orderId:order.id,sourceKind:'SUBSCRIPTION_DEPOSIT'}});assert.equal(refundObligation.amount,100);assert.equal(refundObligation.workingDays,7);assert.equal(refundObligation.triggerAt.toISOString(),(await h.db.luxurySubscriptionSettlement.findUniqueOrThrow({where:{id:settlement.id}})).resolutionReviewedAt.toISOString());
  const refund=await h.post('/admin/refunds',{paymentId:refundObligation.paymentId,obligationId:refundObligation.id,amount:100,reason:'按已核定三方结算返还无争议保证金余额',idempotencyKey:randomUUID()},h.finance);await h.post('/admin/refunds/'+refund.id+'/approve',{},h.reviewer);
  const finance=await h.get(root+'/finance',h.finance);await h.post(root+'/finance/recheck',command(finance.revision),h.finance);assert.equal((await h.db.order.findUniqueOrThrow({where:{id:order.id}})).status,'COMPLETED');
 },undefined,{commercialV2:true});
});
