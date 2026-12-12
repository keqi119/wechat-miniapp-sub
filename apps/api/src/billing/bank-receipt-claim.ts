import {ensure} from '../common/errors';
export async function requireAvailableBankReceipt(tx:any,kind:'REFUND'|'PAYOUT',id:string,key:string,hashes:string[]){
 for(const identity of [...new Set(['reference:'+key,...hashes.map(h=>'sha256:'+h)])].sort()){
  const rows=await tx.$queryRaw`SELECT owner_kind,owner_id FROM "LuxuryBankReceiptClaim" WHERE identity=${identity}`;
  ensure(rows.every((r:any)=>r.owner_kind===kind&&r.owner_id===id),409,kind==='PAYOUT'?'PAYOUT_RECEIPT_ALREADY_USED':'REFUND_BANK_RECEIPT_ALREADY_USED');
 }
}
