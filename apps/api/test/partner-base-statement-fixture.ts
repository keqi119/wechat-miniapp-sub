import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {ownerRentLine} from './partner-statement-portal-fixture';
import type {Db} from '../src/common/db';
import {partnerCapabilities} from '../src/partners/capabilities';
import {accountHash} from '../src/partners/revenue-types';
import {PartnerSettlementController} from '../src/partners/settlement-controller';

const key=(revision=0)=>({revision,idempotencyKey:randomUUID()});
const bj=(ms:number)=>new Date(ms+28800000).toISOString().replace('Z','+08:00');
const check=(code:string)=>(err:any)=>err?.getResponse?.().error?.code===code;
export async function team(db:Db,ownerId:string){
 const controller=new PartnerSettlementController(db);
 const staff=async(granted=true)=>{
  const {id,role,authVersion}=await db.adminUser.create({data:{username:'rent-'+randomUUID(),name:'合成分成对账',
   staffPersonId:randomUUID(),passwordHash:'synthetic-not-used',role:'OPERATIONS',partnerCapabilities:granted?[...partnerCapabilities]:[]}});
  return {admin:{id,role,authVersion}};
 };
 const [a,b,c,d,none,limited]=await Promise.all([staff(),staff(),staff(),staff(),staff(false),staff(false)]);
 await db.adminUser.update({where:{id:limited.admin.id},data:{partnerCapabilities:['partner.settlements.read','partner.settlements.write']}});
 async function file(kind:string){
  const buffer=Buffer.from('%PDF-1.4\nSYNTHETIC '+randomUUID()+'\n%%EOF');
  const result=await controller.upload(a,ownerId,{kind,idempotencyKey:randomUUID()},
   {size:buffer.length,mimetype:'application/pdf',originalname:'proof.pdf',buffer} as Express.Multer.File);
  return result.id;
 }
 const values={accountName:'合成供车方',bankName:'合成银行',accountNumber:'00000000000000'};
 const count=await db.partnerAccountVersion.count({where:{ownerId}});
 const account=await db.partnerAccountVersion.create({data:{ownerId,version:count+1,...values,contentHash:accountHash(values),
  status:'APPROVED',createdBy:a.admin.id,reviewedBy:b.admin.id,reviewedAt:new Date(),evidenceFileIds:[await file('ACCOUNT')]}});
 return {db,controller,a,b,c,d,none,limited,file,account};
}
export async function paySynthetic(t:Awaited<ReturnType<typeof team>>,detail:any,entry:any,amountFen:number,partial=false){
 const {controller,b,c,d,file}=t,{id}=detail;
 const review=(revision:number)=>({...key(revision),decision:'APPROVE',reason:'合成无争议部分'});
 const proof={...key(1),statementHash:detail.c04.statementHash,documentNumber:'S-'+randomUUID(),
  ownerSigner:'合成车方',platformSigner:'合成平台方',ownerAuthority:'合成授权一',platformAuthority:'合成授权二',
  confirmedAt:bj(Date.now()-1000),evidenceFileIds:[await file('SETTLEMENT')]};
 await controller.confirmRent(c,id,proof);
 await assert.rejects(controller.review(c,id,review(2)),check('SETTLEMENT_SELF_REVIEW'));
 assert.equal((await controller.review(b,id,review(2))).status,'APPROVED');
 const instruction={...key(3),transactionId:randomUUID(),applicant:'合成经办',channel:'模拟线下',requestedAt:bj(Date.now()),
  evidenceFileIds:[await file('PAYMENT')],allocations:[{lineId:entry.id,amountFen,dueOn:bj(Date.now()).slice(0,10),dueBasis:'合成原签付款条件'}]};
 const move=await controller.startTransfer(c,id,instruction);
 const result=await controller.observeTransfer(c,id,move.transferId,{...key(4),outcome:'PAID',queriedAt:bj(Date.now()),queryRef:randomUUID(),
  note:'模拟原回单',evidenceFileIds:[await file('PAYMENT')],paidAt:bj(Date.now()),amountFen,receipt:randomUUID()});
 const action={...review(5),observationId:result.eventId};
 await controller.reconcileTransfer(d,id,move.transferId,action);
 await controller.reconcileTransfer(d,id,move.transferId,action);
 const finished=await controller.detail(b,id);
 assert.equal(finished.status,partial?'APPROVED':'PAID');assert.equal(finished.c04.balance.paidFen,amountFen);
 assert.equal(finished.payments.length,1);assert.equal(finished.c04.balance.unpaidFen,detail.payableAmount-amountFen);
 if(entry.sourceType==='C02_FIXED'){
  const {rentReader}=await import('./partner-statement-portal-fixture');
  const {portal,viewer,grant}=await rentReader(t.db,detail.ownerId,b.admin.id);
  try{
   const result=await portal.settlement(viewer,detail.ownerId,id);
   assert.equal(result.status,'PAID');assert.equal(result.lines.length,1);
   const exposed:any=result.lines[0];
   assert.equal(exposed.id,entry.id);assert.equal(exposed.payableAmount,amountFen);
   assert.equal(exposed.summary.kind,'FIXED');
   assert.equal(exposed.summary.month,entry.sourceSnapshot.preview.facts.month);
   assert.equal(exposed.summary.balance.paidFen,amountFen);
   assert.equal(exposed.summary.balance.unpaidFen,0);
   for(const k of [entry.sourceSnapshot.preview.agreement.vin,'assignmentId','sourceSnapshot','orderId','00000000000000'])
    assert.ok(k&&!JSON.stringify(result).includes(k));
  }finally{
   await t.db.partnerPortalSession.delete({where:{id:viewer.partnerPortalSession.id}});
   await t.db.partnerPortalAccess.delete({where:{id:grant.id}});
  }
  return;
 }
 const view=await ownerRentLine(t.db,b.admin.id,finished);
 const preview=entry.sourceSnapshot.preview;
 assert.equal(view.kind,preview.scene?.kind??preview.kind??'BASE');
 if(preview.scene){assert.equal(view.chargedDays,preview.scene.chargedDays);assert.equal(view.reductionFen,preview.scene.reductionFen);}
 if(view.kind==='BASE')assert.equal(view.serviceMonth,preview.month.month);
 if(view.kind==='RETENTION')assert.equal(view.minutes,preview.additional.minutes);
}

