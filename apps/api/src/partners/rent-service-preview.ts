import type {Prisma} from '@prisma/client';
import {z} from 'zod';
import {ensure} from '../common/errors';
import {isMonthlyMainCar,prepaidMonthMs} from '../luxury-subscription/monthly-policy';
import {monthlyRentAccounts,monthlyRentBills} from '../luxury-subscription/monthly-rent';
import {monthlySource} from '../luxury-subscription/monthly-source';
import {subscriptionSource} from '../luxury-subscription/read';
import {rentEvidence} from './rent-drive-evidence';
import {monthSource} from './rent-service-funds';
import {reviewedSupplies,verifyReceiptSources,type Verified,type Reader} from './rent-service-source';
import {mainTerminalRent} from './rent-main-terminal';
import {drawRentSource} from './rent-draw-preview';
import {postingMonth,baseClaimKey} from './rent-base-claim';
import {projectServiceMonth,paidBaseRent,segmentClock,serviceMonthsTouched,serviceSlots} from './rent-service-month';

type Tx=Prisma.TransactionClient;
const id=z.string().trim().min(1).max(128);
export const previewRequest=z.object({vehicleId:id,assignmentId:id,agreementVersionId:id}).strict();

export async function orderRentSource(tx:Tx,reader:Reader,orderId:string,now:Date){
 const {order}=await reader.checkedOrder(orderId);
 ensure(order.businessKind==='LUXURY_MAINCAR'&&isMonthlyMainCar(order),409,'C03_MONTH_RULE','该订单须按原签约的计费规则另行核对');
 const {subscription:s}=await subscriptionSource(tx,orderId);
 const segments=await tx.luxuryServiceSegment.findMany({where:{subscriptionId:s.id},include:{responsibilitySettlement:true},orderBy:{sequence:'asc'}});
 const {input,balance}=monthlySource(s,segments,now);
 ensure(balance.status!=='RETURN_REVIEW'&&!segments.some(x=>x.responsibilitySettlementRequired),
  409,'C03_RETURN_REVIEW','交还或供方责任未核定，请先完成核对');
 const clock=segmentClock(input.periods,s.validUntil,s.availableMonths,+now);
 const bills=await monthlyRentBills(tx,s);
 const {live}=monthlyRentAccounts(s,bills);
 async function monthsFor(focus:Verified){
  monthSource(focus.drive.orderId===orderId&&focus.drive.customerId===order.customerId);
  const months=serviceMonthsTouched(clock,focus.drive);
  ensure(months.length,409,'C03_MONTH_RULE','该段未消耗已签订阅时长');
  // Do not let an unpaid later month change evidence for an earlier, closed month.
  const relevant=serviceSlots(clock,months);
  const supplies=await reviewedSupplies(tx,reader,focus,now,relevant,d=>{
   const slot=clock.find(s=>s.segmentId===d.segmentId);
   monthSource(slot&&d.startAt>=slot.start&&(d.endAt<=slot.end||slot.end===+s.validUntil||
    slot.offset+slot.end-slot.start===s.availableMonths*prepaidMonthMs));
  });
  const result=[];
  for(const month of months){
   const bill=live[month-1];
   ensure(bill,409,'C03_MONTH_BILL','请核对该服务月的有效租金账单');
   const final=await mainTerminalRent(tx,order,s,bill,month,balance.usedMs,now);
   const original=final?.original??bill;
   const funds=await verifyReceiptSources(tx,orderId,original,paidBaseRent(original,orderId,order.customerId,s.monthlyFeeAmount,+now));
   const data=projectServiceMonth({orderId,customerId:order.customerId,subscriptionId:s.id,month,clock,funds,supplies,terminal:final?.terminal});
   result.push({data,payments:funds.payments});
  }
  return result;
 }
 return {monthsFor,clock};
}

export async function scopedRentDrive(tx:Tx,ownerId:string,raw:unknown){
 const {vehicleId,agreementVersionId,assignmentId}=previewRequest.parse(raw);
 const now=new Date(),reader=rentEvidence(tx,now);
 const missing='未找到本约定的已核交接记录';
 const version=await tx.partnerAgreementVersion.findFirst({where:{id:agreementVersionId,ownerId,
  vehicleIds:{has:vehicleId}},select:{id:true}});
 ensure(version,404,'NOT_FOUND',missing);
 const w=await reader.signed(ownerId,agreementVersionId,vehicleId);
 ensure(w?.term.mode==='REVENUE_SHARE',404,'NOT_FOUND',missing);
 const a=await tx.vehicleAssignment.findFirst({where:{id:assignmentId,vehicleId,status:'CLOSED',startAt:{gte:w.startsAt},
  endAt:{lte:w.endsAt,not:null}}});
 ensure(a&&a.endAt&&a.endAt<=now,404,'NOT_FOUND',missing);
 const focus=await reader.read(a);
 ensure(focus.drive.ownerId===ownerId&&focus.drive.agreementVersionId===agreementVersionId&&
  focus.drive.vehicleId===vehicleId&&focus.drive.mode==='REVENUE_SHARE',404,'NOT_FOUND',missing);
 const identity={ownerId,vehicleId,assignmentId,agreementVersionId,orderId:a.orderId,vin:w.term.vin,partnerRateBps:w.term.partnerRateBps};
 return {reader,focus,identity,now};
}

export async function reviewedServiceRent(tx:Tx,ownerId:string,raw:unknown){
 const {reader,focus,identity,now}=await scopedRentDrive(tx,ownerId,raw);
 const {vehicleId,agreementVersionId,orderId}=identity;
 const {order}=await reader.checkedOrder(orderId);
 const result=order.businessKind==='LUXURY_BLIND_BOX'?await drawRentSource(tx,reader,focus,now)
  :await (await orderRentSource(tx,reader,orderId,now)).monthsFor(focus);
 const groups=result.map(({data,payments})=>{
  const lines=data.lines.filter(l=>l.agreementVersionId===agreementVersionId&&l.ownerId===ownerId&&l.vehicleId===vehicleId);
  const total=(field:'basisFen'|'partnerFen'|'durationMs')=>lines.reduce((n,line)=>n+line[field],0);
  const month={...data,lines,basisFen:total('basisFen'),partnerFen:total('partnerFen'),vehicleMs:total('durationMs')};
  const claim=baseClaimKey({billId:data.billId,vehicleId,agreementVersionId});
  return {payments,month,claim};
 });
 return {now,identity,focus,groups,reader};
}

export async function previewServiceRent(tx:Tx,ownerId:string,raw:unknown){
 const {now,identity,groups}=await reviewedServiceRent(tx,ownerId,raw);
 const existing=await tx.partnerSettlementLine.findMany({where:{ownerId,rentClaimKey:{in:groups.map(g=>g.claim)}},
  select:{rentClaimKey:true}});
 const months=groups.map(({month,claim,payments})=>{
  if(month.state!=='READY')return month;
  const posting=existing.some(l=>l.rentClaimKey===claim)?{state:'CLAIMED'}:postingMonth(month,payments,+now);
  return {...month,posting};
 });
 return {...identity,months};
}
