import type {Prisma} from '@prisma/client';
import {ensure} from '../common/errors';
import {readEffectiveRotationDeadline} from './retention-policy';
import {pauseLog} from './flex-pause-events';
import {flexBalance,flexRule,type FlexEvent} from './flex-policy';
import {parseBlindBoxPackageSnapshot} from './package-policy';
import {blindBoxFundingInclude,readBlindBoxInitialFunds} from './reservations-funding';
import {flexMonthViews} from './flex-month-views';
import {isExit} from './maturity-policy';
import {drawPosting,drawPostingBalances} from './maturity-receipt';
import {historicalFunds,paidAdvances} from './flex-advance-funding';
import {orderFlexEvents} from './flex-advance-policy';
import type {DrawUse} from './segment-source';

type Tx=Prisma.TransactionClient;

// The assignment chain has already verified both signed legs. Only disclose
// the agreed return time, never IDs of the underlying escrow or custody rows.
async function designatedDeadline(tx:Tx,p:DrawUse){
 const a=p.assignments.at(-1);
 if(!a||a.endAt||p.drivers.get(a.id)?.source!=='DESIGNATED')return null;
 const c=p.custodies.at(-1);
 const row=a.deliveryHandoverId&&await tx.luxuryBlindBoxDesignationTransfer.findFirst({
  where:{orderId:p.order.id,handoverId:a.deliveryHandoverId,leg:'DESIGNATED_DELIVERY'},
  select:{checkout:{select:{offer:{select:{designation:{select:{orderId:true,contractId:true,appId:true,
   customerId:true,custodyId:true,status:true,startsAt:true,endsAt:true}}}}}}}
 });
 const d=row&&row.checkout.offer.designation;
 ensure(c&&c.returnKind==='EXCHANGE_RETURN'&&d&&d.orderId===p.order.id&&d.contractId===p.signed.contractId&&
  d.customerId===p.signed.customerId&&d.appId===p.signed.appId&&d.custodyId===c.id&&
  d.status==='CONFIRMED'&&d.startsAt<=a.startAt&&a.startAt<d.endsAt&&d.endsAt<=c.segmentEndAt,
  409,'DRAW_FLEX_SOURCE','请核对本次指定车的实际交付及约定归还时间');
 return +d.endsAt;
}

async function reviewedRefunds(tx:Tx,proof:DrawUse):Promise<Map<string,string>>{
 const {signed,r}=proof;
 const post=await drawPosting(tx,signed.orderId);
 if(!post)return new Map();
 ensure(post.source.contractId===signed.contractId&&post.source.reservationId===r.id&&post.source.packageHash===signed.packageHash,
  409,'DRAW_MATURITY_RECEIPT');
 await drawPostingBalances(tx,post);
 const due=await tx.refundObligation.findMany({where:{sourceKind:{in:['SUBSCRIPTION_DEPOSIT','DRAW_EXIT_RENT']},sourceId:post.row.id,
  orderId:signed.orderId,customerId:signed.customerId},select:{id:true,paymentId:true}});
 return new Map(due.map(o=>[o.id,o.paymentId]));
}

