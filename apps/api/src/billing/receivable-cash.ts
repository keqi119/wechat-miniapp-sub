import {refundReceiptIdentity,refundCashState} from './refund-proof';
const cents=(n:any)=>Number.isSafeInteger(n)&&n>=0&&n<=2147483647;
/** Trusted money is immutable. paidAmount is the current allocation, not lifetime gross receipts. */
export function receivableCash(bill:any){
 let valid=cents(bill.amount)&&cents(bill.paidAmount)&&bill.paidAmount<=bill.amount,received=0,returned=0,refundPending=false;
 const ids=new Set<string>(),channels=new Set<string>();
 const unique=(kind:string,id:any)=>{if(typeof id!=='string'||!id||ids.has(kind+id)){valid=false;return;}ids.add(kind+id);};
 if(!Array.isArray(bill.payments))valid=false;
 for(const p of bill.payments??[]){
  unique('payment:',p.id);if(p.billId!==bill.id||p.customerId!==bill.customerId||!cents(p.amount)||p.amount<=0||!Array.isArray(p.refunds)||p.reconciliationRequired||!['CREATING','PENDING','SUCCEEDED','FAILED','CLOSED'].includes(p.status))valid=false;
  let refunded=0,reserved=0;
  if(p.status==='SUCCEEDED'){if(!p.providerTransactionId||channels.has('p:'+p.providerTransactionId))valid=false;channels.add('p:'+p.providerTransactionId);received+=p.amount;}
  for(const r of p.refunds??[]){
   unique('refund:',r.id);if(r.paymentId!==p.id||r.customerId!==bill.customerId||!cents(r.amount)||r.amount<=0||p.status!=='SUCCEEDED'||!['PENDING_APPROVAL','PROCESSING','SUCCEEDED','FAILED','REJECTED'].includes(r.status))valid=false;
   if(['PENDING_APPROVAL','PROCESSING'].includes(r.status)){refundPending=true;reserved+=r.amount;}
   if(r.status==='SUCCEEDED'){const receipt=refundReceiptIdentity(r);if(!receipt||channels.has(receipt))valid=false;if(receipt)channels.add(receipt);refunded+=r.amount;reserved+=r.amount;}
  }
  const cash=refundCashState(p.refunds??[]);if(cash.hasConflict)valid=false;refunded=cash.actualRefunded;reserved=cash.reserved;
  if(!cents(refunded)||reserved>p.amount)valid=false;returned+=refunded;
 }
 const net=received-returned;if(!Number.isSafeInteger(received)||!Number.isSafeInteger(returned)||!cents(net)||net>bill.amount)valid=false;
 return{valid,received,returned,net,refundPending,outstanding:valid?bill.amount-net:null};
}