/** Settle each service month once per supplying VIN using its signed mandate. */
export async function payBaseMonths(t:Awaited<ReturnType<typeof team>>,report:any){
 const {controller,a,b,account}=t;
 const {ownerId,vehicleId,agreementVersionId}=report;
 const results=[];
 for(const m of report.months){
  assert.equal(m.state,'READY');
  assert.equal(m.posting.state,'ELIGIBLE');
  const claim={vehicleId,agreementVersionId,assignmentId:m.lines[0].assignmentId,month:m.month,sourceHash:m.sourceHash};
  const create=()=>controller.baseDraft(a,ownerId,{...key(),items:[claim],accountVersionId:account.id});
  const {id}=await create();
  const detail=await controller.detail(b,id),[entry]=detail.lines;
  assert.equal(detail.lines.length,1);
  assert.equal(entry.sourceType,'C03_BASE');
  assert.equal(entry.sourceSnapshot.preview.month.billId,m.billId);
  assert.equal(entry.sourceShareAmount,m.basisFen);
  assert.equal(detail.payableAmount,m.partnerFen);
  await controller.submit(a,id,key());
  await paySynthetic(t,detail,entry,m.partnerFen);
  await assert.rejects(create(),check('C04_DUPLICATE'));
  results.push({id,billId:m.billId,basisFen:m.basisFen,partnerFen:m.partnerFen,vehicleMs:m.vehicleMs});
 }
 return results;
}

