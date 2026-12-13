import {settledBillPointCommands} from './financial-projection';
import type {PointsCommand,PointsFeeLine} from './ledger';

export type DesignationReceipt={orderId:string;customerId:string;paymentId:string;billId:string;amountFen:number;
 lines:readonly {key:string;amountFen:number}[]};
const types=['BLIND_BOX_DESIGNATION','SWAP_SERVICE','TRANSPORT'] as const;
function requireFact(ok:unknown):asserts ok{
 if(!ok)throw new Error('DESIGNATION_POINTS_SOURCE');
}
function verifiedLines(receipt:DesignationReceipt):PointsFeeLine[]{
 const {orderId,customerId,paymentId,billId,lines,amountFen}=receipt;
 const [rent,service,transport]=lines;
 const days=rent?.amountFen/99900;
 requireFact(orderId&&customerId&&billId&&paymentId&&[2,3].includes(lines.length)&&
  rent.key==='rent'&&Number.isInteger(days)&&days>=3&&days<=14&&service.key==='service'&&service.amountFen===80000&&
  (lines.length===2||transport?.key==='transport')&&Number.isSafeInteger(amountFen)&&amountFen>0&&amountFen<=2147483647&&
  lines.every(l=>Number.isSafeInteger(l.amountFen)&&l.amountFen>0)&&lines.reduce((n,l)=>n+l.amountFen,0)===amountFen);
 return lines.map((l,i)=>({id:billId+':'+types[i],product:'BLIND_BOX',feeKind:types[i],amountFen:l.amountFen,orderId}));
}
export function designationConsumption(receipt:DesignationReceipt){
 const {customerId,orderId,paymentId,amountFen}=receipt;
 const lines=verifiedLines(receipt);
 const result=settledBillPointCommands({customerId,orderId,amountFen,billStatus:'PAID',lines,
  funding:[{kind:'PAYMENT',id:paymentId,amountFen}]});
 requireFact(result.length===lines.length);
 return result;
}
// Only the amount on the verified refund receipt may reverse consumption. A mixed partial needs line evidence.
export function designationCashReturn(receipt:DesignationReceipt,split:readonly {key:string;deltaFen:number}[],amount:number,refundId:string){
 const lines=verifiedLines(receipt);
 requireFact(refundId&&Number.isSafeInteger(amount)&&amount>0&&split.length===lines.length&&split.every((item,i)=>
  item.key===receipt.lines[i].key&&Number.isSafeInteger(item.deltaFen)&&item.deltaFen>=0&&item.deltaFen<=lines[i].amountFen));
 const transfers=split.map((l,i)=>({id:lines[i].id,amount:l.deltaFen})).filter(x=>x.amount>0);
 const total=transfers.reduce((n,l)=>n+l.amount,0);
 requireFact(amount===total||amount<total&&transfers.length===1);
 return transfers.map((r):Extract<PointsCommand,{kind:'REFUND'}>=>({
  kind:'REFUND',customerId:receipt.customerId,sourceId:receipt.paymentId,sourceType:'PAYMENT',lineId:r.id,refundId,
  amountFen:transfers.length===1?amount:r.amount,
 }));
}
