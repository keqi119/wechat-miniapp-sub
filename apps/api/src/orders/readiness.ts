import {billBalanceInclude} from '../billing/bill-balance';
import {isSegmentedOrder} from '../luxury-subscription/rules';
import {readSegmentFunding} from '../luxury-subscription/read';
import {ensure} from '../common/errors';
import {deliveryBusinessReady} from './business-gates';
import {isVirtualVehicle} from '../virtual-acceptance/scope';
import {contractReady} from '../offline-documents/readiness';
import {billFundsReady,receiptState} from '../billing/receipt-state';
/** Read-only funding view; excludes unrelated fee/test bills by construction. */
export async function readDeliveryFunding(tx:any,order:any){
 if(isSegmentedOrder(order))return readSegmentFunding(tx,order);
 const bills=await tx.bill.findMany({where:{orderId:order.id,OR:[{type:'DEPOSIT'},{type:'SUBSCRIPTION',sequence:1}]},include:billBalanceInclude});
 let first:any=null;
 if(order.effectiveTermsVersionId)first=await tx.serviceObligation.findFirst({where:{orderId:order.id,active:true,sequence:1},include:{allocations:{where:{releasedAt:null},include:{payment:{include:{refunds:true}}}}}});
 const firstReady=order.effectiveTermsVersionId?!!first&&first.allocations.reduce((n:number,a:any)=>n+a.amount,0)===first.amount&&first.allocations.every((a:any)=>{const funds=receiptState(a.payment);return a.payment.status==='SUCCEEDED'&&!a.payment.reconciliationRequired&&funds.valid&&!funds.pending&&funds.retained>=a.amount;}):bills.some((b:any)=>b.type==='SUBSCRIPTION')&&bills.filter((b:any)=>b.type==='SUBSCRIPTION').every(billFundsReady);
 return{ready:firstReady&&bills.filter((b:any)=>b.type==='DEPOSIT').every(billFundsReady),firstReady,first,bills};
}
export async function deliveryReady(tx: any, orderId: string,actualAt?:Date,diagnostics?:'STAFF') {
  if(await tx.orderChange.count({where:{orderId,status:{notIn:['APPLIED','CANCELLED','REJECTED']}}}))return false;
  const order=await tx.order.findUnique({where:{id:orderId}});
  if(order?.businessKind==='LUXURY_BLIND_BOX')return false;
  if(order&&await isVirtualVehicle(tx,order.vehicleId))return false;
  if(['OFFLINE','ELECTRONIC'].includes(order?.contractMode) && !(await contractReady(tx,orderId,'DELIVERY')).ready)return false;
  if(['OFFLINE','ELECTRONIC'].includes(order?.contractMode)){
  const gate=await deliveryBusinessReady(tx,orderId,actualAt);
  if(!gate.ready){
   // A failed staff check can name the evidence to complete. Automatic
   // payment processing must still book receipts and retry assignment later.
   if(diagnostics==='STAFF'&&order.businessKind==='LUXURY_MAINCAR'){
    const issues=gate.blockers.filter(b=>/^(?:DELIVERY_)?INSURANCE_/.test(b.code));
    if(issues.length)ensure(false,409,issues[0].code,issues.map(b=>b.label).join('。'));
   }
   return false;
  }
 }
  if(order?.effectiveTermsVersionId||isSegmentedOrder(order))return (await readDeliveryFunding(tx,order)).ready;
  const signed = ['OFFLINE','ELECTRONIC'].includes(order?.contractMode) ? 1 : await tx.contract.count({ where: { orderId, kind: 'SUBSCRIPTION', status: 'SIGNED' } });
  const bills = await tx.bill.findMany({ where: { orderId, OR: [{type:'DEPOSIT'}, {type:'SUBSCRIPTION',sequence:1}] }, include:billBalanceInclude });
  return signed > 0 && bills.some((b:any)=>b.type==='SUBSCRIPTION') && bills.every(billFundsReady);
}
export async function advanceToHandover(tx: any, orderId: string) {
  const order=await tx.order.findUnique({where:{id:orderId}});
  if(!order||!['AWAITING_SIGNATURE','AWAITING_PAYMENT'].includes(order.status))return;
  const ready=await deliveryReady(tx,orderId);
  if(order.businessKind==='LUXURY_MAINCAR'&&!order.serviceAnchor&&order.status==='AWAITING_PAYMENT'){
    const assigned=await (await import('../maincar-orders/delivery')).requestAssignment(tx,order,ready);
    if(assigned===false)return;
  }
  if (ready) await tx.order.updateMany({where:{id:orderId,status:{in:['AWAITING_SIGNATURE','AWAITING_PAYMENT']}},data:{status:'AWAITING_HANDOVER'}});
}