export async function exerciseBaseStatement(db:Db,ready:any,confirm=true){
 const {ownerId,vehicleId,agreementVersionId}=ready,m=ready.months[0];
 assert.equal(m.state,'READY');assert.equal(m.posting.state,'ELIGIBLE');
 const teamData=await team(db,ownerId);
 const {controller,a,b,none,account}=teamData;
 const line={vehicleId,agreementVersionId,assignmentId:m.lines[0].assignmentId,month:m.month,sourceHash:m.sourceHash};
 const alternative={...line,assignmentId:m.lines.at(-1).assignmentId};
 const draft=(items=[line])=>({...key(),items,accountVersionId:account.id});
 const create=(input:any)=>controller.baseDraft(a,ownerId,input);
 await assert.rejects(controller.baseDraft(none,ownerId,draft()),check('FORBIDDEN'));
 await assert.rejects(controller.baseDraft(teamData.limited,ownerId,draft()),check('FORBIDDEN'));
 await assert.rejects(create({...draft(),payableAmount:1}),{name:'ZodError'});
 await assert.rejects(create({...draft(),revision:1}),check('REVISION_CONFLICT'));
 await assert.rejects(create(draft([{...line,sourceHash:'0'.repeat(64)}])),check('C04_PREVIEW_CHANGED'));
 await assert.rejects(create(draft([line,alternative])),check('C04_DUPLICATE'));
 const body=draft();
 const [first,again]=await Promise.all([create(body),create(body)]);
 assert.equal(first.id,again.id);
 await assert.rejects(create({...body,items:[{...line,sourceHash:'1'.repeat(64)}]}),check('IDEMPOTENCY_CONFLICT'));
 await assert.rejects(create(draft([alternative])),check('C04_DUPLICATE'));
 assert.equal((await controller.discardRent(a,first.id,{...key(),reason:'合成撤回'})).status,'REJECTED');
 let current;
 if(confirm){
  const attempts=await Promise.allSettled([create(draft()),create(draft([alternative]))]);
  const win=attempts.filter(t=>t.status==='fulfilled');
  assert.equal(win.length,1);assert.ok(attempts.some(t=>t.status==='rejected'&&check('C04_DUPLICATE')(t.reason)));
  current=win[0].value;
 }else current=await create(draft());
 const {id}=current;
 const detail=await controller.detail(b,id),entry=detail.lines[0];
 assert.equal(detail.lines.length,1);assert.equal(entry.sourceType,'C03_BASE');
 assert.equal(detail.c04.status,'DRAFT');assert.equal(detail.payableAmount,m.partnerFen);
 assert.equal(entry.payableAmount,m.partnerFen);assert.equal(entry.sourceShareAmount,m.basisFen);
 const frozen=entry.sourceSnapshot.preview;
 assert.equal(frozen.agreement.ownerId,ownerId);assert.equal(frozen.agreement.vehicleId,vehicleId);
 assert.equal(frozen.month.billId,m.billId);assert.equal(frozen.month.lines.length,m.lines.length);
 assert.equal(frozen.month.sourceHash,m.sourceHash);assert.equal(frozen.postedMonth,m.posting.month);
 assert.equal(frozen.month.lines.every((r:any)=>r.vehicleId===vehicleId&&r.ownerId===ownerId),true);
 assert.equal(frozen.payments.length,1);assert.ok(frozen.handover.every((x:any)=>x.receiptId&&x.returnId&&x.deliveryId));
 assert.ok(!JSON.stringify(frozen).includes('payerOpenId')&&!JSON.stringify(frozen).includes('customerId'));
 await assert.rejects(db.partnerSettlementLine.update({where:{id:entry.id},data:{payableAmount:1}}));
 await assert.rejects(db.partnerSettlement.update({where:{id},data:{payableAmount:1}}));
 const manual={ownerId,settlementId:id,category:'REVENUE',sourceType:'PAYMENT',sourceId:frozen.payments[0].paymentId,
  sourceShareAmount:1,payableAmount:1,explanation:'模拟旧版收入',evidenceFileIds:[]};
 await assert.rejects(db.partnerSettlementLine.create({data:manual}),/C04_MIXED_STATEMENT/);
 await assert.rejects(db.partnerSettlement.update({where:{id},data:{status:'APPROVED'}}),/C04_BILATERAL_REQUIRED/);
 const masked=await controller.detail(teamData.limited,id);
 assert.deepEqual(masked.lines[0].sourceSnapshot.preview.payments,[]);
 assert.notEqual(masked.accountSnapshot.accountNumber,account.accountNumber);
 const receipt=frozen.payments[0];
 await db.payment.update({where:{id:receipt.paymentId},data:{reconciliationRequired:true}});
 await assert.rejects(controller.submit(a,id,key()),check('C04_PREVIEW_CHANGED'));
 await db.payment.update({where:{id:receipt.paymentId},data:{reconciliationRequired:false}});
 const review=(revision:number)=>({...key(revision),decision:'APPROVE',reason:'合成无争议部分'});
 await controller.submit(a,id,key());
 await assert.rejects(controller.review(b,id,review(1)),check('C04_BILATERAL_REQUIRED'));
 if(!confirm){
  await controller.review(b,id,{...review(1),decision:'REJECT'});
  assert.equal((await db.partnerSettlementLine.findUniqueOrThrow({where:{id:entry.id}})).rentClaimKey,null);
  return;
 }
 await paySynthetic(teamData,detail,entry,m.partnerFen);
 await assert.rejects(create(draft()),check('C04_DUPLICATE'));
}

