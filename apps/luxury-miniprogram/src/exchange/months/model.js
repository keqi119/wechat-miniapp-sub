// The server owns the ledger. Validate its shape before displaying any quota.
const day=86400000;
const titles={NOT_DELIVERED:'等待交车',IN_USE:'用车中',BETWEEN_CARS:'交接中',EARLY_RETURN:'已提前还车',RETURNED:'本段已还车'};
const phases={UNUSED:'未使用',REVIEW:'待核对',FULL:'已满月',ACTIVE:'使用中',PARTIAL:'提前还车',FUTURE:'未开始'};
const notes={
 GAP:'车辆交接有空档。里程与可用时长由运营核对。',
 SHORT_WINDOW:'实际交车后，完整服务月会超出预约时段。请与运营核对用车安排。',
 LATE_RETURN:'实际收车晚于预约结束，本段时长与费用需另行核对。',
 RETURN_DUE:'预约时段已结束，尚未核对本段收车记录。请联系运营办理交还。'
};
const integer=(n,min=1,max=12)=>Number.isSafeInteger(n)&&n>=min&&n<=max;
const instant=t=>integer(t,0,Date.UTC(9998,0,1));
const number=n=>String(n).replace(/\B(?=(\d{3})+(?!\d))/g,',');
const clock=t=>{
 const local=new Date(t+8*3600000).toISOString();
 return local.slice(0,t%1000?23:t%60000?19:16).replace('T',' ').replace(/-/g,'.');
};
function check(ok){if(!ok)throw Error('用车记录暂时无法核对。');}
function slot(row,index,previous,quota,returned){
 const {month,from,to,state,days,allowance,serviceDays,drives}=row;
 check(month===index+1&&from===previous&&instant(from)&&instant(to)&&to-from===days*day&&
  integer(days,28,31)&&Object.hasOwn(phases,state)&&integer(drives,0,Number.MAX_SAFE_INTEGER)&&
  (serviceDays===null||integer(serviceDays,1,days)));
 const metered=state==='FULL'||state==='ACTIVE';
 const partial=state==='PARTIAL',unused=state==='UNUSED';
 if(state==='FULL')check(serviceDays===days&&drives>0);
 if(state==='FUTURE'||unused)check(!drives&&serviceDays===null);
 if(partial){
  check(returned>from&&returned<to&&drives>0);
  const elapsed=(returned-from)/day;
  check(Number.isInteger(elapsed)?serviceDays===elapsed:serviceDays===null);
 }
 if(unused)check(returned!==null&&returned<=from);
 if(state==='ACTIVE'||state==='FUTURE')check(returned===null);
 const estimate=partial&&serviceDays!==null;
 check(allowance===(metered?quota:estimate?Math.ceil(quota*serviceDays/days):null));
 const basis=metered?'抽卡配车与指定换车里程在本月合并计算，换车不重置额度。':
  estimate?'自愿提前还车按实际用车 '+serviceDays+' 天 ÷ 本月 '+days+' 天试算，里程向上取整。':
  partial?'用车时长含不足整天的部分，需核对后再折算。':
  unused?'本段已交还车辆，这个月尚未使用。':
  state==='FUTURE'?'本月尚未开始，额度按约定核对。':'本月交接或预约时段待核对，暂不显示额度。';
 return {month,state,label:phases[state],start:clock(from),end:clock(to),range:clock(from).slice(5,10)+' – '+clock(to).slice(5,10),
  days,detail:basis,cars:drives?'本月有 '+drives+' 段用车记录':'',
  quota:allowance?number(allowance)+' 公里':unused?'未使用':state==='FUTURE'?'未开始':'待核对',estimate};
}

function calendar(raw){
 const {total,effective,expiresAt,minimum,expired,kilometers,segments}=raw;
 check(integer(total,3)&&minimum===3&&integer(kilometers,1,Math.floor(Number.MAX_SAFE_INTEGER/31))&&
  instant(effective)&&instant(expiresAt)&&effective<expiresAt&&typeof expired==='boolean'&&
  !('orderId' in raw)&&Array.isArray(segments)&&segments.length===1);
 const s=segments[0];
 const {first,returned,reservedFrom,limit,reservedMonths,state,flags,voluntary,months}=s;
 check(!('id' in s)&&Object.hasOwn(titles,state)&&integer(reservedMonths,1,total)&&
  instant(reservedFrom)&&instant(limit)&&reservedFrom>=effective&&limit>reservedFrom&&limit<=expiresAt&&
  Array.isArray(flags)&&flags.every(key=>Object.hasOwn(notes,key))&&new Set(flags).size===flags.length&&
  Array.isArray(months)&&months.length===(first===null?0:reservedMonths));
 check(first===null?state==='NOT_DELIVERED':instant(first)&&first>=reservedFrom&&first<limit&&state!=='NOT_DELIVERED');
 check(returned===null?!['RETURNED','EARLY_RETURN'].includes(state):instant(returned)&&first!==null&&
  returned>first&&state===(returned<limit?'EARLY_RETURN':'RETURNED'));
 const list=months.map((row,i)=>slot(row,i,i?months[i-1].to:first,kilometers,returned));
 const used=months.filter(m=>m.from<returned).length;
 check(voluntary===null||!expired&&!flags.length&&returned!==null&&voluntary.used===used&&voluntary.balance===total-used);
 const current=list.find(m=>m.state==='ACTIVE')||list.find(m=>m.state==='REVIEW')||
  list.find(m=>m.state==='PARTIAL')||list.filter(m=>m.state==='FULL').pop();
 return {
  total,minimum,reservedMonths,status:expired?'合同已届满':titles[state],expired,
  first:first===null?'待交车':clock(first),returned:returned===null?'':clock(returned),
  limit:clock(limit),reservedFrom:clock(reservedFrom),expiresAt:clock(expiresAt),basis:'每月 '+number(kilometers)+' 公里',
  focus:current?.month||0,months:list,notices:flags.map(k=>notes[k]),
  trial:voluntary?{used:voluntary.used,balance:voluntary.balance}:null
 };
}
module.exports={calendar};
