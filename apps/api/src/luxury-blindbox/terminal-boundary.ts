import {ensure} from '../common/errors';
import {canonicalHash} from '../customers/types';
import type {DrawUse} from './segment-source';
import type {drawPosting} from './maturity-receipt';
import {flexMillis,flexRule} from './flex-policy';

type Posted=NonNullable<Awaited<ReturnType<typeof drawPosting>>>;
type Month={month:number;from:number;to:number;usedMs:number;allowance:number;readingPending:boolean;verifiedKm:number};

// Keep the 30-day clock unchanged. A genuinely returned partial month may
// close only against this order's immutable, customer-confirmed posting.
export function meterWindow(proof:DrawUse,m:Month,post?:Posted|null){
 if(m.usedMs===flexMillis.period)return {end:m.to,allowance:m.allowance,short:false};
 const {assignments,order,signed,r}=proof;
 const b=post?.ctx.basis,a=post?.source.amounts,last=assignments.at(-1);
 const receipts=assignments.map(x=>({id:x.id,start:+x.startAt,end:x.endAt?+x.endAt:null,
  delivered:x.deliveryHandoverId,received:x.returnHandoverId}));
 const duration=assignments.reduce((sum,x)=>sum+Math.max(0,+(x.endAt??0)-Math.max(m.from,+x.startAt)),0);
 ensure(post&&a&&b&&signed.ruleVersionId===flexRule&&post.row.orderId===order.id&&
  post.row.customerId===order.customerId&&['SETTLING','COMPLETED'].includes(order.status)&&!order.currentAssignmentId&&
  b.packageHash===signed.packageHash&&b.contractId===signed.contractId&&b.reservationId===r.id&&
  (a.termination?b.exitEligible&&['PAUSED','RETURNED'].includes(b.state)&&
   a.termination.lastMonth?.monthlyKm===m.allowance&&a.termination.lastMonth.usedMs===m.usedMs&&
   a.termination.lastMonth.verifiedKm===m.verifiedKm:b.state==='EXPIRED')&&a.paidMonths===m.month&&m.usedMs>0&&m.usedMs<flexMillis.period&&
  a.usedMs===(m.month-1)*flexMillis.period+m.usedMs&&duration===m.usedMs&&
  last?.endAt&&+last.endAt===b.receivedAt&&b.receivedAt<=post.source.confirmedAt&&
  m.from<+last.endAt&&+last.endAt<m.to&&assignments.every(x=>x.endAt&&x.returnHandoverId)&&
  canonicalHash(receipts)===canonicalHash(b.receipts),409,'DRAW_LAST_MONTH','须核对本单最终结算、实际收车与末月用车依据');
 return {end:+last.endAt,allowance:a.termination?.lastMonth?.allowanceKm??m.allowance,short:true};
}