export async function exerciseAdditionalStatement(db:Db,latest:()=>Promise<any>,kind:'RETENTION'|'DESIGNATION',prior=false){
 const view=await latest(),{ownerId,vehicleId,assignmentId,agreementVersionId,result}=view;
 assert.equal(result.kind,kind);assert.equal(result.state,'READY');
 assert.equal(result.payments,undefined);assert.equal(result.decision,undefined);
 assert.equal(result.posting.state,'ELIGIBLE');
 const item={vehicleId,assignmentId,agreementVersionId,kind,sourceHash:result.line.sourceHash};
 const t=await team(db,ownerId),{controller,a,b,none,limited,account}=t;
 const command=(items=[item])=>({...key(),accountVersionId:account.id,items});
 const create=(input:any)=>controller.additionalDraft(a,ownerId,input);
 await assert.rejects(controller.additionalDraft(none,ownerId,command()),check('FORBIDDEN'));
 await assert.rejects(controller.additionalDraft(limited,ownerId,command()),check('FORBIDDEN'));
 await assert.rejects(create({...command(),payableAmount:1}),{name:'ZodError'});
 await assert.rejects(create(command([{...item,sourceHash:'a'.repeat(64)}])),check('C04_PREVIEW_CHANGED'));
 await assert.rejects(create(command([{...item,kind:kind==='RETENTION'?'DESIGNATION':'RETENTION'}])),check('C04_PREVIEW_CHANGED'));
 await assert.rejects(create(command([item,item])),check('C04_DUPLICATE'));
 const body=command(),[first,replay]=await Promise.all([create(body),create(body)]);
 assert.equal(first.id,replay.id);
 assert.equal((await latest()).result.posting.state,'CLAIMED');
 await assert.rejects(create(command()),check('C04_DUPLICATE'));
 await controller.discardRent(a,first.id,{...key(),reason:'模拟撤回，保留原单'});
 assert.equal((await latest()).result.posting.state,'ELIGIBLE');
 const {id}=await create(command()),detail=await controller.detail(b,id);
 const entry=detail.lines[0],p=entry.sourceSnapshot.preview;
 assert.equal(entry.sourceType,'C03_ADDITIONAL');assert.equal(entry.sourceShareAmount,result.line.basisFen);
 assert.equal(detail.payableAmount,result.line.partnerFen);assert.equal(detail.c04.status,'DRAFT');
 assert.equal(p.kind,kind);assert.equal(p.postedMonth,result.posting.month);
 assert.equal(p.handover.assignmentId,assignmentId);assert.equal(p.agreement.vehicleId,vehicleId);
 assert.equal(p.agreement.ownerId,ownerId);assert.equal(p.agreement.agreementVersionId,agreementVersionId);
 assert.deepEqual(p.additional,result.line);assert.ok(p.decision.id&&p.decision.sourceHash);
 assert.equal(p.payments.length,1);assert.ok(!JSON.stringify(p).includes('providerTransactionId')&&!JSON.stringify(p).includes('customerId'));
 const masked=await controller.detail(limited,id);assert.deepEqual(masked.lines[0].sourceSnapshot.preview.payments,[]);
 if(prior){
  assert.equal(p.decision.obligations.length,1);assert.equal(result.line.partnerFen,227772);
 }else if(kind==='DESIGNATION'){
  assert.equal(p.decision.lines.find((l:any)=>l.key==='rent').costFen,199800);
  assert.equal(p.decision.obligations.length,2);assert.equal(p.additional.serviceFen,80000);
  assert.equal(p.additional.transportFen,9450);assert.equal(p.additional.reductionFen,99900);
 }else assert.equal(p.additional.serviceFen+p.additional.transportFen,0);
 await assert.rejects(db.partnerSettlementLine.update({where:{id:entry.id},data:{payableAmount:1}}),/C02_LINE_IMMUTABLE/);
 await assert.rejects(db.partnerSettlement.update({where:{id},data:{status:'APPROVED'}}),/C04_BILATERAL_REQUIRED/);
 const receipt={id:p.payments[0].paymentId};
 await db.payment.update({where:receipt,data:{reconciliationRequired:true}});
 await assert.rejects(controller.submit(a,id,key()),check('C04_PREVIEW_CHANGED'));
 await db.payment.update({where:receipt,data:{reconciliationRequired:false}});
 await controller.submit(a,id,key());
 await assert.rejects(controller.review(b,id,{...key(1),decision:'APPROVE',reason:'合成复核'}),check('C04_BILATERAL_REQUIRED'));
 if(prior){
  await paySynthetic(t,detail,entry,180000,true);
  const {exerciseRentAdjustment}=await import('./partner-rent-adjustment-fixture');
  const source=await controller.detail(b,id);
  const unchanged=await controller.previewAdjustment(a,id,{lineId:entry.id});
  assert.equal(unchanged.state,'UNCHANGED');
  return ()=>exerciseRentAdjustment(db,t,source);
 }
 await paySynthetic(t,detail,entry,result.line.partnerFen);
 assert.equal((await latest()).result.posting.state,'CLAIMED');
 await assert.rejects(create(command()),check('C04_DUPLICATE'));
}

