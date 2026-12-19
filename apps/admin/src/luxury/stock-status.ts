export type StockIssue={code:string;message:string;target?:string;insuranceType?:string;from?:string;until?:string};
export type VehicleStatus={occupancy?:'FREE'|'OCCUPIED'|'MAINTENANCE';currentValid?:boolean|null;currentTypes?:string[]};
export type CoverageRange={startsAt?:string;endsAt?:string};
export type StockReview={checked:number;free:number;maintenance:number;occupied:number;currentValid:number;issues:StockIssue[]};
const count=(v:unknown):v is number=>Number.isSafeInteger(v)&&Number(v)>=0;
export function validIssues(list:unknown):list is StockIssue[]{
 return Array.isArray(list)&&list.every(row=>typeof row?.code==='string'&&!!row.code&&typeof row.message==='string'&&!!row.message.trim());
}
export function validStock(s:StockReview|undefined|null):s is StockReview{
 return !!s&&[s.checked,s.free,s.maintenance,s.occupied,s.currentValid].every(count)&&s.checked===s.free+s.occupied+s.maintenance&&
  s.currentValid<=s.checked&&validIssues(s.issues);
}
export function beijingSecond(value?:string|null){
 const ms=value&&/(?:Z|[+-]\d{2}:\d{2})$/i.test(value)?Date.parse(value):NaN;
 return Number.isFinite(ms)?new Date(ms+8*3600000).toISOString().slice(0,19).replace('T',' '):'未核实';
}
export function coverageRange(range?:CoverageRange){
 const {startsAt,endsAt}=range??{};
 if(!startsAt||!endsAt||Date.parse(endsAt)-Date.parse(startsAt)!==720*3600000||
   [startsAt,endsAt].some(t=>beijingSecond(t)==='未核实'))return '首月起止时间未核实';
 return beijingSecond(startsAt)+' 至 '+beijingSecond(endsAt)+'（北京时间，截止时刻不含）';
}
export function vehicleStatus(s:VehicleStatus){
 const use=s.occupancy==='FREE'?'车辆空闲':s.occupancy==='OCCUPIED'?'车辆已占用':s.occupancy==='MAINTENANCE'?'维修或保养':'占用情况未核实';
 const current=s.currentValid===true?'当前保险有效':s.currentValid===false?
  s.currentTypes?.includes('COMMERCIAL')?'当前商业险有效，交强险待核对':
  s.currentTypes?.includes('COMPULSORY_TRAFFIC')?'当前交强险有效，商业险待核对':'当前保险待核对':'当前保险未核实';
 return use+' · '+current;
}
export function stockLines(s?:StockReview|null):string[]{
 if(!validStock(s))return ['车源条件未核实'];
 const lines:string[]=[];
 if(s.checked===0&&!s.issues.length)lines.push('未查到匹配的实车');
 if(s.free)lines.push(s.checked===1?'车辆空闲':s.free+' 台空闲');
 if(s.occupied)lines.push(s.checked===1?'车辆已占用':s.occupied+' 台已占用');
 if(s.maintenance)lines.push(s.checked===1?'车辆维修或保养':s.maintenance+' 台维修或保养');
 if(s.currentValid)lines.push(s.checked===1?'当前保险有效':s.currentValid+' 台当前保险有效');
 return [lines.join(' · '),...new Set(s.issues.map(i=>i.message))].filter(Boolean);
}
