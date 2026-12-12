import {restorationExitEligible} from './restoration-policy';
import {ensure} from '../common/errors';
import {calculateScenarioException,type ExceptionFacts,type ResponsibilitySegment} from './exception-policy';
import {DAY_MS,roundedFen} from './pricing-types';

export type RemedyExtension={at:number;returnAt:number;sourceId:string;dailyUpgradeFen:number;chargeStartAt:number};
type Possession=NonNullable<Extract<ResponsibilitySegment,{kind:'PLATFORM_RESTORE_DELAY'}>['temporaryVehicle']>;
export function calculateRemedyTimeline(base:ExceptionFacts,extensions:RemedyExtension[],possessions:Possession[]){
 const result=calculateScenarioException({...base,segments:[]});
 let total=0n,display=0n,continuousFrom:number|null=null,previousEnd=-1;
 const epochs=[{at:base.effectiveReturnAt,returnAt:base.effectiveReturnAt,sourceId:base.effectiveReturnSourceId,dailyUpgradeFen:base.dailyUpgradeFen},...extensions];
 const boundaries=possessions.flatMap(t=>[Math.max(t.acceptedAt,t.deliveredAt),t.endedAt??base.asOf]);
 for(const [index,epoch] of epochs.entries()){
  if(index>0&&base.policyVersion==='LUXURY_SCENE_V2')continuousFrom=null;
  const from=Math.max(epoch.at,epoch.returnAt),until=Math.min(base.asOf,epochs[index+1]?.at??base.asOf);
  result.effectiveReturnSourceId=epoch.sourceId;
  if(from>=until)continue;
  const disposition=epoch.returnAt===base.serviceEndAt?(base.serviceScope==='SEGMENT'||base.returnDisposition==='END_SEGMENT'?'END_SEGMENT':'END_SUBSCRIPTION'):'RESTORE_MAINCAR';
  for(const segment of base.segments){
   const start=Math.max(from,segment.startAt),end=Math.min(until,segment.endAt);
   if(start>=end)continue;
   if(disposition!=='RESTORE_MAINCAR'&&index>0&&['PLATFORM_RESTORE_DELAY','CUSTOMER_DEFERRED_HANDOVER'].includes(segment.kind))continue;
   const cuts=[...new Set([start,...boundaries,...extensions.map(v=>v.chargeStartAt),end].filter(x=>x>=start&&x<=end))].sort((a,b)=>a-b);
   for(let j=1;j<cuts.length;j++){
    const startAt=cuts[j-1],endAt=cuts[j];
    const active=possessions.filter(t=>Math.max(t.acceptedAt,t.deliveredAt)<=startAt&&(t.endedAt??Infinity)>startAt);
    ensure(active.length<=1,409,'TEMPORARY_OVERLAP');
    const vehicle=active[0],piece={...segment,startAt,endAt,...(vehicle&&segment.kind==='PLATFORM_RESTORE_DELAY'?{temporaryVehicle:vehicle}:{})};
    const covered=extensions.some(e=>e.chargeStartAt<=startAt&&endAt<=e.returnAt);
    const priced=calculateScenarioException({...base,segments:[piece],effectiveReturnAt:epoch.returnAt,effectiveReturnSourceId:epoch.sourceId,returnDisposition:disposition,
     dailyUpgradeFen:covered?0:epoch.dailyUpgradeFen,graceUsedMs:result.graceUsedMs,
     occupiedMonthlyFen:vehicle?.monthlyFen??base.occupiedMonthlyFen,actualReturnAt:vehicle?vehicle.endedAt:base.actualReturnAt});
    ensure(startAt>=previousEnd,409,'EXCEPTION_INTERVAL_INVALID');
    continuousFrom=segment.kind==='PLATFORM_RESTORE_DELAY'?(continuousFrom!==null&&previousEnd===startAt?continuousFrom:startAt):null;
    previousEnd=endAt;result.graceUsedMs=priced.graceUsedMs;
    for(const l of priced.lines){total+=BigInt(l.numerator);display+=BigInt(l.displayFen);result.lines.push(l);}
   }
  }
 }
 result.netFen=roundedFen(total,BigInt(30*DAY_MS));result.roundingAdjustmentFen=Number(BigInt(result.netFen)-display);
 result.qualifiesForExit=restorationExitEligible(base,continuousFrom,previousEnd,!!result.stopSource)&&epochs.at(-1)!.returnAt<=base.asOf;
 return result;
}