export async function exerciseSceneStatement(db:Db,latest:()=>Promise<any>,index=0){
 const {ownerId,vehicleId,assignmentId,agreementVersionId,result}=await latest();
 assert.equal(result.state,'READY');
 const {posting,...scene}=result.lines[index];
 assert.equal(posting.state,'ELIGIBLE');
 const state=async()=>(await latest()).result.lines[index].posting.state;
 const item={vehicleId,assignmentId,agreementVersionId,quoteId:scene.quoteId,sourceHash:scene.sourceHash};
 const t=await team(db,ownerId),{controller,a,b,none,limited,account}=t;
 const command=(items=[item])=>({...key(),accountVersionId:account.id,items});
 const create=(input:any)=>controller.sceneDraft(a,ownerId,input);
 await assert.rejects(controller.sceneDraft(none,ownerId,command()),check('FORBIDDEN'));
 await assert.rejects(controller.sceneDraft(limited,ownerId,command()),check('FORBIDDEN'));
 await assert.rejects(create({...command(),payableAmount:1}),{name:'ZodError'});
 await assert.rejects(create(command([{...item,sourceHash:'a'.repeat(64)}])),check('C04_PREVIEW_CHANGED'));
 await assert.rejects(create(command([{...item,quoteId:'different'}])),check('C04_PREVIEW_CHANGED'));
 await assert.rejects(create(command([item,item])),check('C04_DUPLICATE'));
 const body=command(),[first,replay]=await Promise.all([create(body),create(body)]);
 assert.equal(first.id,replay.id);
 assert.equal(await state(),'CLAIMED');
 await assert.rejects(create(command()),check('C04_DUPLICATE'));
 await controller.discardRent(a,first.id,{...key(),reason:'模拟撤回，保留原单'});
 assert.equal(await state(),'ELIGIBLE');
 const {id}=await create(command()),detail=await controller.detail(b,id);
 const entry=detail.lines[0],p=entry.sourceSnapshot.preview;
 assert.equal(entry.sourceType,'C03_SCENE');assert.equal(entry.sourceShareAmount,scene.basisFen);
 assert.equal(detail.payableAmount,scene.partnerFen);assert.equal(detail.c04.status,'DRAFT');
 assert.deepEqual(p.scene,scene);assert.equal(p.postedMonth,posting.month);
 assert.equal(p.handover.assignmentId,assignmentId);assert.equal(p.agreement.vehicleId,vehicleId);
 assert.equal(p.agreement.ownerId,ownerId);assert.equal(p.agreement.agreementVersionId,agreementVersionId);
 assert.ok(p.archiveId&&p.bookingId);
 assert.equal(p.obligations.reduce((n:number,o:any)=>n+o.amountFen,0),scene.totalReductionFen);
 assert.equal(!!p.decision,!!scene.reductionFen);
 assert.equal(p.payments.length,1);assert.ok(!JSON.stringify(p).includes('providerTransactionId')&&!JSON.stringify(p).includes('customerId'));
 const masked=await controller.detail(limited,id);assert.deepEqual(masked.lines[0].sourceSnapshot.preview.payments,[]);
 await assert.rejects(db.partnerSettlementLine.update({where:{id:entry.id},data:{payableAmount:1}}),/C02_LINE_IMMUTABLE/);
 await assert.rejects(db.partnerSettlement.update({where:{id},data:{status:'APPROVED'}}),/C04_BILATERAL_REQUIRED/);
 const receipt={id:p.payments[0].paymentId};
 await db.payment.update({where:receipt,data:{reconciliationRequired:true}});
 await assert.rejects(controller.submit(a,id,key()),check('C04_PREVIEW_CHANGED'));
 await db.payment.update({where:receipt,data:{reconciliationRequired:false}});
 await controller.submit(a,id,key());
 await assert.rejects(controller.review(b,id,{...key(1),decision:'APPROVE',reason:'合成复核'}),check('C04_BILATERAL_REQUIRED'));
 await paySynthetic(t,detail,entry,scene.partnerFen);
 assert.equal(await state(),'CLAIMED');
 await assert.rejects(create(command()),check('C04_DUPLICATE'));
}
