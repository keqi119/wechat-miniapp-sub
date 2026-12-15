const {featureFor}=require('../../services/vehicle-presentation');
const day=86400000,minute=60000;
const states={CONFIRMED:'已预付 · 待交接',REQUESTED:'等待确认',CANCELLED:'已撤回',DECLINED:'暂无法安排',EXPIRED:'已过换出时间',CLOSED:'已关闭'};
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
 return {date:f.date,time:f.time,days:f.days,startsAt,estimate:yuan(99900*f.days+80000),
  paidThrough:c.paidUntil?shortTime(c.paidUntil):'',needsAdvance:!!c.paidUntil&&end>time(c.paidUntil),ends:shortTime(new Date(end).toISOString()),problem,
  firstDate:local(state.checkedAt).slice(0,10),lastDate:local(c.latestStartAt).slice(0,10),
  latest:max<=now?'本段剩余时长不足':shortTime(new Date(max).toISOString())};
}
function fees(v,held=false){
 check(v.canPay===false&&v.locked===held&&Number.isInteger(v.days)&&v.days>=3&&v.days<=14&&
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
function heldFees(v){
 const o=v.offer;
 const booked=v.status==='CONFIRMED';
 if(o?.status==='COMPLETED'){
  check(v.status==='CLOSED'&&v.revision===2&&o.revision===2&&v.locked===false&&o.canPay===false&&id(o.id)&&['RETURNED','RESTORED','PAUSED'].includes(v.transferStage));
  return {held:false};
 }
 if(o?.status==='CANCELLED'){
  check(v.status==='CANCELLED'&&v.revision===2&&o.revision===2&&v.locked===false&&o.canPay===false&&id(o.id));
  return {held:false,paidCancellation:true};
 }
 if(!o){check(!booked&&v.locked===false);return {held:false};}
 check(id(o.id)&&Number.isSafeInteger(o.revision)&&o.revision>=0&&/^[a-f0-9]{64}$/.test(o.sourceHash)&&
  o.canPay===false&&['HELD','RELEASED','EXPIRED','CONFIRMED'].includes(o.status)&&booked===(o.status==='CONFIRMED')&&v.locked===(o.status==='HELD'||booked)&&
  time(o.createdAt)<time(o.expiresAt)&&time(o.expiresAt)<=time(v.startsAt));
 if(!v.locked)return {held:false,note:o.status==='EXPIRED'?'预留已到期，平台将重新核对车源。':
  '预留已释放。'+(line(o.reason,240)?o.reason:'请等待平台重新核对。')};
 check(booked?v.revision===1&&o.revision===1:v.status==='REQUESTED');
 return {held:true,booked,offerId:o.id,...costs(o,v.subtotalFen)};
}
function costs(o,subtotalFen){
 const inside=o.region==='INSIDE_OUTER_RING',meters=o.distanceMeters;
 check(line(o.lessorName,250)&&typeof o.requiresB03==='boolean'&&Object.hasOwn(returns,o.returnKind)&&
  (inside||o.region==='OUTSIDE_OUTER_RING'&&meters>0)&&Number.isSafeInteger(meters)&&meters>=0&&meters<=2147483647&&
  o.transportFen===(inside?0:Math.floor((meters*750+500)/1000))&&o.totalFen===subtotalFen+o.transportFen);
 const amount=n=>yuan(n)+(n%100===0?'':n%10===0?'0':'');
 return {inside,expires:shortTime(o.expiresAt),expiresAt:o.expiresAt,lessor:o.lessorName,cross:o.requiresB03,
  transport:amount(o.transportFen),total:amount(o.totalFen),back:returns[o.returnKind],
  distance:inside?'上海外环内':'外环外 · 单程 '+(meters/1000)+' 公里'};
}
const milestones={
 ORIGINAL_RETURNED:['原车已交还','等待指定车交付，现场核对实车后再确认。'],
 PUBLISHED:['待核对交付','请查验实车、里程和现场凭据。如有出入，可在交付记录提出异议。'],
 OBJECTION_SUBMITTED:['交付记录待更正','已收到你的意见，请等待交付人员更新记录。'],
 CUSTOMER_CONFIRMED:['等待交付完成','你已确认交付凭据，等待现场人员办结。'],
 IN_USE:['指定车使用中','请按约定时间和地点归还指定车。'],
 RETURN_DUE:['指定车已归还','请按约定办理返程，收车凭据已留存。'],
 RESTORED:['返程车已交付','本次换车已完成，继续使用原订阅。'],
 PAUSED:['已交还并暂停','本次已直接交还指定车，无需再接返程车。恢复用车时，从原套餐重新抽取。'],
 RETURNED:['交接已完成','指定车已归还，费用另行结算。'],
};
function readProgress(v,quote){
 const stage=v.transferStage,records=v.handovers;
 if(stage===undefined){check(!records&&!v.recovery);return null;}
 check((quote.booked||v.status==='CLOSED')&&Object.hasOwn(milestones,stage)&&Array.isArray(records));
 const legs=['ORIGINAL_RETURN','DESIGNATED_DELIVERY','DESIGNATED_RETURN'],names=['交还原车','接收指定车','交还指定车'];
 const length=stage==='ORIGINAL_RETURNED'?1:['RETURN_DUE','RETURNED','RESTORED','PAUSED'].includes(stage)?3:2;
 check(length===records.length&&new Set(records.map(x=>x.id)).size===length&&(['RETURNED','RESTORED','PAUSED'].includes(stage))===(v.status==='CLOSED'));
 let at=0;
 const steps=legs.slice(0,length).map((leg,i)=>{
  const h=records.find(r=>r.leg===leg);
  const status=i===1&&length===2&&stage!=='IN_USE'?stage:'COMPLETED';
  check(id(h?.id)&&h.status===status&&Number.isSafeInteger(h.revision)&&h.revision>0&&time(h.actualAt)>=at);
  at=time(h.actualAt);
  return {id:h.id,label:names[i],date:shortTime(h.actualAt),done:status==='COMPLETED'};
 });
 const back=v.recovery;
 if(v.pauseAt!=null)check(stage==='IN_USE'&&!back&&Number.isSafeInteger(v.pauseAt)&&v.pauseAt>0&&v.pauseAt<=time(v.endsAt));
 const labels={READY:'查看返程安排',DRAWN:'核对返程车辆',CONFIRMED:stage==='RESTORED'?'查看返程记录':'查看返程交接'};
 if(back)check(['IN_USE','RETURN_DUE','RESTORED'].includes(stage)&&v.offer?.returnKind!=='END_SEGMENT'&&id(back.id)&&Object.hasOwn(labels,back.status));
 if(stage==='RESTORED')check(back?.status==='CONFIRMED');
 return {steps,paused:stage==='PAUSED',title:milestones[stage][0],note:v.pauseAt?'已约 '+shortTime(new Date(v.pauseAt).toISOString())+' 交还指定车，实际收车后暂停，无需再接返程车。':milestones[stage][1],returnId:back?.id||'',returnAction:back?labels[back.status]:'',reviewId:stage==='PUBLISHED'?steps[1].id:''};
}
function readRecord(v,orderId){
 check(v?.orderId===orderId&&id(v.id)&&id(v.custodyId)&&Object.hasOwn(states,v.status)&&
  Number.isSafeInteger(v.revision)&&v.revision>=0&&line(v.outboundLocation,160)&&line(v.returnLocation,160));
 const quote=heldFees(v),progress=readProgress(v,quote);
 return {...vehicle(v),...fees(v,quote.held),...quote,id:v.id,revision:v.revision,status:v.status,settlement:id(v.settlement)?v.settlement:'',progress,statusText:progress?progress.title:quote.paidCancellation?'已取消':quote.held&&!quote.booked?'车源已预留':states[v.status],
  created:local(v.createdAt),outboundLocation:v.outboundLocation,returnLocation:v.returnLocation,reason:v.reason||''};
}
function readList(raw,orderId){
 check(id(orderId)&&raw?.orderId===orderId&&Array.isArray(raw.items));
 const now=time(raw.checkedAt),c=raw.current;
 const seen=new Set(),requests=[],items=[];
 for(const r of raw.items){
  check(r?.transferStage!=='PAUSED'&&r?.pauseAt==null||raw.ruleVersionId==='BLIND_BOX_FLEX_30D_V1');
  const v=readRecord(r,orderId);
  check(!seen.has(v.id));seen.add(v.id);
  if(v.booked)requests.push(v);
  else if(v.status==='REQUESTED'){check(time(r.startsAt)>now&&(!v.held||time(v.expiresAt)>now));requests.push(v);}else items.push(v);
 }
 check(requests.length<=1&&!(requests.length&&c));
 if(c)check(id(c.custodyId)&&(c.paidUntil===undefined||time(c.paidUntil)>now)&&time(c.latestStartAt)>now&&time(c.latestStartAt)<=time(c.rotationDueAt)&&
  time(c.latestStartAt)+3*day<=time(c.segmentEndAt));
 const records=items.filter(i=>i.settlement);
 const first=records.find(i=>i.settlement!=='APPROVE')||records[0];
 const followup=first?{id:first.id,label:first.label,more:records.length-1}:null;
 const recentPause=!c&&!requests.length&&items[0]?.progress?.paused?{id:items[0].id,label:items[0].label}:null;
 return {recentPause,followup,flex:raw.ruleVersionId==='BLIND_BOX_FLEX_30D_V1',paymentReview:raw.items.some(r=>r.paymentReview===true),checkedAt:raw.checkedAt,current:c||null,pending:requests[0]||null,items,message:raw.message||''};
}
module.exports={costs,fees,id,instant,local,selection,readList,readOptions,readRecord,line};
