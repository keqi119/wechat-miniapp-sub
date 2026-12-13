import {z} from 'zod';
import {DAY_MS,roundedFen} from '../luxury-scenarios/pricing-types';

const beijingOffset=8*3600000;
const ref=z.string().trim().min(1).max(128).regex(/^[^\u0000-\u001f]+$/);
const instant=z.iso.datetime({offset:true}).refine(s=>/T\d\d:\d\d:\d\d(?:\.\d{1,3})?\+08:00$/.test(s));
const interval={id:ref,startsAt:instant,endsAt:instant.nullable()};
const deployment=z.object({...interval,exitRef:ref.optional()}).strict()
 .refine(s=>Boolean(s.exitRef)===(s.endsAt!==null),'实际退出的时刻和交接凭证须一同填写');
const interruption=z.object({...interval,kind:z.enum(['SUPPLIER','VACANT','PAYABLE','REVIEW']),
 reason:z.string().trim().min(1).max(500),evidenceRef:ref,noticeRef:ref.optional(),
 decisionRef:ref.optional(),restoredRef:ref.optional()}).strict().refine(s=>
 (s.kind==='VACANT'||s.noticeRef)&&
 (!['SUPPLIER','PAYABLE'].includes(s.kind)||s.decisionRef)&&
 (s.kind==='VACANT'?!s.restoredRef:Boolean(s.restoredRef)===(s.endsAt!==null)),
 '请核对通知、责任依据、恢复时刻与恢复凭证');
export const fixedRentRequest=z.object({
 month:z.string().regex(/^[1-9]\d{3}-(0[1-9]|1[0-2])$/),
 deployments:z.array(deployment).min(1).max(64),events:z.array(interruption).max(150),
}).strict();
const ms=z.number().int().nonnegative().max(8640000000000000);
const input=fixedRentRequest.extend({
 startsAt:ms,endsAt:ms,through:ms,monthlyAmountFen:z.number().int().min(1).max(2147483647),
 partialDay:z.enum(['ELAPSED_TIME','AS_SIGNED']),
}).strict();
export type SupplyInput=z.infer<typeof input>;
export type AvailabilityEvent=z.infer<typeof interruption>;
type Slice={
 day:string;startsAt:string;endsAt:string;durationMs:number;deploymentId:string;sourceIds:string[];
 state:'PAYABLE'|'SUSPENDED'|'REVIEW';
 reason:'AVAILABLE'|'VACANT'|'PAYABLE'|'SUPPLIER'|'CONFLICT'|'REVIEW'|'PARTIAL_DAY';
};
const iso=(t:number)=>new Date(t).toISOString();
export function fixedRentMonthBounds(month:string){
 const [y,m]=fixedRentRequest.shape.month.parse(month).split('-').map(Number);
 const start=Date.UTC(y,m-1,1)-beijingOffset,end=Date.UTC(y,m,1)-beijingOffset;
 return {start,end,daysInMonth:(end-start)/DAY_MS};
}
function classify(active:AvailabilityEvent[]):Pick<Slice,'state'|'reason'>{
 const kinds=new Set(active.map(e=>e.kind));
 if(kinds.has('REVIEW'))return {state:'REVIEW',reason:'REVIEW'};
 if(kinds.has('SUPPLIER'))return kinds.size>1?{state:'REVIEW',reason:'CONFLICT'}:{state:'SUSPENDED',reason:'SUPPLIER'};
 return {state:'PAYABLE',reason:kinds.has('VACANT')?'VACANT':kinds.has('PAYABLE')?'PAYABLE':'AVAILABLE'};
}

// A single signed version, VIN and calendar month. Paid, suspended and uncertain
// time form disjoint subsets of actual supply. No booking or receipt is an input.
export function measureFixedRent(raw:SupplyInput){
 const value=input.parse(raw);
 const {month,startsAt,endsAt,monthlyAmountFen,partialDay,through}=value;
 if(endsAt<=startsAt)throw new RangeError('FIXED_RENT_AGREEMENT_PERIOD');
 const {start,end,daysInMonth}=fixedRentMonthBounds(month);
 const seen=new Set<string>();
 function range<T extends z.infer<typeof deployment>|AvailabilityEvent>(s:T){
  const a=Date.parse(s.startsAt),b=s.endsAt===null?Infinity:Date.parse(s.endsAt);
  if(a>=b||a>through||s.endsAt!==null&&b>through)throw new RangeError('FIXED_RENT_EVENT_TIME');
  if(seen.has(s.id))throw new RangeError('FIXED_RENT_SOURCE_REPEAT');
  seen.add(s.id);
  return {a,b,s};
 }
 const deployments=value.deployments.map(range).sort((x,y)=>x.a-y.a);
 if(deployments.some((d,i)=>i>0&&d.a<deployments[i-1].b))throw new RangeError('FIXED_RENT_DEPLOYMENT_OVERLAP');
 const events=value.events.map(range);
 const slices:Slice[]=[];
 for(let d=start;d<end;d+=DAY_MS){
  const day=iso(d+beijingOffset).slice(0,10);
  const parts:Slice[]=[];
  for(const deployment of deployments){
   const a=Math.max(d,startsAt,deployment.a),b=Math.min(d+DAY_MS,endsAt,deployment.b,through);
   if(a>=b)continue;
   const inRange=events.filter(e=>e.a<b&&e.b>a);
   const points=[...new Set([a,b,...inRange.flatMap(e=>[Math.max(a,e.a),Math.min(b,e.b)])])].sort((x,y)=>x-y);
   for(let i=1;i<points.length;i++){
    const from=points[i-1],to=points[i];
    const active=inRange.filter(e=>e.a<to&&e.b>from).map(e=>e.s);
    parts.push({day,startsAt:iso(from),endsAt:iso(to),durationMs:to-from,deploymentId:deployment.s.id,
     sourceIds:active.map(e=>e.id).sort(),...classify(active)});
   }
  }
  if(partialDay==='AS_SIGNED'){
   // Where a fraction has no machine-readable price, neither pay a whole
   // day nor infer a deduction. Keep the underlying sources for both parties.
   const full=parts.reduce((n,p)=>n+p.durationMs,0)===DAY_MS;
   if(!full||new Set(parts.map(p=>p.state)).size>1){
    for(const part of parts)if(part.state!=='REVIEW'){
     part.state='REVIEW';part.reason='PARTIAL_DAY';
    }
   }
  }
  slices.push(...parts);
 }
 const total=(f:(item:Slice)=>boolean)=>slices.reduce((n,p)=>n+(f(p)?p.durationMs:0),0);
 const payableMs=total(p=>p.state==='PAYABLE'),suspendedMs=total(p=>p.state==='SUSPENDED'),reviewMs=total(p=>p.state==='REVIEW');
 const prorate=(duration:number)=>roundedFen(BigInt(monthlyAmountFen)*BigInt(duration),BigInt(end-start));
 const payableFen=prorate(payableMs);
 return {ruleVersion:'C02_BEIJING_TIME_V1' as const,month,monthlyAmountFen,partialDay,
  periodStartAt:iso(start),periodEndAt:iso(end),daysInMonth,completeMonth:through>=end,
  through:iso(Math.min(through,end)),coveredMs:payableMs+suspendedMs+reviewMs,
  payableMs,suspendedMs,reviewMs,vacantMs:total(p=>p.reason==='VACANT'),payableFen,
  reviewCeilingFen:prorate(payableMs+reviewMs)-payableFen,slices};
}
