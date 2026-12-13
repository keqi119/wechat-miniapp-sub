import {HttpException} from '@nestjs/common';
import type {Prisma} from '@prisma/client';
import {z} from 'zod';
import {depositApplicationInclude,depositPaymentCapacity} from '../billing/deposit-applications';
import {ensure} from '../common/errors';
import {isMonthlyMainCar,prepaidMonthMs} from '../luxury-subscription/monthly-policy';
import {monthlyRentAccounts,monthlyRentBills} from '../luxury-subscription/monthly-rent';
import {monthlySource} from '../luxury-subscription/monthly-source';
import {subscriptionSource} from '../luxury-subscription/read';
import {rentEvidence} from './rent-drive-evidence';
import {monthSource,type BaseRentFunds} from './rent-service-funds';
import {projectServiceMonth,paidBaseRent,segmentClock,serviceMonthsTouched,serviceSlots,type ServiceSupply} from './rent-service-month';

type Tx=Prisma.TransactionClient;
type Reader=ReturnType<typeof rentEvidence>;
type Verified=Awaited<ReturnType<Reader['read']>>;
const id=z.string().trim().min(1).max(128);
export const previewRequest=z.object({vehicleId:id,assignmentId:id,agreementVersionId:id}).strict();

function supplyFor({drive,proof}:Verified):ServiceSupply{
 const term=proof.term;
 return {drive,rounding:term.mode==='REVENUE_SHARE'?term.rounding:null,partialReceipt:term.mode==='REVENUE_SHARE'?term.partialReceipt:null};
}

// The deposit collection is not a rental receipt. Count only an executed
// application against this bill after replaying the source payment capacity.
export async function verifyReceiptSources(tx:Tx,orderId:string,bill:Parameters<typeof paidBaseRent>[0],funds:BaseRentFunds){
 if(!funds.verified)return funds;
 const hold:BaseRentFunds={...funds,verified:false,cashFen:0,depositFen:0,payments:[]};
 const ids=funds.payments.map(p=>p.paymentId);
 if(await tx.partnerRevenueEvent.count({where:{paymentId:{in:ids}}}))return hold;
 for(const a of bill.depositApplications){
  const pay=await tx.payment.findUnique({where:{id:a.sourcePaymentId},include:{refunds:true,bill:true,
   depositApplications:{include:depositApplicationInclude}}});
  if(!pay||pay.bill.orderId!==orderId||pay.bill.type!=='DEPOSIT'||pay.bill.id!==a.sourceDepositBillId||
   pay.bill.customerId!==bill.customerId||pay.customerId!==bill.customerId||pay.bill.status!=='PAID'||
   !pay.succeededAt||pay.succeededAt>a.createdAt||!pay.depositApplications.some(x=>x.id===a.id&&x.sourceHash===a.sourceHash))return hold;
  try{depositPaymentCapacity(pay,pay.depositApplications);}
  catch(e){if(e instanceof HttpException&&e.getStatus()===409)return hold;throw e;}
 }
 return funds;
}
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
 const assignments=await tx.vehicleAssignment.findMany({where:{orderId},orderBy:[{startAt:'asc'},{id:'asc'}]});
 monthSource(assignments.every(a=>a.customerId===order.customerId));
 async function monthsFor(focus:Verified){
  monthSource(focus.drive.orderId===orderId&&focus.drive.customerId===order.customerId);
  const months=serviceMonthsTouched(clock,focus.drive);
  ensure(months.length,409,'C03_MONTH_RULE','该段未消耗已签订阅时长');
  // Do not let an unpaid later month change evidence for an earlier, closed month.
  const relevant=serviceSlots(clock,months);
  const supplies:ServiceSupply[]=[];
  for(const a of assignments){
   if(!relevant.some(s=>a.startAt<new Date(s.end)&&(!a.endAt||+a.endAt>s.start)))continue;
   const overlap=await tx.vehicleAssignment.findFirst({where:{id:{not:a.id},startAt:{lt:a.endAt??now},
    AND:[{OR:[{vehicleId:a.vehicleId},{orderId}]},{OR:[{endAt:null},{endAt:{gt:a.startAt}}]}]},select:{id:true}});
   ensure(!overlap,409,'C03_OCCUPATION_CONFLICT','实际交接存在重叠，请核实后再归集');
   if(!a.endAt){monthSource(a.status==='ACTIVE'&&a.deliveryHandoverId&&!a.returnHandoverId);continue;}
   const signed=a.id===focus.drive.id?focus:await reader.read(a);
   const slot=clock.find(s=>s.segmentId===signed.drive.segmentId);
   monthSource(slot&&a.startAt>=new Date(slot.start)&&(+a.endAt<=slot.end||slot.end===+s.validUntil||
    slot.offset+slot.end-slot.start===s.availableMonths*prepaidMonthMs));
   supplies.push(supplyFor(signed));
  }
  monthSource(supplies.some(x=>x.drive.id===focus.drive.id));
  const result=[];
  for(const month of months){
   const bill=live[month-1];
   ensure(bill,409,'C03_MONTH_BILL','请核对该服务月的有效租金账单');
   const funds=await verifyReceiptSources(tx,orderId,bill,paidBaseRent(bill,orderId,order.customerId,s.monthlyFeeAmount,+now));
   const data=projectServiceMonth({orderId,customerId:order.customerId,subscriptionId:s.id,month,clock,funds,supplies});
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

export async function previewServiceRent(tx:Tx,ownerId:string,raw:unknown){
 const {reader,focus,identity,now}=await scopedRentDrive(tx,ownerId,raw);
 const {vehicleId,agreementVersionId,orderId}=identity;
 const source=await orderRentSource(tx,reader,orderId,now);
 const result=await source.monthsFor(focus);
 const months=result.map(({data})=>{
  const lines=data.lines.filter(l=>l.agreementVersionId===agreementVersionId&&l.ownerId===ownerId&&l.vehicleId===vehicleId);
  const total=(field:'basisFen'|'partnerFen'|'durationMs')=>lines.reduce((n,line)=>n+line[field],0);
  return {...data,lines,basisFen:total('basisFen'),partnerFen:total('partnerFen'),vehicleMs:total('durationMs')};
 });
 return {...identity,months};
}
