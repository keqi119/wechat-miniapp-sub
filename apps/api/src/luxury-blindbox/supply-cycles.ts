import {blindBoxR4RuleVersion} from './r4-documents';
import {flexRule} from './flex-policy';
import {ensure} from '../common/errors';

type Window={startsAt:Date;endsAt:Date};
export function blindBoxSupplyWindows(ruleVersion:string,segment:Window):Window[]{
 const {startsAt,endsAt}=segment;
 ensure(startsAt<endsAt,409,'BLIND_BOX_SUPPLY_WINDOW','有效供车区间不完整');
 if(ruleVersion!==blindBoxR4RuleVersion&&ruleVersion!==flexRule)return [{startsAt,endsAt}];
 const windows:Window[]=[];
 for(let start=+startsAt;start<+endsAt;start+=720*3_600_000){
  windows.push({startsAt:new Date(start),endsAt:new Date(Math.min(+endsAt,start+720*3_600_000))});
 }
 return windows;
}

/** Retain every possible first VIN with a complete path of alternating, real cars. */
export function viableInitialVehicles(available:string[][]){
 let next=new Set(available.at(-1));
 for(let i=available.length-2;i>=0;i--){
  if(!next.size)return [];
  const sole=next.size===1?next.values().next().value:undefined;
  next=new Set(available[i].filter(id=>id!==sole));
 }
 return [...next];
}
