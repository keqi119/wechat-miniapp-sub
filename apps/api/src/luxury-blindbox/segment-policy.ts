import {ensure} from '../common/errors';
import {periods,shanghaiDay} from '../usage/rules';

const day=86_400_000;
function verify(ok:unknown):asserts ok{
 ensure(ok,409,'BLIND_BOX_SEGMENT_EVIDENCE','请核对签约期限、用车段、实车交还和上次暂停依据');
}
const valid=(n:number)=>Number.isSafeInteger(n)&&n>=0&&n<Date.UTC(9998,0,1);
const months=(n:number)=>Number.isInteger(n)&&n>=1&&n<=12;
export function serviceBounds(anchor:number,count:number){
 verify(valid(anchor)&&months(count));
 const first=shanghaiDay(new Date(anchor)),shift=anchor-Date.parse(first);
 return periods(first,count).map(p=>({month:p.sequence,start:+p.startDate+shift,end:+p.endDate+shift,
  days:(+p.endDate-+p.startDate)/day}));
}
export function voluntaryKilometers(frozen:number,days:number,total:number){
 verify(Number.isSafeInteger(frozen)&&frozen>0&&Number.isInteger(total)&&total>=28&&total<=31&&
   Number.isInteger(days)&&days>0&&days<=total&&Number.isSafeInteger(frozen*days));
 return Math.ceil(frozen*days/total);
}

type Drive={assignmentId:string;start:number;end:number|null;kind:'SEGMENT_RETURN'|'ROTATION'|'EXCHANGE_RETURN'|'DESIGNATED_RETURN'|null};
type Segment={id:string;months:number;start:number;end:number;drives:Drive[];confirmedUsed?:number};
export type SegmentFacts={effective:number;asOf:number;total:number;kilometers:number;segments:Segment[]};

function replay(s:Segment,context:SegmentFacts,expiresAt:number,ids:Set<string>,available:number){
 const {effective,asOf,kilometers}=context;
 verify(s.id&&months(s.months)&&s.months<=available&&s.start>=effective&&
  s.end===serviceBounds(s.start,s.months).at(-1)!.end&&s.end<=expiresAt);
 const {drives}=s,limit=s.end,first=drives[0]?.start??null,last=drives.at(-1);
 const out={id:s.id,reservedFrom:s.start,reservedMonths:s.months,limit,first};
 const flags:string[]=[];
 const returned=last?.kind==='SEGMENT_RETURN'?last.end:null;
 const gaps:{from:number;to:number}[]=[];
 const recordGap=(from:number,to:number)=>{if(to>from)gaps.push({from,to});};
 for(const [i,d] of drives.entries()){
  verify(d.assignmentId&&!ids.has(d.assignmentId)&&valid(d.start)&&d.start>=s.start&&d.start<limit&&d.start<=asOf);
  ids.add(d.assignmentId);
  verify(d.end===null?d.kind===null&&d===last:
   valid(d.end)&&d.end>d.start&&d.end<=asOf&&d.kind&&
   ['ROTATION','EXCHANGE_RETURN','DESIGNATED_RETURN','SEGMENT_RETURN'].includes(d.kind));
  const prior=drives[i-1];
  if(prior){
   verify(prior.end!==null&&prior.end<=d.start&&prior.kind!=='SEGMENT_RETURN');
   if(d.kind)verify((prior.kind==='EXCHANGE_RETURN')===(d.kind==='DESIGNATED_RETURN'));
   recordGap(prior.end,d.start);
  }else verify(d.kind!=='DESIGNATED_RETURN');
 }
 if(last?.end!=null&&returned===null)recordGap(last.end,Math.min(asOf,limit));
 if(gaps.length)flags.push('GAP');
 const calendar=first===null?[]:serviceBounds(first,s.months);
 if(calendar.length&&calendar.at(-1)!.end>limit)flags.push('SHORT_WINDOW');
 if(returned!==null&&returned>limit)flags.push('LATE_RETURN');
 if(first!==null&&returned===null&&asOf>=limit)flags.push('RETURN_DUE');
 const through=Math.min(limit,returned??asOf);
 const state=first===null?'NOT_DELIVERED':returned!==null?returned<limit?'EARLY_RETURN':'RETURNED':
  last?.end==null?'IN_USE':'BETWEEN_CARS';
 // An observed gap cannot be assigned to the customer. A return alone is
 // never consent to pause, nor proof of a full customer-liable month.
 const list=calendar.map(({month,start:from,end:to,days})=>{
  const stop=Math.min(through,to);
  const missing=gaps.some(g=>g.from<stop&&g.to>from);
  const elapsed=Math.max(stop-from,0);
  const whole=elapsed===days*day;
  const open=returned===null&&through>=from&&through<to&&through<limit;
  const unused=returned!==null&&returned<=from;
  const uncertain=missing||to>limit||!whole&&!open&&through>from&&flags.length>0;
  const eligible=elapsed>0&&!uncertain&&elapsed%day===0?elapsed/day:null;
  const phase=unused?'UNUSED':uncertain?'REVIEW':whole?'FULL':open?'ACTIVE':elapsed?'PARTIAL':'FUTURE';
  const allowance=phase==='FULL'||phase==='ACTIVE'?kilometers:phase==='PARTIAL'&&eligible!==null?
   voluntaryKilometers(kilometers,eligible,days):null;
  return {month,from,to,days,state:phase,allowance,serviceDays:eligible,
   drives:drives.filter(d=>d.start<stop&&(d.end??asOf)>from&&stop>from).length};
 });
 const full=list.filter(m=>m.state==='FULL').length;
 const used=list.filter(m=>m.from<through).length;
 const voluntary=returned!==null&&!flags.length?{used,balance:available-used}:null;
 return {...out,returned,state,flags,full,voluntary,months:list};
}

export function segmentLedger(input:SegmentFacts){
 const {total,effective,kilometers,asOf,segments}=input;
 verify(valid(effective)&&valid(asOf)&&asOf>=effective&&months(total)&&total>=3&&
  Number.isSafeInteger(kilometers)&&kilometers>0&&segments.length>0&&segments.length<=total);
 const expiresAt=serviceBounds(effective,12).at(-1)!.end;
 const drives=new Set<string>(),ids=new Set<string>();
 let priorEnd=effective,available=total;
 const list=segments.map((s,index)=>{
  verify(!ids.has(s.id)&&s.start>=priorEnd);
  ids.add(s.id);
  const row=replay(s,input,expiresAt,drives,available);
  if(s.confirmedUsed!==undefined){
   verify(row.returned!==null&&months(s.confirmedUsed)&&s.confirmedUsed===row.voluntary?.used);
   available-=s.confirmedUsed;
   priorEnd=row.returned;
  }else verify(index===segments.length-1);
  return asOf>=expiresAt?{...row,voluntary:null}:row;
 });
 return {total,minimum:3,kilometers,effective,expiresAt,expired:asOf>=expiresAt,segments:list};
}