export async function flexAccount(tx:Tx,proof:DrawUse,at:Date,customer:boolean,verified?:Awaited<ReturnType<typeof pauseLog>>,raw=false){
 const {signed,r,order,facts,assignments,drivers}=proof;
 const pkg=parseBlindBoxPackageSnapshot(r.packageSnapshot);
 ensure(signed.ruleVersionId===flexRule&&pkg.ruleVersionId===flexRule&&signed.packageHash===pkg.snapshotHash&&
  facts.terms.totalMonths===r.segmentMonths,409,'DRAW_FLEX_SOURCE','请核对本单订阅期限和签约版本');
 const events:FlexEvent[]=[],receipts:FlexEvent[]=[];
 if(r.status==='PROMOTED'){
  const {customerId,appId,orderId}=signed;
  const [identity,bills]=await Promise.all([
   tx.wechatIdentity.findUnique({where:{customerId_appId:{customerId,appId}}}),
   tx.bill.findMany({where:{orderId,customerId,OR:[{type:'DEPOSIT',sequence:0},{type:'SUBSCRIPTION',sequence:1}]},include:blindBoxFundingInclude})
  ]);
  let due=new Map<string,string>();
  // A verified terminal refund changes the return balance, not the original
  // first-month funding date. Never reuse this path to admit a new handover.
  if(['SETTLING','COMPLETED'].includes(order.status)&&!order.currentAssignmentId&&assignments.length&&
   assignments.every(a=>a.endAt&&a.returnHandoverId))due=await reviewedRefunds(tx,proof);
  const fundingBills=bills.map(b=>historicalFunds(b,due));
  const funds=identity&&readBlindBoxInitialFunds({...r,packageSnapshot:pkg},fundingBills,identity.openId,signed.effectiveAt);
  ensure(funds,409,'DRAW_FLEX_SOURCE','请核对首月订阅费、保证金和实际收款记录');
  const paidAt=Math.max(...bills.flatMap(b=>b.payments.filter(p=>funds.paymentIds.includes(p.id)).map(p=>+p.succeededAt!)));
  receipts.push(...await paidAdvances(tx,proof,identity!.openId,due));
  events.push({kind:'PAY',billId:funds.paidBillIds[1],at:paidAt,sequence:1});
 }
 for(const a of assignments){
  const supply=drivers.get(a.id)!;
  ensure(a.deliveryHandoverId,409,'DRAW_FLEX_SOURCE','缺少本次实际交付凭据');
  events.push({kind:'DELIVER',at:+a.startAt,vin:supply.vin,proof:a.deliveryHandoverId});
  if(a.endAt){
   ensure(a.returnHandoverId,409,'DRAW_FLEX_SOURCE','缺少本次实际交还凭据');
   events.push({kind:'RETURN',at:+a.endAt,proof:a.returnHandoverId});
  }
 }
 const history=verified??await pauseLog(tx,proof);
 let balance=flexBalance(r.segmentMonths,orderFlexEvents([...events,...history.events],receipts),+at);
 const months=await flexMonthViews(tx,proof,balance);
 // A proposal is reversible. Only a validated customer consent closes the
 // entitlement. Continue to expose the original months for reconciliation.
 if(!raw&&!order.currentAssignmentId&&['SETTLING','COMPLETED'].includes(order.status)){
  const last=await tx.luxuryDrawMaturityEvent.findFirst({where:{orderId:order.id},orderBy:{revision:'desc'}});
  if(last?.action==='ACCEPT'||last?.action==='EXECUTE'){
   const proposal=await tx.luxuryDrawMaturityEvent.findFirst({where:{orderId:order.id,action:'PROPOSE'},orderBy:{revision:'desc'}});
   if(isExit((proposal?.source as {proposal?:{cause?:string}})?.proposal?.cause)){
    ensure(proposal&&proposal.customerId===signed.customerId&&last.customerId===signed.customerId&&
     last.reservationId===r.id&&proposal.reservationId===r.id,409,'DRAW_MATURITY_CHAIN');
    balance={...balance,state:'TERMINATED',totalLeftMs:0,paidLeftMs:0,expiredMs:0,minimumShortfallMonths:0,
     earliestResumeAt:null,earliestPauseAt:null,rotationAt:null,noticeBy:null};
   }
  }
 }
 const c=proof.custodies.at(-1);
 const deadline=c&&!c.returnedAt&&balance.rotationAt===+c.rotationDueAt&&balance.state==='ACTIVE'?
  +(await readEffectiveRotationDeadline(tx,c)):null;
 const retainedUntil=deadline&&balance.rotationAt&&deadline>balance.rotationAt?deadline:null;
 return {ruleVersionId:flexRule,total:balance.subscriptionMonths,minimum:balance.minimumMonths,kilometers:pkg.kilometersPerMonth,
  effective:balance.firstAt,expiresAt:balance.expiresAt,expired:balance.state==='EXPIRED',balance:{...balance,retainedUntil,designatedDueAt:await designatedDeadline(tx,proof)},
  ...(customer?{}:{orderId:order.id}),segments:[{...(customer?{}:{id:r.id}),state:balance.firstAt===null?'NOT_DELIVERED':balance.state,
    reservedFrom:+r.startsAt,delivered:balance.firstAt,months}]};
}
