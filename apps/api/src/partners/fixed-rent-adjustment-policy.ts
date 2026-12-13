import {z} from 'zod';
import {canonicalHash} from '../customers/types';
import {ensure} from '../common/errors';
import {commandFields,evidenceIds} from './revenue-types';
import {fixedRentPreviewRequest} from './fixed-rent-preview';

const ref=z.string().trim().min(1).max(128);
const digest=z.string().regex(/^[a-f0-9]{64}$/);
export const adjustmentInput=z.object({...commandFields,originalLineId:ref,statementHash:digest,
 input:fixedRentPreviewRequest,previewDigest:digest,accountVersionId:ref,occurredOn:z.iso.date(),
 documentNumber:ref,reason:z.string().trim().min(1).max(1000),evidenceFileIds:evidenceIds}).strict();

export function adjustmentClaim(originalLineId:string){
 return canonicalHash({kind:'C02_NEXT_REVISION',originalLineId});
}

type Measured={payableFen:number;monthlyAmountFen:number;month:string;completeMonth:boolean;
 slices:{startsAt:string;endsAt:string;state:string}[]};
const valid=(calc:Measured)=>calc.completeMonth&&Number.isSafeInteger(calc.monthlyAmountFen)&&calc.monthlyAmountFen>0&&
 calc.monthlyAmountFen<=2147483647&&Number.isSafeInteger(calc.payableFen)&&calc.payableFen>=0&&calc.payableFen<=calc.monthlyAmountFen;

function unresolved(calc:Measured){
 const spans=calc.slices.filter(s=>s.state==='REVIEW')
  .map(s=>({from:Date.parse(s.startsAt),to:Date.parse(s.endsAt)})).sort((a,b)=>a.from-b.from);
 const union:typeof spans=[];
 for(const s of spans){
  ensure(s.to>s.from,409,'C04_ADJUSTMENT_SCOPE','请核对待核时段');
  const end=union.at(-1);
  if(end&&end.to>=s.from)end.to=Math.max(end.to,s.to);
  else union.push(s);
 }
 return union;
}

// Subtract rounded month totals. Rounding each corrected interval separately
// would accumulate a cent discrepancy across multiple revisions.
export function fixedAdjustment(previous:Measured,next:Measured){
 ensure(valid(previous)&&valid(next)&&previous.month===next.month&&previous.monthlyAmountFen===next.monthlyAmountFen,
  409,'C04_ADJUSTMENT_SCOPE','更正仅适用于同一保底约定的同一已结束月份');
 const prior=unresolved(previous);
 ensure(unresolved(next).every(span=>prior.some(p=>p.from<=span.from&&p.to>=span.to)),
  409,'C04_NEW_UNRESOLVED_TIME','新出现的争议应先登记反馈并核清责任，不能据此直接调减已确认租金');
 const previousFen=previous.payableFen,updatedFen=next.payableFen,deltaFen=updatedFen-previousFen;
 // C02 changes the supplier payable only. A change to customer rent or platform
 // revenue would require a separate underlying transaction.
 return {previousFen,updatedFen,deltaFen,increaseFen:Math.max(0,deltaFen),decreaseFen:Math.max(0,-deltaFen),
  customerRefundFen:0,platformRevenueFen:0};
}
