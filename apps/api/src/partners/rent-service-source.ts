import {HttpException} from '@nestjs/common';
import type {Prisma} from '@prisma/client';
import {depositApplicationInclude,depositPaymentCapacity} from '../billing/deposit-applications';
import {ensure} from '../common/errors';
import type {rentEvidence} from './rent-drive-evidence';
import {monthSource,type BaseRentFunds,type paidBaseRent} from './rent-service-funds';
import type {ServiceSupply} from './rent-service-month';

type Tx=Prisma.TransactionClient;
export type Reader=ReturnType<typeof rentEvidence>;
export type Verified=Awaited<ReturnType<Reader['read']>>;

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

// Verify each actual custody once per read. Adjacent half-open periods may
// share an endpoint. An open custody is never evidence of an actual return.
export async function reviewedSupplies(tx:Tx,reader:Reader,focus:Verified,now:Date,
 relevant:{start:number;end:number}[],clockCheck?:(d:Verified['drive'])=>void){
 const {orderId,customerId}=focus.drive;
 const assignments=await tx.vehicleAssignment.findMany({where:{orderId},orderBy:[{startAt:'asc'},{id:'asc'}]});
 monthSource(assignments.every(a=>a.customerId===customerId));
 const supplies:ServiceSupply[]=[];
 for(const a of assignments){
  if(!relevant.some(s=>+a.startAt<s.end&&(!a.endAt||+a.endAt>s.start)))continue;
  const overlap=await tx.vehicleAssignment.findFirst({where:{id:{not:a.id},startAt:{lt:a.endAt??now},
   AND:[{OR:[{vehicleId:a.vehicleId},{orderId}]},{OR:[{endAt:null},{endAt:{gt:a.startAt}}]}]},select:{id:true}});
  ensure(!overlap,409,'C03_OCCUPATION_CONFLICT','实际交接存在重叠，请核实后再归集');
  if(!a.endAt){monthSource(a.status==='ACTIVE'&&a.deliveryHandoverId&&!a.returnHandoverId);continue;}
  const signed=a.id===focus.drive.id?focus:await reader.read(a);
  clockCheck?.(signed.drive);
  supplies.push(supplyFor(signed));
 }
 monthSource(supplies.some(x=>x.drive.id===focus.drive.id));
 return supplies;
}
