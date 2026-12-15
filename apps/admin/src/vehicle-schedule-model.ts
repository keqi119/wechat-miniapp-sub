import {inventoryDayOverlaps} from './luxury/inventory-model.ts';

export const labels={
 MAINCAR:'主驾用车',ELECTRIC:'电车用车',SCENE:'场景用车',DRAW:'抽卡用车',OCCUPIED:'用车中',
 MAINTENANCE:'维修保养',RESTRICTED:'限制调配',BOOKED:'已预约',HELD:'已锁定',DISABLED:'停供',EXCLUDED:'豪车排除',
 PROJECTED:'预计归还后',UNKNOWN:'历史未核实',FREE:'空闲',
} as const;
type EventKind=Exclude<keyof typeof labels,'FREE'>;
type Period={startAt:string;endAt:string;kind:EventKind};
type Group={name:string;random:boolean;designated:boolean};
export type Schedule={
 vehicleId:string;revision:number;year:number;asOf:string;current:EventKind[]|null;
 shared:boolean|null;intervals:Period[];
 membership:{electric:boolean;mainPlan:boolean;main:boolean;modelScope?:boolean;scene:boolean;pools:Group[];unverified:boolean}|null;
};
const priority:EventKind[]=['SCENE','DRAW','MAINCAR','ELECTRIC','OCCUPIED','MAINTENANCE','RESTRICTED','BOOKED','HELD','DISABLED','EXCLUDED','PROJECTED','UNKNOWN'];
function timestamp(value:unknown):value is string{
 return typeof value==='string'&&Number.isFinite(Date.parse(value))&&new Date(value).toISOString()===value;
}
export function parseSchedule(raw:unknown,vehicleId:string,revision:number|undefined,year:number):Schedule{
 const r=raw as Schedule,start=new Date(year+'-01-01T00:00:00+08:00').toISOString(),end=new Date((year+1)+'-01-01T00:00:00+08:00').toISOString();
 if(!r||r.vehicleId!==vehicleId||!Number.isSafeInteger(r.revision)||r.revision<0||revision!=null&&r.revision!==revision||r.year!==year)
  throw Error('车辆资料已更新或档期不匹配，请刷新车辆详情。');
 if(!timestamp(r.asOf)||!Array.isArray(r.intervals)||r.intervals.some(i=>!i||!priority.includes(i.kind)||!timestamp(i.startAt)||!timestamp(i.endAt)||
   i.startAt>=i.endAt||i.startAt<start||i.endAt>end))throw Error('档期不完整，请重新读取。');
 const actual=new Set(r.intervals.filter(i=>i.startAt<=r.asOf&&r.asOf<i.endAt).map(i=>i.kind));
 if((r.asOf>=start&&r.asOf<end)?(!Array.isArray(r.current)||r.current.length!==actual.size||
  new Set(r.current).size!==actual.size||r.current.some(k=>!actual.has(k))):r.current!==null)throw Error('当前占用与档期不一致，请重新读取。');
 const m=r.membership;
 if(m===null?r.shared!==null:!m||typeof r.shared!=='boolean'||
    m.modelScope!==undefined&&typeof m.modelScope!=='boolean'||
    [m.main,m.mainPlan,m.scene,m.electric,m.unverified].some(v=>typeof v!=='boolean')||!Array.isArray(m.pools)||
    m.pools.some(p=>!p||typeof p.name!=='string'||!p.name.trim()||typeof p.random!=='boolean'||typeof p.designated!=='boolean'||!p.random&&!p.designated))
  throw Error('参与业务尚未核实，请重新读取。');
 return r;
}
export function displayDateTime(input:string){
 return new Date(Date.parse(input)+8*3600000).toISOString().slice(0,16).replace('T',' ');
}
export function monthShift(day:string,offset:number){
 const [year,month]=day.split('-').map(Number);
 return new Date(Date.UTC(year,month-1+offset,1)).toISOString().slice(0,10);
}
export function scheduleDay(r:Schedule,day:string){
 const overlaps=r.intervals.filter(i=>inventoryDayOverlaps(i,day));
 const confirmed=overlaps.filter(i=>i.kind!=='UNKNOWN');
 const intervals=confirmed.length?confirmed:overlaps;
 const kind:keyof typeof labels=priority.find(k=>intervals.some(row=>row.kind===k))??
  (day<displayDateTime(r.asOf).slice(0,10)?'UNKNOWN':'FREE');
 return {kind,intervals};
}
export function membershipText(s:Schedule){
 const m=s.membership;
 if(!m)return [];
 const lines:string[]=[];
 if(m.electric)lines.push('电车订阅');
 if(m.main)lines.push('已关联主驾商品');
 else if(m.mainPlan)lines.push('已配主驾方案');
 if(m.modelScope)lines.push('主驾车型范围');
 if(m.scene)lines.push('场景换用范围');
 for(const p of m.pools)lines.push(p.name+' · '+[p.random?'随机抽取':'',p.designated?'付费指定':''].filter(Boolean).join('、'));
 if(m.unverified)lines.push('部分商品范围待核对');
 if(!lines.length)lines.push('暂无已核实的业务关联');
 return lines;
}
