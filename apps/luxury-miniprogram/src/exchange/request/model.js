const {featureFor}=require('../../services/vehicle-presentation');
const day=86400000,minute=60000;
const states={REQUESTED:'等待确认',CANCELLED:'已撤回',DECLINED:'暂无法安排',EXPIRED:'已过换出时间',CLOSED:'已关闭'};
const returns={ORIGINAL_MODEL:'返程优先安排原车型，不保证同一辆车。',PACKAGE_REDRAW:'返程将在原套餐内免费抽卡。',END_SEGMENT:'本段到期，直接归还指定车。'};
const id=v=>typeof v==='string'&&/^[\w-]{1,128}$/.test(v);
const line=(s,max)=>typeof s==='string'&&s.trim()&&s.length<=max&&!/[\x00-\x1f\x7f]/.test(s);
function check(ok,msg='暂时无法核对指定换车信息，请刷新。'){if(!ok)throw Error(msg);}
const time=s=>{check(typeof s==='string'&&/(Z|[+-]\d\d:\d\d)$/.test(s)&&Number.isFinite(Date.parse(s)));return Date.parse(s);};
const local=s=>new Date(time(s)+8*3600000).toISOString().slice(0,16).replace('T',' ');
function instant(date,clock){
 const iso=date+'T'+clock+':00+08:00';
 check(/^\d{4}-\d{2}-\d{2}$/.test(date)&&/^([01]\d|2[0-3]):[0-5]\d$/.test(clock)&&Number.isFinite(Date.parse(iso))&&
  local(iso)===date+' '+clock,'请重新选择换出日期和时间。');
 return new Date(iso).toISOString();
}
function shortTime(s){const t=local(s);return t.slice(5,7)+'月'+t.slice(8,10)+'日 '+t.slice(11);}
function yuan(n){return String(n/100).replace(/\B(?=(\d{3})+(?!\d))/g,',');}
function selection(state,fields){
 const c=state.current,now=time(state.checkedAt),last=time(c.latestStartAt);
 const nextHour=(Math.floor(now/3600000)+1)*3600000;
 const first=Math.min(nextHour,Math.floor(last/minute)*minute);
 const [date,clock]=local(new Date(first).toISOString()).split(' ');
 const f=fields||{date,time:clock,days:3};
 check(Number.isInteger(f.days)&&f.days>=3&&f.days<=14,'每次可换用 3 至 14 天。');
 const startsAt=instant(f.date,f.time),starts=time(startsAt),end=starts+f.days*day;
 const problem=starts<=now?'请把换出时间设在当前时间之后。':starts>time(c.rotationDueAt)?
  '请选择本次轮换截止前的换出时间。':end>time(c.segmentEndAt)?'已超出本段归还日期，请减少天数或提前换出。':'';
 const max=Math.min(+time(c.rotationDueAt),time(c.segmentEndAt)-f.days*day,last);
 return {date:f.date,time:f.time,days:f.days,startsAt,ends:shortTime(new Date(end).toISOString()),problem,
  firstDate:local(state.checkedAt).slice(0,10),lastDate:local(c.latestStartAt).slice(0,10),
  latest:max<=now?'本段剩余时长不足':shortTime(new Date(max).toISOString())};
}
function fees(v){
 check(v.canPay===false&&v.locked===false&&Number.isInteger(v.days)&&v.days>=3&&v.days<=14&&
  time(v.endsAt)-time(v.startsAt)===v.days*day&&v.dailyFen===99900&&v.serviceFeeFen===80000&&
  v.designatedFeeFen===v.dailyFen*v.days&&v.subtotalFen===v.designatedFeeFen+v.serviceFeeFen);
 return {days:v.days,start:shortTime(v.startsAt),end:shortTime(v.endsAt),daily:yuan(v.dailyFen),fee:yuan(v.designatedFeeFen),
  service:yuan(v.serviceFeeFen),subtotal:yuan(v.subtotalFen)};
}
function vehicle(v){
 check(id(v?.modelId)&&line(v.label,1001)&&Number.isInteger(v.year)&&v.year>1900&&v.year<=2100&&
  Object.hasOwn(returns,v.returnKind)&&typeof v.fromOriginalPool==='boolean');
 const [brand,...name]=v.label.trim().split(/\s+/);
 const image=featureFor([{brand,name:name.join(' '),modelYear:v.year}])?.cover||'';
 return {modelId:v.modelId,label:v.label,year:v.year,image,pool:v.fromOriginalPool?'原套餐':'跨套餐',back:returns[v.returnKind]};
}
function readOptions(raw,orderId,query){
 check(raw?.orderId===orderId&&raw.custodyId===query.custodyId&&raw.days===query.days&&
  time(raw.startsAt)===time(query.startsAt)&&time(raw.checkedAt)<time(raw.startsAt)&&Array.isArray(raw.items));
 const ids=new Set();
 const items=raw.items.map(v=>{
  const view=vehicle(v);
  check(!ids.has(view.modelId)&&/^[0-9a-f]{64}$/.test(v.availabilityHash));ids.add(view.modelId);
  return {...view,availabilityHash:v.availabilityHash};
 });
 return {...fees(raw),items};
}
function readRecord(v,orderId){
 check(v?.orderId===orderId&&id(v.id)&&id(v.custodyId)&&Object.hasOwn(states,v.status)&&
  Number.isSafeInteger(v.revision)&&v.revision>=0&&line(v.outboundLocation,160)&&line(v.returnLocation,160));
 return {...vehicle(v),...fees(v),id:v.id,revision:v.revision,status:v.status,statusText:states[v.status],
  created:local(v.createdAt),outboundLocation:v.outboundLocation,returnLocation:v.returnLocation,reason:v.reason||''};
}
function readList(raw,orderId){
 check(id(orderId)&&raw?.orderId===orderId&&Array.isArray(raw.items));
 const now=time(raw.checkedAt),c=raw.current;
 const seen=new Set(),requests=[],items=[];
 for(const r of raw.items){
  const v=readRecord(r,orderId);
  check(!seen.has(v.id));seen.add(v.id);
  if(v.status==='REQUESTED'){check(time(r.startsAt)>now);requests.push(v);}else items.push(v);
 }
 check(requests.length<=1&&!(requests.length&&c));
 if(c)check(id(c.custodyId)&&time(c.latestStartAt)>now&&time(c.latestStartAt)<=time(c.rotationDueAt)&&
  time(c.latestStartAt)+3*day<=time(c.segmentEndAt));
 return {checkedAt:raw.checkedAt,current:c||null,pending:requests[0]||null,items,message:raw.message||''};
}
module.exports={instant,local,selection,readList,readOptions,readRecord,line};
