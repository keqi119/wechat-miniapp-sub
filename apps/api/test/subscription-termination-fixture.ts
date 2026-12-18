import assert from 'node:assert/strict';
import PDFDocument from 'pdfkit';
import {command} from './seven-module-journey-fixtures';
import {v31FixtureContent} from './v31-cooperation-fixture';
import {finishVirtualTask} from './v31-virtual-fixture';
import {prepareElectronicDocument} from '../src/electronic-documents/prepare';
import {ContractPdfArtifactWriterService} from '../src/contract/contract-pdf-artifact-writer.service';

export async function signAnnualTermination(h:any,order:any,customer:any,delivered:boolean,reasonKind:'PERSONAL'|'STATUTORY'='PERSONAL'){
 const db=h.db,initial=await db.electronicSigningTask.findFirstOrThrow({where:{orderId:order.id,kind:'SUBSCRIPTION'}}),ownerIds=[initial.ownerId,initial.platformSubjectId];
 await db.ownerSeal.updateMany({where:{ownerId:{in:ownerIds}},data:{checkedAt:new Date()}});
 // Prisma's createdAt uses the database clock. Keep the synthetic first reservation
 // on the journey's date so the confirmation-time cutoff includes its actual facts.
 const signed=await db.luxurySubscription.findUniqueOrThrow({where:{orderId:order.id}});
 await db.luxuryServiceSegment.updateMany({where:{subscriptionId:signed.id,sequence:1},data:{createdAt:signed.contractEffectiveAt}});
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
 const input={...command(source.orderRevision),sourceHash:source.sourceHash,reasonKind,reason:'双方确认提前终止全部剩余年度资格',plannedReturnAt:new Date(Date.now()+86400000).toISOString(),returnPlace:'本单约定交接点',evidenceFileIds:[proof.id]};
 const proposed=await h.post('/admin/orders/'+order.id+'/termination',input),reviewed=await h.post('/admin/terminations/'+proposed.id+'/review',{...command(proposed.revision),decision:'VERIFIED',note:'核对本单年度合同及真实交还事实'},h.reviewer),confirmed=await h.post('/customer/terminations/'+proposed.id+'/confirm',{...command(reviewed.revision),proposalHash:proposed.proposalHash,accepted:true},customer);
 const text:string[]=[],original=PDFDocument.prototype.text,previousFontFace=process.env.CONTRACT_CJK_FONT_FACE,previousBoldPath=process.env.CONTRACT_CJK_BOLD_FONT_PATH,previousBoldFace=process.env.CONTRACT_CJK_BOLD_FONT_FACE;let prepared:any;
 const fontPath=process.env.CONTRACT_CJK_FONT_PATH||'C:/Windows/Fonts/msyh.ttc';
 if(!process.env.CONTRACT_CJK_FONT_PATH){process.env.CONTRACT_CJK_FONT_FACE='MicrosoftYaHei';
 process.env.CONTRACT_CJK_BOLD_FONT_PATH='C:/Windows/Fonts/msyhbd.ttc';process.env.CONTRACT_CJK_BOLD_FONT_FACE='MicrosoftYaHei-Bold';}
 PDFDocument.prototype.text=function(value:any,...args:any[]){text.push(String(value));return(original as any).call(this,value,...args);};
 try{prepared=await db.serial((tx:any)=>prepareElectronicDocument(tx,{kind:'EARLY_TERMINATION',resourceId:proposed.id,...command(confirmed.revision)},h.reviewer.id,new ContractPdfArtifactWriterService(db),{fontPath}));}finally{PDFDocument.prototype.text=original;if(previousFontFace===undefined)delete process.env.CONTRACT_CJK_FONT_FACE;else process.env.CONTRACT_CJK_FONT_FACE=previousFontFace;if(previousBoldPath===undefined)delete process.env.CONTRACT_CJK_BOLD_FONT_PATH;else process.env.CONTRACT_CJK_BOLD_FONT_PATH=previousBoldPath;if(previousBoldFace===undefined)delete process.env.CONTRACT_CJK_BOLD_FONT_FACE;else process.env.CONTRACT_CJK_BOLD_FONT_FACE=previousBoldFace;}
 const rendered=text.join('').replace(/\s/g,''),task=await db.electronicSigningTask.findUniqueOrThrow({where:{id:prepared.taskId},include:{parties:true}});
 assert.match(rendered,/年度资格/);assert.match(rendered,delivered?/实际归还/:/尚无实际交车/);assert.doesNotMatch(rendered,/原服务日号|undefined/);
 const archive=await db.archiveVersion.findUniqueOrThrow({where:{id:task.archiveVersionId}}),frozen=archive.scopeSnapshot.v31Sources.snapshot.segmentedSubscription;
 assert.equal(frozen.contractEffectiveAt,(await db.luxurySubscription.findUniqueOrThrow({where:{orderId:order.id}})).contractEffectiveAt.toISOString());
 assert.equal(frozen.segments.filter((s:any)=>s.actualDeliveryAt).length,delivered?1:0);assert.equal(task.parties.length,3);assert.ok(task.parties.every((p:any)=>p.mode==='MANUAL'));
 const actors=[{kind:'CUSTOMER',id:customer.id}];for(const ownerId of ownerIds){const owner=await db.ownerESignAccount.findUniqueOrThrow({where:{ownerId}});actors.push({kind:'OWNER',id:owner.managerCustomerId,ownerId} as any);}
 await finishVirtualTask(h,task,actors);
 const legal=await h.get('/admin/orders/'+order.id+'/termination');assert.ok(legal.case.effectiveAt);assert.ok(legal.case.archivedAt);assert.equal(legal.case.sourceHash,source.sourceHash);assert.equal(!!legal.custody,delivered);
 return legal;
}
