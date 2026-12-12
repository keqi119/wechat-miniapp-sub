import {shanghaiDay} from '../usage/rules';
import {storedDate} from '../asset-costs/types';
import {ensure} from '../common/errors';
import {requireSignedSceneAmendment} from './amendment-proof';
import {readBillBalance} from '../billing/bill-balance';
const type='LUXURY_EXTENSION',prefix='luxury-extension:';
async function source(tx:any,quoteId:string){
 const src=await requireSignedSceneAmendment(tx,quoteId),{order,q,s}=src;
 const scope={orderId:order.id,customerId:order.customerId,...(s.serviceScope==='SEGMENT'?{luxurySegmentId:src.booking.termsSourceId}:{})},idempotencyKey=prefix+q.id;
 const b=await tx.bill.findUnique({where:{orderId_idempotencyKey:{orderId:order.id,idempotencyKey}},include:{payments:{include:{refunds:true}}}});
 const amount=s.luxuryFulfillmentAmendment.kind==='RETURN_EXTENSION'?s.extensionCharge.amountFen:0;
 if(b)ensure(amount>0&&b.type===type&&b.orderId===scope.orderId&&b.customerId===scope.customerId&&(s.serviceScope!=='SEGMENT'||b.luxurySegmentId===src.booking.termsSourceId)&&b.amount===amount,409,'SCENE_EXTENSION_FEE_SOURCE');
 return {src,b,amount,scope,idempotencyKey};
}
export async function ensureSignedExtensionCharge(tx:any,quoteId:string){
 const {src,b,amount,scope,idempotencyKey}=await source(tx,quoteId);
 if(!amount||b)return b?.id??null;
 const max=await tx.bill.aggregate({where:{orderId:scope.orderId,type},_max:{sequence:true}});
 const created=await tx.bill.create({data:{...scope,idempotencyKey,type,sequence:(max._max.sequence??0)+1,amount,description:'已签场景延期升级差额',dueDate:storedDate(shanghaiDay(new Date(src.s.extensionCharge.fromAt))),createdBy:src.q.createdBy,status:'DRAFT'}});
 return created.id;
}
export async function readSignedExtensionFunding(tx:any,quoteId:string){
 const {b,amount}=await source(tx,quoteId);
 if(!amount)return {ready:true,amount,quoteId,billId:null};
 const balance=b?await readBillBalance(tx,b.id):null;
 const ready=!!balance&&b.status==='PAID'&&!balance.payableAmount&&!balance.cashRefundDueAmount&&b.payments.every((p:any)=>!['CREATING','PENDING'].includes(p.status)&&p.refunds.every((r:any)=>!['PROCESSING','PENDING_APPROVAL'].includes(r.status)));
 return {ready,amount,quoteId,billId:b?.id??null};
}
export async function guardExtensionBill(tx:any,bill:any){
 if(bill.type!==type)return false;
 ensure(bill.idempotencyKey?.startsWith(prefix),409,'SCENE_EXTENSION_FEE_SOURCE');
 const {b}=await source(tx,bill.idempotencyKey.slice(prefix.length));ensure(b?.id===bill.id,409,'SCENE_EXTENSION_FEE_SOURCE');return true;
}
export async function extensionsFunded(tx:any,bookingId:string){
 const changes=await tx.orderChange.findMany({where:{scenarioId:bookingId,kind:'LUXURY_SCENE_AMENDMENT',status:'APPLIED'},orderBy:{id:'asc'}});
 for(const c of changes)if(!(await readSignedExtensionFunding(tx,c.activeQuoteId)).ready)return false;
 return true;
}
