import {beijingInstant,type Custody} from './blind-box-custody-model.ts';

type Delivery=Pick<Custody,'id'|'orderId'|'deliveredAt'|'returnedAt'|'segmentEndAt'>;
type Period={startsAt:string;days:number};
type Scope={orderId:string;custodyId:string;startsAt:string;endsAt:string;checkedAt:string;canPay:false;locked:false};
type Choice={modelId:string;label:string;year:number;availabilityHash:string};
export type DesignatedOptions=Scope&{items:Choice[]};
export type DesignatedPreview=Scope&{
 kind:'R4_DESIGNATED_PREVIEW';sourceHash:string;
 target:Omit<Choice,'availabilityHash'>&{vehicleId:string;lessorId:string;lessorName:string;requiresB03:boolean};
 returnPlan:{kind:'END_SEGMENT'|'ORIGINAL_MODEL'|'PACKAGE_REDRAW';startsAt?:string;endsAt?:string;modelCount?:number};
 quote:{chargeDays:number;dailyDesignatedFen:number;designatedFeeFen:number;serviceFeeFen:number;transportFen:number;totalFen:number};
};
const digest=(v:unknown)=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
const text=(v:unknown)=>typeof v==='string'&&!!v.trim();
const validDate=(v:unknown)=>typeof v==='string'&&Number.isFinite(Date.parse(v));
const samePeriod=(result:Scope,row:Delivery,period:Period)=>result?.orderId===row.orderId&&result.custodyId===row.id&&
 !row.returnedAt&&result.locked===false&&result.canPay===false&&validDate(result.checkedAt)&&
 Date.parse(result.startsAt)===Date.parse(period.startsAt)&&Date.parse(result.endsAt)===Date.parse(period.startsAt)+period.days*86400000;
export function designatedPeriod(row:Delivery,start:string,duration:string){
 const startsAt=beijingInstant(start),days=Number(duration),ms=Date.parse(startsAt);
 if(row.returnedAt||!Number.isInteger(days)||days<3||days>14||ms<Date.parse(row.deliveredAt)||ms+days*86400000>Date.parse(row.segmentEndAt))
  throw Error('请选择使用中车辆，本次换用须在当前用车段内持续 3 至 14 个完整用车日。');
 return {startsAt,days};
}
export function designatedQuery(period:Period,item:Choice,region:string,meters:string,fileId:string){
 if(!item||!text(item.modelId)||!digest(item.availabilityHash))throw Error('请重新核对换用车型和档期。');
 if(!['INSIDE_OUTER_RING','OUTSIDE_OUTER_RING'].includes(region)||!/^(0|[1-9]\d{0,9})$/.test(meters)||Number(meters)>2147483647||
   (region==='OUTSIDE_OUTER_RING'&&!Number(meters)))throw Error('请核实上海外环区域及单程运距，外环外须超过 0 米。');
 if(!text(fileId))throw Error('请上传本次运距依据。');
 return new URLSearchParams({startsAt:period.startsAt,days:String(period.days),modelId:item.modelId,
  availabilityHash:item.availabilityHash,region,distanceMeters:meters,distanceEvidenceId:fileId});
}
export function readDesignatedOptions(raw:unknown,row:Delivery,period:Period){
 const result=raw as DesignatedOptions;
 if(!samePeriod(result,row,period)||!Array.isArray(result.items)||result.items.some(v=>!text(v?.modelId)||!text(v.label)||!Number.isInteger(v.year)||!digest(v.availabilityHash)))
  throw Error('候选车型与本单用车记录或日期不一致，请重新核验。');
 return result;
}
export function readDesignatedPreview(raw:unknown,row:Delivery,period:Period,item:Choice){
 const result=raw as DesignatedPreview,q=result?.quote,t=result?.target,back=result?.returnPlan;
 if(!samePeriod(result,row,period)||result.kind!=='R4_DESIGNATED_PREVIEW'||!digest(result.sourceHash)||
    t?.modelId!==item.modelId||t.year!==item.year||!text(t.label)||!text(t.vehicleId)||!text(t.lessorId)||!text(t.lessorName)||typeof t.requiresB03!=='boolean')
  throw Error('试算与本单、已选车型或日期不符，请重新核验。');
 if(Date.parse(result.endsAt)===Date.parse(row.segmentEndAt)?back?.kind!=='END_SEGMENT':
    !['ORIGINAL_MODEL','PACKAGE_REDRAW'].includes(back?.kind)||!validDate(back.startsAt)||!validDate(back.endsAt)||
    Date.parse(back.startsAt!)!==Date.parse(result.endsAt)||Date.parse(back.endsAt!)<=Date.parse(result.endsAt)||
    Date.parse(back.endsAt!)>Date.parse(row.segmentEndAt)||!Number.isInteger(back.modelCount)||Number(back.modelCount)<1)
  throw Error('请重新核对本段返程供给。');
 if(q?.chargeDays!==period.days||![q.dailyDesignatedFen,q.designatedFeeFen,q.serviceFeeFen,q.transportFen,q.totalFen].every(f=>Number.isSafeInteger(f)&&f>=0)||
    q.dailyDesignatedFen*q.chargeDays!==q.designatedFeeFen||q.designatedFeeFen+q.serviceFeeFen+q.transportFen!==q.totalFen)
  throw Error('试算金额不完整，请重新核对费用。');
 return result;
}
