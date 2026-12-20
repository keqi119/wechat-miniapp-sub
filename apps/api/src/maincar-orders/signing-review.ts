import {z} from 'zod';
import type {MainCarCheckout} from '@prisma/client';
import {ensure} from '../common/errors';
import {canonicalHash} from '../customers/types';

export function requireMainCarTransactions(){
 ensure(process.env.LUXURY_MAINCAR_TRANSACTIONS_ENABLED==='true',409,'MAINCAR_TRANSACTIONS_DISABLED','目标环境尚未开放主驾正式交易');
}

// A narrowly scoped, opt-in review is never a payment, catalogue or platform switch.
// Bind it to the server's existing checkout and original hold, never to client fields.
const scope=z.object({
 checkoutId:z.string().regex(/^MC\d{8}[A-F0-9]{16}$/),
 reviewerId:z.string().regex(/^[A-Za-z0-9_-]{1,128}$/),
 selectionHash:z.string().regex(/^[0-9a-f]{64}$/),
 deadline:z.string().datetime(),
}).strict();
type Row=Pick<MainCarCheckout,'id'|'selectionHash'|'phase'|'expiresAt'|'orderId'|'reviewedBy'|'reviewSnapshot'>;
export function signingReviewScope(now=new Date()){
 const raw=process.env.LUXURY_MAINCAR_SIGNING_REVIEW;
 if(!raw||raw.length>1024||process.env.LUXURY_MAINCAR_TRANSACTIONS_ENABLED==='true')return null;
 try{
  const s=scope.parse(JSON.parse(raw));
  const until=new Date(s.deadline);
  return until>now&&until.toISOString()===s.deadline?s:null;
 }catch{return null;}
}
export function reviewGrant(row:Row,reviewerId?:string,now=new Date()){
 const grant=signingReviewScope(now);
 if(!grant||!reviewerId||grant.reviewerId!==reviewerId||grant.checkoutId!==row.id||
  grant.selectionHash!==row.selectionHash||row.expiresAt<=now)return null;
 const hash=canonicalHash(grant);
 if(row.phase==='PENDING_REVIEW'&&!row.orderId&&row.expiresAt.toISOString()===grant.deadline)return hash;
 const snapshot=row.reviewSnapshot as {signingReviewHash?:unknown}|null;
 if(row.phase==='APPROVED'&&row.orderId===row.id&&row.reviewedBy===reviewerId&&snapshot?.signingReviewHash===hash)return hash;
 return null;
}
export function requireOrderSigning(row:Row,reviewerId:string,now=new Date()){
 const grant=reviewGrant(row,reviewerId,now);
 if(!grant)requireMainCarTransactions();
 return grant;
}
export function requireSigningConsent(grant:string|null,confirmed?:boolean){
 ensure(!!grant===!!confirmed,409,'SIGNING_REVIEW_CONFIRM','签约范围已变更，请刷新后核对本单并确认发起真实签约');
}
