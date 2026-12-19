import type {Prisma} from '@prisma/client';
import {ensure} from '../common/errors';
import {audit,notify} from '../common/data';
import {canonicalHash} from '../customers/types';
import {archiveCommand} from '../offline-documents/command';
import {lockOrder} from '../offline-documents/readiness';
import {assertIndependentStaffReview} from '../partners/capabilities';
import {maturityBasis,type DrawMaturityActor,type DrawMaturityBasis} from './maturity-source';
import {adjustedAmounts,appendMaturity,customerInput,maturityEvents,officeInput,
 type MaturityHistory,type MaturityProposal} from './maturity-events';

import {isExit} from './maturity-policy';
import {postDrawMaturity} from './maturity-posting';
import {drawPosting,drawPostingBalances,type PostingBalance} from './maturity-receipt';

type Tx=Prisma.TransactionClient;

async function evidence(tx:Tx,ids:string[],operator:string){
 const rows=await tx.storedFile.findMany({where:{id:{in:ids},adminId:operator,customerId:null,purpose:'evidence',
  fieldTaskId:null,mimeType:{in:['application/pdf','image/jpeg','image/png']},assetPrivateFile:null,vehicleInspectionFile:null,
  vehicleDocumentFile:null,archiveFiles:{none:{}},electronicQuarantines:{none:{}},electronicSources:{none:{}},electronicFinals:{none:{}}},
  orderBy:{id:'asc'},select:{id:true,size:true,sha256:true}});
 ensure(rows.length===ids.length&&rows.every(x=>x.size>0&&/^[a-f0-9]{64}$/.test(x.sha256)),
  409,'DRAW_MATURITY_EVIDENCE','请上传本次核对供给、免计及交接的原始材料');
 return rows;
}
export async function verifyMaturityEvidence(tx:Tx,h:MaturityHistory,reviewer:string){
 ensure(h.terms&&h.offer,409,'DRAW_MATURITY_CHAIN');
 await assertIndependentStaffReview(tx,reviewer,[h.offer.actorId],'DRAW_MATURITY_INDEPENDENT');
 const files=await evidence(tx,h.terms.evidence.map(x=>x.id),h.offer.actorId);
 ensure(canonicalHash(files)===canonicalHash(h.terms.evidence),409,'DRAW_MATURITY_EVIDENCE');
}

const states:Record<string,string>={PROPOSE:'PROPOSED',REVIEW:'PRESENTED',OBJECT:'OBJECTED',ACCEPT:'ACCEPTED',EXECUTE:'EXECUTED'};
function render(ctx:DrawMaturityBasis,h:MaturityHistory,as:DrawMaturityActor,posting?:PostingBalance){
 const {basis:b,reasons}=ctx,staff=as.staff;
 const prior=h.stale&&h.last?.action==='OBJECT'?'OPEN':states[h.last?.action??'']??'OPEN';
 const pending=prior==='PRESENTED'||prior==='PROPOSED';
 const exiting=isExit(h.terms?.cause)&&prior!=='OPEN';
 const stale=h.stale&&(pending||prior==='ACCEPTED');
 const canExit=!!b.exitEligible&&(prior==='OPEN'||prior==='OBJECTED');
 const blocked=!!reasons.length&&!(exiting&&b.exitEligible);
 const state=blocked?'WAITING':prior;
 const publicSheet=['PRESENTED','ACCEPTED','OBJECTED','EXECUTED'].includes(state);
 const visible=!stale&&!blocked&&(staff||publicSheet);
 const offer=visible&&state!=='OPEN'?h.terms:undefined;
 const actions:string[]=[];
 if(process.env.LUXURY_BLIND_BOX_TRANSACTIONS_ENABLED==='true'){
  if(staff){
   if(staff.role==='FINANCE'||staff.role==='ADMIN'){
    if(canExit)actions.push('PROPOSE_EXIT');
    if(!reasons.length&&(state==='OPEN'||state==='OBJECTED'))actions.push('PROPOSE');
    if(!stale&&state==='PROPOSED'&&h.offer?.actorId!==staff.id)actions.push('REVIEW');
    if(pending)actions.push('WITHDRAW');
    if(!stale&&state==='ACCEPTED')actions.push('EXECUTE');
   }
  }else if(!stale&&state==='PRESENTED')actions.push(exiting?'ACCEPT_EXIT':'ACCEPT','OBJECT');
 }
 return {state:stale?'CHANGED':!staff&&!publicSheet?'WAITING':state,revision:h.revision,sourceHash:h.sourceHash,
  firstAt:b.firstAt,receivedAt:b.receivedAt,expiresAt:b.expiresAt,termState:b.state,
  amounts:visible?adjustedAmounts(ctx,offer):null,actions,
  ...(posting?{posting}:{}),
  note:offer?.note??'',cause:offer?.cause??null,customerNote:state==='OBJECTED'?h.note:'',
  ...(staff&&canExit?{exitOption:{monthlyFen:b.facts.monthlyFen,paidMonths:b.facts.paidMonths,
    voluntaryAllowed:!b.risk,...(b.lastMonth?{lastMonth:{usedMs:b.lastMonth.usedMs,monthlyKm:b.lastMonth.monthlyKm,
     verifiedKm:b.lastMonth.verifiedKm,voluntaryKm:b.lastMonth.voluntaryKm}}:{})}}:{}),
  ...(staff?{orderId:b.orderId,blockers:blocked?reasons:[],supplyReview:b.risk,noticeCount:b.notices.length,
    evidence:offer?.evidence.map(f=>({id:f.id,size:f.size}))??[]}:{})};
}
export async function readMaturity(tx:Tx,id:string,actor:DrawMaturityActor,withPosting=false){
 const post=await drawPosting(tx,id,actor);
 if(post){
  const balances=await drawPostingBalances(tx,post);
  return render(post.ctx,post.h,actor,actor.staff||withPosting?balances:undefined);
 }
 const ctx=await maturityBasis(tx,id,actor,new Date());
 return render(ctx,await maturityEvents(tx,ctx),actor);
}
export async function maturityFile(tx:Tx,id:string,fileId:string,staff:{id:string;role:string}){
 const post=await drawPosting(tx,id,{staff});
 const h=post?.h??await maturityEvents(tx,await maturityBasis(tx,id,{staff},new Date()));
 const ref=h.terms?.evidence.find(v=>v.id===fileId);
 ensure(ref&&h.offer,404,'NOT_FOUND');
 const [row]=await evidence(tx,[ref.id],h.offer.actorId);
 ensure(row.sha256===ref.sha256&&row.size===ref.size,409,'DRAW_MATURITY_EVIDENCE');
 return tx.storedFile.findUniqueOrThrow({where:{id:ref.id}});
}

