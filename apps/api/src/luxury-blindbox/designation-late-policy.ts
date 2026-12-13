import {z} from 'zod';
import {ensure} from '../common/errors';
import {initialId} from './initial-input';
import type {LateAuthority} from './designation-terms';

export const lateBillType='BLIND_BOX_DESIGNATION_LATE';
const stamp=z.iso.datetime({offset:true}).transform(value=>new Date(value).toISOString());
const interval=z.object({
 startsAt:stamp,endsAt:stamp,
 kind:z.enum(['CUSTOMER','CANNOT_RECEIVE','SUPPLIER','AGREED','SETTLED','UNVERIFIED']),
 reason:z.string().trim().min(1).max(500),
 evidenceFileId:initialId,
}).strict();
export const lateInput=z.object({intervals:z.array(interval).max(100)}).strict();
export const lateConfirm=lateInput.extend({sourceHash:z.string().regex(/^[a-f0-9]{64}$/),confirmed:z.literal(true)});
export type LateRow=z.infer<typeof interval>;

// B01 15.1: one unreturned designated VIN, no re-pricing after the agreed return.
// Only proven, attributable instants count. Gaps and conflicting exclusions never count.
export function assessLate(due:number,returned:number,intervals:LateRow[]){
 const rows=intervals.map(r=>({start:Date.parse(r.startsAt),end:Date.parse(r.endsAt),kind:r.kind}));
 ensure(Number.isSafeInteger(due)&&Number.isSafeInteger(returned)&&due<returned&&
  rows.every(r=>due<=r.start&&r.start<r.end&&r.end<=returned),409,'BLIND_BOX_DESIGNATION_LATE_PERIOD',
  '请在约定归还到实际收车之间核对时段，按时还车无需办理');
 const cuts=[...new Set([due,returned,...rows.flatMap(r=>[r.start,r.end])])].sort((a,b)=>a-b);
 let attributableMs=0;
 const spans:{startsAt:string;endsAt:string;kind:LateRow['kind']}[]=[];
 for(let i=1;i<cuts.length;i++){
  const start=cuts[i-1],end=cuts[i];
  const covering=rows.filter(r=>r.start<=start&&r.end>=end);
  const kind=covering.find(r=>r.kind!=='CUSTOMER')?.kind??covering[0]?.kind??'UNVERIFIED';
  if(kind==='CUSTOMER')attributableMs+=end-start;
  const prior=spans.at(-1),endsAt=new Date(end).toISOString();
  if(prior?.kind===kind)prior.endsAt=endsAt;
  else spans.push({startsAt:new Date(start).toISOString(),endsAt,kind});
 }
 const graceMs=Math.min(attributableMs,3600000),billableMs=attributableMs-graceMs;
 const amountFen=Number((BigInt(billableMs)*100000n+43200000n)/86400000n);
 ensure(amountFen<=2147483647,409,'BLIND_BOX_DESIGNATION_LATE_PERIOD','计算金额超出可受理范围，请先核对日期');
 return {dueAt:new Date(due).toISOString(),returnedAt:new Date(returned).toISOString(),spans,attributableMs,
  graceMs,billableMs,excludedMs:returned-due-attributableMs,dailyFen:100000,amountFen};
}

export function lateCollection(authority:LateAuthority|undefined,amountFen:number,at:string){
 if(!amountFen)return 'ZERO';
 if(!authority)return 'NO_AUTHORITY';
 if(amountFen>authority.limitFen)return 'OVER_LIMIT';
 if(!(Date.parse(authority.endsAt)>Date.parse(at)))return 'EXPIRED';
 return 'AUTHORIZED';
}
