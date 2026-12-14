import {ensure} from '../common/errors';
import {flexMillis} from './flex-policy';

type Leg={id:string;startAt:Date;endAt:Date|null};
export type Gap={out:string;back:string;from:number;to:number};
function check(x:unknown):asserts x{
 ensure(x,409,'DRAW_MONTH_GAP','请核对收回与再次交付间隔，不可改写原计费月份');
}

// Only a pair of physical handovers strictly inside the same cumulative
// 30 days extends an existing month. A gap across two months extends neither.
export function monthlyGaps(legs:readonly Leg[],anchor:number):Gap[]{
 let end=anchor+flexMillis.period;
 const gaps:Gap[]=[];
 for(let i=1;i<legs.length;i++){
  const a=legs[i-1],b=legs[i];
  check(a.endAt&&a.endAt<=b.startAt&&a.startAt<a.endAt);
  const from=+a.endAt,to=+b.startAt;
  if(from>=end)break;
  if(from<=anchor||from===to)continue;
  gaps.push({from,to,out:a.id,back:b.id});
  end+=to-from;
 }
 return gaps;
}
export function gapWindow(raw:unknown,anchor:number){
 const gaps:Gap[]=[],used=new Set<string>();
 let cursor=anchor,until=anchor+flexMillis.period;
 if(raw!=null){
  check(Array.isArray(raw)&&raw.length);
  for(const gap of raw){
   check(gap&&Object.keys(gap).sort().join(',')==='back,from,out,to');
   const {out,back,from,to}=gap;
   check(typeof out==='string'&&out&&typeof back==='string'&&back&&out!==back&&!used.has(back)&&
    Number.isSafeInteger(from)&&Number.isSafeInteger(to)&&cursor<from&&from<until&&from<to&&to<8e15);
   gaps.push({out,back,from,to});
   cursor=to;until+=to-from;used.add(back);
  }
 }
 return {gaps,until};
}
