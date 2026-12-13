import {z} from 'zod';
import {key} from '../common/data';
import {ensure} from '../common/errors';
import {initialId} from './initial-input';

export const designationRefundKind='R4_DESIGNATION_BEFORE_DELIVERY';
const text=z.string().trim().min(1).max(240).refine(v=>!/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(v));
const revision=z.number().int().nonnegative().max(2147483646);
const fen=z.number().int().nonnegative().max(2147483647);
const command={revision,idempotencyKey:key.trim().refine(v=>!/[\x00-\x1f\x7f]/.test(v))};
const statement={...command,note:text};
export const customerRequest=z.object(statement).strict();
export const reviewInput=z.object({...statement,sourceHash:z.string().regex(/^[a-f0-9]{64}$/),
 decision:z.enum(['APPROVE','REVISE'])}).strict();
const evidenceCost=z.object({
 line:z.enum(['rent','service','transport']),kind:z.enum(['PREPARATION','TRANSPORT','THIRD_PARTY']),
 detail:text,evidenceId:initialId,unavoidable:z.literal(true),incurredFen:fen.positive(),avoidedFen:fen,returnedFen:fen,disputedFen:fen,
}).strict();
export const cancellationInput=z.object({
 ...command,cause:z.enum(['CUSTOMER','SUPPLIER','UNAPPLIED']),noDelivery:z.literal(true),
 reason:text,shareEvidence:z.literal(true),basisId:initialId,costs:z.array(evidenceCost).max(20),
}).strict();
export type AssessmentInput=z.infer<typeof cancellationInput>;
export type ReviewInput=z.infer<typeof reviewInput>;
export type CustomerInput=z.infer<typeof customerRequest>;
type Line={key:string;amountFen:number};
function valid(ok:unknown):asserts ok{
 ensure(ok,409,'BLIND_BOX_CANCELLATION_AMOUNTS','请按凭证核对实际支出、已避免或退回金额和争议款，扣除额不能超过原费用行');
}
// B07 §3–5. No time, daily price, service fee or deposit enters the cost formula.
export function measureCancellation(input:AssessmentInput,lines:Line[],paidFen:number){
 const keys=new Set(lines.map(l=>l.key));
 valid(fen.positive().safeParse(paidFen).success&&lines.every(l=>fen.positive().safeParse(l.amountFen).success)&&
  keys.size===lines.length&&lines.reduce((a,b)=>a+b.amountFen,0)===paidFen);
 valid(input.cause==='CUSTOMER'||!input.costs.length);
 const seen=new Set<string>([input.basisId]);
 const costs=input.costs.map(c=>{
  const netFen=c.incurredFen-c.avoidedFen-c.returnedFen;
  valid(keys.has(c.line)&&!seen.has(c.evidenceId)&&netFen>=0&&c.disputedFen<=netFen);
  seen.add(c.evidenceId);
  return {...c,netFen};
 });
 const rows=lines.map(l=>{
  const actual=costs.filter(c=>c.line===l.key);
  const costFen=actual.reduce((n,c)=>n+c.netFen,0);
  valid(costFen<=l.amountFen);
  return {key:l.key,paidFen:l.amountFen,costFen,disputedFen:actual.reduce((n,c)=>n+c.disputedFen,0),refundFen:l.amountFen-costFen};
 });
 const costFen=costs.reduce((a,c)=>a+c.netFen,0);
 return {paidFen,costFen,disputedFen:costs.reduce((a,c)=>a+c.disputedFen,0),refundFen:paidFen-costFen,lines:rows,costs};
}
export type Assessment=ReturnType<typeof measureCancellation>;
// An adjustment may release disputed funds or a returned expense. Do not reopen a confirmed refund.
export function canReplaceAssessment(old:Assessment,next:Assessment){
 return old.paidFen===next.paidFen&&old.lines.length===next.lines.length&&
  (next.refundFen>old.refundFen||next.disputedFen<old.disputedFen)&&
  old.lines.every((line,i)=>{
   const replacement=next.lines[i];
   return line.key===replacement.key&&line.paidFen===replacement.paidFen&&
    line.refundFen<=replacement.refundFen&&line.disputedFen>=replacement.disputedFen;
  });
}
