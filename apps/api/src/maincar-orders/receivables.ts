import {ensure} from '../common/errors';
import {audit} from '../common/data';
import {dateOnly} from '../billing/rules';

// Caller has locked the exact order and verified every party and the archive.
// Initial bills and activation of the signed contract share the same transaction.
export async function openReceivables(tx:any,order:any){
 if(order.businessKind!=='LUXURY_MAINCAR'||order.status!=='AWAITING_SIGNATURE')return;
 const row=await tx.mainCarCheckout.findUnique({where:{id:order.id}});
 if(!row)return;
 const plan=order.finalPlanSnapshot;
 ensure(row.orderId===order.id&&row.phase==='APPROVED'&&row.customerId===order.customerId&&row.vehicleId===order.vehicleId
  &&plan.commercialHash===row.reviewSnapshot.commercialHash&&row.monthlyFen===plan.monthlyFeeAmount&&row.depositFen===plan.depositAmount
  &&row.subscriptionMonths===plan.months&&plan.mainCarSnapshot?.snapshotHash===row.offerSnapshot.snapshotHash,409,'MAINCAR_ORDER_CHANGED','合同与下单金额或主体不一致');
 const where={orderId:row.id,customerId:row.customerId};
 ensure(!await tx.bill.count({where:{...where,type:{in:['DEPOSIT','SUBSCRIPTION']}}}),409,'MAINCAR_INITIAL_BILLS','已有待核对的首期款项');
 const dueDate=dateOnly(plan.firstDueDate.slice(0,10));
 const base={...where,dueDate};
 await tx.bill.create({data:{...base,type:'SUBSCRIPTION',sequence:1,amount:row.monthlyFen,description:'首月订阅费（30 天，交付前预付）'}});
 if(row.depositFen>0)await tx.bill.create({data:{...base,type:'DEPOSIT',sequence:0,amount:row.depositFen,description:'履约保证金'}});
 await audit(tx,'electronic-verified','ISSUE_INITIAL_BILLS','orders',order.id,{monthlyFen:row.monthlyFen,depositFen:row.depositFen},'SYSTEM');
 return row.id;
}
export async function publishInitial(tx:any,orderId:string){
 const {publishInitialBill}=await import('../billing/auto-publication');
 const bills=await tx.bill.findMany({where:{orderId,type:{in:['DEPOSIT','SUBSCRIPTION']}},orderBy:{sequence:'asc'}});
 for(const bill of bills)await publishInitialBill(tx,bill,new Date());
}
