import type {Prisma} from '@prisma/client';
import {ensure} from '../common/errors';
import {canonicalHash} from '../customers/types';
import {depositPaymentCapacity,depositApplicationInclude} from '../billing/deposit-applications';
import {refundCashState} from '../billing/refund-proof';
import {luxuryAppId} from '../business-scope/policy';
import {verifiedDrawUse} from './segment-source';
import {flexAccount} from './flex-account';
import {flexMillis,flexRule} from './flex-policy';
import {resumeLog} from './flex-resume-events';
import {pauseLog} from './flex-pause-events';
import {parseBlindBoxPackageSnapshot} from './package-policy';
import {readExpiryNotices} from './expiry-service';
import {pendingWork} from './terminal-work';
import {isExit,voluntaryAllowance} from './maturity-policy';
import {maturityBlocker,maturityReadiness,type MaturityFacts} from './maturity-policy';

type Tx=Prisma.TransactionClient;
type Scope={customerId:string;appId:string};
export type DrawMaturityActor={customer:Scope;staff?:never}|{customer?:never;staff:{id:string;role:string}};

// Freeze a real return and the original B01 price. No clock read, ephemeral
// button state or later read receipt should change a presented amount.
export async function maturityBasis(tx:Tx,orderId:string,actor:DrawMaturityActor,at:Date){
 // Preserve the accepted termination date if posting occurs after natural expiry.
 const consent=await tx.luxuryDrawMaturityEvent.findFirst({where:{orderId,action:'ACCEPT'}});
 if(consent){
  const offer=await tx.luxuryDrawMaturityEvent.findFirst({where:{orderId,action:'PROPOSE'},orderBy:{revision:'desc'}});
  if(isExit((offer?.source as {proposal?:{cause?:string}})?.proposal?.cause))at=consent.happenedAt;
 }
 const proof=await verifiedDrawUse(tx,orderId,at,actor.customer);
 const {order,signed,r,assignments}=proof;
 ensure(signed.ruleVersionId===flexRule&&r.status==='PROMOTED'&&r.appId===luxuryAppId,
  409,'DRAW_MATURITY_VERSION','请按原签约版本核对本单结算');
 const ownerId=(order.finalPlanSnapshot as {lessorSnapshot?:{ownerId?:string}}).lessorSnapshot?.ownerId;
 ensure(ownerId,409,'DRAW_MATURITY_VERSION','请核对原签约出租方');
 const log=await pauseLog(tx,proof);
 const ledger=await flexAccount(tx,proof,at,false,log,true),b=ledger.balance;
 const pkg=parseBlindBoxPackageSnapshot(r.packageSnapshot);
 const [bills,reminders]=await Promise.all([
  tx.bill.findMany({where:{orderId},orderBy:[{type:'asc'},{sequence:'asc'}],include:{payments:{
   where:{status:'SUCCEEDED'},orderBy:{id:'asc'},include:{refunds:true}}}}),
  readExpiryNotices(tx,proof,b)
 ]);
 const deposit=bills.find(v=>v.type==='DEPOSIT'&&v.sequence===0);
 ensure(deposit&&deposit.customerId===order.customerId&&deposit.amount===pkg.depositFen,
  409,'DRAW_MATURITY_FUNDS','请核对本单首笔履约保证金');
 const funds:Array<{paymentId:string;billId:string;amount:number;applied:number;returned:number;
   reserved:number;available:number;applications:string[];obligations:string[]}>=[];
 for(const p of deposit.payments){
  const apps=await tx.depositApplication.findMany({where:{sourcePaymentId:p.id},orderBy:{id:'asc'},include:depositApplicationInclude});
  const remaining=depositPaymentCapacity(p,apps);
  const obligations=await tx.refundObligation.findMany({where:{paymentId:p.id},include:{refunds:true},orderBy:{id:'asc'}});
  const refunds=refundCashState(p.refunds);
  let reserved=0;
  for(const o of obligations){
   ensure(o.orderId===orderId&&o.customerId===r.customerId&&o.sourceHash===canonicalHash(o.source),
    409,'DRAW_MATURITY_FUNDS','请核对关联退款义务');
   reserved+=Math.max(0,o.amount-refundCashState(o.refunds).reserved);
  }
  ensure(remaining>=reserved,409,'DRAW_MATURITY_FUNDS','原支付尚有待核退款或冲抵');
  funds.push({paymentId:p.id,billId:p.billId,amount:p.amount,applied:p.amount-remaining-refunds.reserved,
   returned:refunds.actualRefunded,reserved:reserved+refunds.reserved-refunds.actualRefunded,available:remaining-reserved,
   applications:apps.map(a=>a.sourceHash),obligations:obligations.map(o=>o.sourceHash)});
 }
 const sum=(k:'amount'|'applied'|'returned'|'reserved')=>funds.reduce((n,f)=>n+f[k],0);
 const facts:MaturityFacts={months:r.segmentMonths,monthlyFen:pkg.monthlyFen,usedMs:b.usedMs,paidMonths:b.paidMonths,
  depositFen:pkg.depositFen,depositReceivedFen:sum('amount'),priorAppliedFen:sum('applied'),
  priorReturnedFen:sum('returned'),priorReservedFen:sum('reserved')};
 const last=assignments.at(-1);
 const receipts=assignments.map(a=>({id:a.id,start:+a.startAt,end:a.endAt?+a.endAt:null,
  delivered:a.deliveryHandoverId,received:a.returnHandoverId}));
 const risk=log.events.some(e=>e.kind==='EXCUSED')||b.state==='EXPIRED'&&b.expiredMs>0&&!reminders.length;
 const reasons=maturityReadiness({state:b.state,received:!!last&&assignments.every(a=>a.endAt&&a.returnHandoverId&&a.endAt<=at),
  openAdvance:bills.some(x=>x.type==='SUBSCRIPTION'&&x.status!=='PAID'),
  otherPending:!['ACTIVE','SETTLING'].includes(order.status)||!!order.currentAssignmentId||
   bills.some(x=>x.type==='DEPOSIT'&&x.id!==deposit.id||x.type==='BLIND_BOX_MINIMUM'||x.type==='BLIND_BOX_TERMINATION'),
  unpaidUsedMs:b.unpaidUsedMs||Number(b.paidMonths!==Math.ceil(b.usedMs/flexMillis.period)),unverifiedSupply:false});
 const returned=reasons.length===1&&reasons[0]==='TERM'&&['PAUSED','RETURNED'].includes(b.state)&&
  b.firstAt!==null&&b.expiresAt!==null&&+at<b.expiresAt&&b.usedMs>0&&b.totalLeftMs>0&&
  (order.status==='ACTIVE'||!!consent);
 const resume=returned&&log.last?(await resumeLog(tx,log.head)).byPause.get(log.last.eventHash):undefined;
 const booked=resume?.action==='REQUEST'||resume?.action==='APPROVE';
 const eligible=returned&&!booked&&!log.plan&&!(await pendingWork(tx,orderId)).length;
 const tail=eligible&&b.paidLeftMs?ledger.segments[0].months.at(-1):undefined;
 const lastBill=tail?bills.find(v=>v.type==='SUBSCRIPTION'&&v.sequence===b.paidMonths):undefined;
 const lastMonth=tail&&!tail.readingPending&&tail.month===b.paidMonths&&tail.usedMs>0&&
  tail.usedMs+b.paidLeftMs===flexMillis.period&&tail.allowance===pkg.kilometersPerMonth&&
  lastBill&&lastBill.customerId===order.customerId&&lastBill.amount===pkg.monthlyFen&&lastBill.paidAmount===pkg.monthlyFen&&
  lastBill.payments.every(p=>p.customerId===order.customerId&&p.appId===r.appId&&p.succeededAt&&p.amount>0&&
   !p.refunds.length&&!p.reconciliationRequired)&&lastBill.payments.reduce((s,p)=>s+p.amount,0)===pkg.monthlyFen&&
  !await tx.refundObligation.count({where:{paymentId:{in:lastBill.payments.map(p=>p.id)}}})?
  {usedMs:tail.usedMs,monthlyKm:tail.allowance,verifiedKm:tail.verifiedKm,voluntaryKm:voluntaryAllowance(tail.allowance,tail.usedMs),
   billId:lastBill.id,payments:lastBill.payments.map(p=>({id:p.id,amount:p.amount}))}:undefined;
 const exitEligible=eligible&&(!b.paidLeftMs||!!lastMonth);
 const basis={...(lastMonth?{lastMonth}:{}),...(exitEligible?{exitEligible:true}:{}),...(resume?{resumeHash:resume.eventHash}:{}),version:1,ruleVersionId:flexRule,contractId:signed.contractId,packageHash:signed.packageHash,
  reservationId:r.id,appId:r.appId,orderId,customerId:r.customerId,firstAt:b.firstAt,expiresAt:b.expiresAt,
  state:b.state,receivedAt:last?.endAt?+last.endAt:null,receipts,facts,funds,risk,
  pauseHash:log.last?.eventHash??null,notices:reminders.map(n=>({id:n.notificationId,at:n.sentAt})),
  rent:bills.filter(x=>x.type==='SUBSCRIPTION').map(x=>({billId:x.id,amount:x.amount,sequence:x.sequence,
   paymentIds:x.payments.map(p=>p.id)}))};
 const blockers=reasons.map(maturityBlocker);
 if(returned&&!exitEligible)blockers[0]=booked?'有待处理的恢复预约，请先核对或撤回。':
  b.paidLeftMs?'末月仍有已付时长，请先核对实际用车、里程和应退租金。':'本单还有进行中的安排或收付款，请先核对。';
 return {basis,ownerId,reasons:blockers,basisHash:canonicalHash(basis)};
}
export type DrawMaturityBasis=Awaited<ReturnType<typeof maturityBasis>>;