export async function changeMaturity(tx:Tx,id:string,as:DrawMaturityActor,raw:unknown){
 const command=as.customer?customerInput.parse(raw):officeInput.parse(raw);
 const actor=as.customer?{id:as.customer.customerId,role:'CUSTOMER'}:as.staff;
 const action=command.action;
 ensure(process.env.LUXURY_BLIND_BOX_TRANSACTIONS_ENABLED==='true',409,'DRAW_MATURITY_DISABLED','抽卡结算暂未开放');
 await lockOrder(tx,id);
 if(as.customer)ensure(await tx.order.findFirst({where:{id,customerId:as.customer.customerId,originAppId:as.customer.appId,
   businessKind:'LUXURY_BLIND_BOX'},select:{id:true}}),404,'NOT_FOUND');
 else ensure(actor.role==='ADMIN'||actor.role==='FINANCE',403,'FORBIDDEN');
 return archiveCommand(tx,actor,'draw-maturity:'+id,action,command,async()=>{
  const at=new Date(),prior=await drawPosting(tx,id,as);
  const ctx=prior?.ctx??await maturityBasis(tx,id,as,at),h=prior?.h??await maturityEvents(tx,ctx);
  ensure(h.revision===command.revision,409,'REVISION_CONFLICT','本单结算已更新，请重新核对');
  ensure(h.sourceHash===command.sourceHash,409,'DRAW_MATURITY_CHANGED','原始凭据已更新，请重新核对');
  if(action==='REVIEW'&&h.last?.action==='PROPOSE')await verifyMaturityEvidence(tx,h,actor.id);
  ensure(render(ctx,h,as).actions.includes(action),409,'DRAW_MATURITY_STATE','本单尚未满足对应结算条件');
  const source={basisHash:ctx.basisHash};
  let entry;
  if(command.action==='PROPOSE'||command.action==='PROPOSE_EXIT'){
   const proposal:MaturityProposal={...(command.action==='PROPOSE_EXIT'&&command.lastMonth?{lastMonth:command.lastMonth}:{}),
    cause:command.cause,note:command.note,excludedFen:command.action==='PROPOSE'?command.excludedFen:0,
    evidence:await evidence(tx,command.evidenceFileIds,actor.id)};
   entry=await appendMaturity(tx,ctx,h,actor,'PROPOSE',at,{...source,basis:ctx.basis,proposal,amounts:adjustedAmounts(ctx,proposal)});
  }else if(command.action==='EXECUTE'){
   await verifyMaturityEvidence(tx,h,h.reviewer!);
   const posted=await postDrawMaturity(tx,ctx,h,actor.id,at);
   entry=await appendMaturity(tx,ctx,h,actor,action,at,{...source,...posted});
  }else{
   if(command.action==='ACCEPT'||command.action==='ACCEPT_EXIT')await verifyMaturityEvidence(tx,h,h.reviewer!);
   if(command.action==='ACCEPT_EXIT'){
    const moved=await tx.order.updateMany({where:{id,customerId:actor.id,originAppId:ctx.basis.appId,
     businessKind:'LUXURY_BLIND_BOX',status:'ACTIVE',currentAssignmentId:null},data:{status:'SETTLING',revision:{increment:1}}});
    ensure(moved.count===1,409,'DRAW_MATURITY_CHANGED','本单已变更，请核对解除确认及实际交还');
   }
   const basisHash=command.action==='WITHDRAW'?(h.offer!.source as {basisHash:string}).basisHash:source.basisHash;
   entry=await appendMaturity(tx,ctx,h,actor,action==='ACCEPT_EXIT'?'ACCEPT':action,at,{basisHash,...('note' in command?{note:command.note}:{})});
  }
  await audit(tx,actor.id,'DRAW_MATURITY_'+action,'orders',id,{revision:entry.revision,eventHash:entry.eventHash},as.customer?'CUSTOMER':'ADMIN');
  if(action==='REVIEW'||action==='WITHDRAW'&&h.last?.action==='REVIEW'){
   const title=action==='WITHDRAW'?'抽卡订阅结算明细已撤回':isExit(h.terms?.cause)?'抽卡订阅提前解除待您确认':'抽卡订阅结算明细待核对';
   await notify(tx,ctx.basis.customerId,title,'请在本单「订阅余额与续月」查看。结算通知不会自动扣款。','luxury-draw-maturity',id);
  }
  if(action==='EXECUTE'){
   await notify(tx,ctx.basis.customerId,'抽卡订阅已结算','可在「订阅余额与续月」核对保证金冲抵和应退余额。待退金额以退款到账记录为准。','luxury-draw-maturity',id);
   return readMaturity(tx,id,as);
  }
  return render(ctx,await maturityEvents(tx,ctx),as);
 });
}
