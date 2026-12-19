import {ensure} from '../common/errors';
import {canonicalHash} from '../customers/types';
import {refundReceiptIdentity} from './refund-proof';

export const depositReturnSelect={id:true,orderId:true,customerId:true,paymentId:true,amount:true,policyVersion:true,
 sourceKind:true,sourceId:true,source:true,sourceHash:true,sourceKey:true,debtKey:true} as const;

const hash=(value:unknown)=>typeof value==='string'&&/^[0-9a-f]{64}$/.test(value);
const isDeposit=(bill:any)=>bill.type==='DEPOSIT'||bill.type==='DEPOSIT_ADJUSTMENT';

// Execution checks the accepted, executed settlement. Recheck the immutable link to the
// receipt here. A routine pre-delivery refund must still reopen the receivable.
export function depositReturnProof(bill:any,p:any,r:any){return returnProof(bill,p,r,false);}
export function rentReturnProof(bill:any,p:any,r:any){return returnProof(bill,p,r,true);}
function returnProof(bill:any,p:any,r:any,rent:boolean){
 const o=r.obligation;
 if(r.status!=='SUCCEEDED'||(rent?bill.type!=='SUBSCRIPTION'||o?.sourceKind!=='DRAW_EXIT_RENT':
  !isDeposit(bill)||o?.sourceKind!=='SUBSCRIPTION_DEPOSIT'))return;
 const s=o.source,ids=s?.refs?.baselineRefundIds,draw=o.policyVersion==='BLIND_BOX_FLEX_30D_V1';
 ensure(o.id&&o.id===r.obligationId&&o.customerId===bill.customerId&&o.orderId===bill.orderId&&
  o.paymentId===p.id&&p.billId===bill.id&&p.customerId===bill.customerId&&p.status==='SUCCEEDED'&&
  r.paymentId===p.id&&r.customerId===bill.customerId&&!r.duplicateReceipt&&refundReceiptIdentity(r)&&
  s?.billId===bill.id&&s.paymentId===p.id&&s.originalPaymentAmount===p.amount&&s.settlementId&&
  s.settlementId===o.sourceId&&hash(s.settlementHash)&&o.sourceHash===canonicalHash(s)&&
  o.sourceKey===o.sourceHash&&o.debtKey===o.sourceHash&&Array.isArray(ids)&&!ids.includes(r.id)&&
  Number.isSafeInteger(o.amount)&&o.amount>0&&o.amount<=p.amount&&
  (draw?(rent?bill.sequence===s.sequence&&s.sequence>0&&s.sequence<=12:bill.type==='DEPOSIT')&&
   s.amount===o.amount&&hash(s.acceptanceHash):!rent&&o.policyVersion==='LUXURY_MAINCAR_SEGMENTED_V1'),
  409,'BILL_FUNDS_REVIEW',rent?'末月租金退还凭据与原收款不一致':'保证金退还凭据与原收款不一致');
 return {id:o.id,limit:o.amount,sourceHash:o.sourceHash,settlementId:o.sourceId};
}

// A single settlement liability can be fulfilled in several independently verified payments.
export function returnedDepositForBill(bill:any,frozen=false){return returnedForBill(bill,frozen,false);}
export function returnedRentForBill(bill:any,frozen=false){return returnedForBill(bill,frozen,true);}
function returnedForBill(bill:any,frozen:boolean,rent:boolean){
 if(rent?bill.type!=='SUBSCRIPTION':!isDeposit(bill))return 0;
 const used=new Map<string,{total:number,hash:string,limit:number}>();
 let amount=0;
 for(const p of bill.payments??[])for(const r of p.refunds??[]){
  const proof=frozen?r.frozenProof?.[rent?'rentReturn':'depositReturn']:returnProof(bill,p,r,rent);
  if(!proof)continue;
  const prior=used.get(proof.id),total=(prior?.total??0)+r.amount;
  ensure(r.status==='SUCCEEDED'&&(!frozen||r.frozenProof.identity&&!r.frozenProof.conflict)&&proof.id&&proof.settlementId&&
   hash(proof.sourceHash)&&Number.isSafeInteger(proof.limit)&&proof.limit<=p.amount&&Number.isSafeInteger(r.amount)&&
   r.amount>0&&total<=proof.limit&&(!prior||prior.hash===proof.sourceHash&&prior.limit===proof.limit),
   409,'BILL_FUNDS_REVIEW',rent?'末月租金累计退还金额需核对':'保证金累计退还金额需核对');
  used.set(proof.id,{total,hash:proof.sourceHash,limit:proof.limit});
  amount+=r.amount;
 }
 return amount;
}
