import {z} from 'zod';
import {ensure} from '../common/errors';
import {commandFields,evidenceIds,reviewInput} from './revenue-types';
import type {TransferBalance} from './statement-transfer-policy';

const ref=z.string().trim().min(1).max(160).regex(/^[^\p{Cc}\p{Cf}]+$/u);
const hash=z.string().regex(/^[a-f0-9]{64}$/);
const instant=z.iso.datetime({offset:true}).refine(s=>/T\d\d:\d\d:\d\d(?:\.\d{1,3})?\+08:00$/.test(s));
const note=z.string().trim().min(1).max(800);
const common={...commandFields,statementHash:hash,amountFen:z.number().int().positive().max(2147483647),
 basisRef:ref,basisAt:instant,basisFileIds:evidenceIds,dueOn:z.iso.date(),reference:ref,executedAt:instant,evidenceFileIds:evidenceIds,note};
export const recoveryInput=z.discriminatedUnion('kind',[
 z.object({...common,kind:z.literal('RETURN'),basis:z.enum(['BILATERAL','EFFECTIVE_DOCUMENT']),paymentId:ref,paymentLineId:ref}).strict(),
 z.object({...common,kind:z.literal('OFFSET'),basis:z.enum(['BILATERAL','EFFECTIVE_DOCUMENT','OFFSET_NOTICE']),
  targetId:ref,targetLineId:ref,targetRevision:z.number().int().nonnegative(),targetHash:hash,targetDueOn:z.iso.date(),targetDueBasis:note}).strict(),
]);
export const recoveryDecision=reviewInput.extend({entryHash:hash}).strict();
export type RecoveryInput=z.infer<typeof recoveryInput>;
export function assertRecoveryTime(input:RecoveryInput,earliest:number,now:number){
 const at=Date.parse(input.executedAt),basis=Date.parse(input.basisAt),day=input.executedAt.slice(0,10);
 ensure(earliest<=at&&basis<=at&&at<=now&&(input.basis!=='OFFSET_NOTICE'||(input.dueOn<=day&&input.targetDueOn<=day)),
  409,'C04_RECOVERY_TIME','请核对上次确认、到期、依据生效及实际执行时间，执行不得晚于当前时间');
}

export function intact(ok:unknown):asserts ok{
 ensure(ok,409,'C04_RECOVERY_LEDGER','返还或抵销记录与原单不符，请核查原始凭证及可处理余额');
}
type Action={amount:number;decision:string|null};
function check(item:Action){
 intact(Number.isSafeInteger(item.amount)&&item.amount>0&&(item.decision===null||item.decision==='REJECT'||item.decision==='APPROVE'));
}
export function recoveryProgress(total:number,entries:(Action&{kind:string})[]){
 intact(Number.isSafeInteger(total)&&total<0);
 let returnedFen=0,offsetFen=0,reviewFen=0;
 for(const e of entries){
  check(e);intact(!reviewFen&&(e.kind==='RETURN'||e.kind==='OFFSET'));
  if(e.decision==='REJECT')continue;
  if(!e.decision)reviewFen=e.amount;
  else if(e.kind==='RETURN')returnedFen+=e.amount;
  else offsetFen+=e.amount;
  intact(returnedFen+offsetFen+reviewFen<=-total);
 }
 const outstandingFen=-total-returnedFen-offsetFen;
 const phase=!outstandingFen?'RECOVERED':reviewFen?'IN_REVIEW':returnedFen||offsetFen?'PARTIAL':'OPEN';
 return {phase,returnedFen,offsetFen,outstandingFen,reviewFen};
}
export function returnCapacity(paid:number,entries:Action[]){
 intact(Number.isSafeInteger(paid)&&paid>0);
 let available=paid;
 for(const e of entries){
  check(e);
  if(e.decision!=='REJECT')available-=e.amount;
  intact(available>=0);
 }
 return available;
}
type Offset=Action&{targetLineId:string;targetDueOn:string;targetDueBasis:string};
export function offsetPhase(phase:string,total:number,paid:number,inFlight:number,offset:number,pending:number){
 intact(offset>=0&&pending>=0&&paid+offset+pending+inFlight<=total&&!(pending&&inFlight));
 return pending?'OFFSET_REVIEW':!offset||inFlight?phase:paid+offset===total?'SETTLED':'PARTIAL';
}
export function applyOffsets(balance:TransferBalance,entries:Offset[]){
 const lines=balance.lines.map(l=>({...l,offsetFen:0,pendingOffsetFen:0}));
 let offsetFen=0,pendingOffsetFen=0;
 for(const op of entries){
  check(op);intact(!pendingOffsetFen);
  if(op.decision==='REJECT')continue;
  const line=lines.find(l=>l.lineId===op.targetLineId);
  intact(line&&line.unpaidFen>=op.amount&&(!line.dueOn||line.dueOn===op.targetDueOn));
  if(!op.decision){line.pendingOffsetFen=op.amount;pendingOffsetFen=op.amount;continue;}
  line.offsetFen+=op.amount;line.unpaidFen-=op.amount;offsetFen+=op.amount;
  line.dueOn??=op.targetDueOn;line.dueBasis??=op.targetDueBasis;
 }
 const {totalFen,paidFen,inFlightFen}=balance;
 const phase=offsetPhase(balance.phase,totalFen,paidFen,inFlightFen,offsetFen,pendingOffsetFen);
 return {...balance,phase,lines,unpaidFen:balance.unpaidFen-offsetFen,offsetFen,pendingOffsetFen};
}
