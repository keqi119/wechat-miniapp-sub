const {clock}=require('../months/model');
const hour=3600000,day=24*hour;
const status={
 AVAILABLE:'原车留用',REQUESTED:'等待平台报价',OFFERED:'请核对报价',AWAITING_SIGNATURE:'等待各方签署',
 REVIEW:'等待人工核对',EFFECTIVE:'留用已生效',DECLINED:'留用未通过',UNAVAILABLE:'留用与结算',EXPIRED:'已过轮换时间'
};
const stamp=x=>Number.isSafeInteger(x)&&x>0&&x<8e15;
function check(ok){if(!ok)throw Error('留用时间或金额有变化，请重新核对。');}
const date=t=>clock(t).slice(0,10).replace(/\./g,'-');
function cost(ms){
 const fen=Math.floor((ms*99900+day/2)/day);
 check(Number.isSafeInteger(ms*99900)&&ms>0);
 return fen;
}
function draft(d,t){
 check(stamp(t)&&t>d.start&&t<=d.through);
 const ms=t-d.start;
 const duration=[Math.floor(ms/day),Math.floor(ms/hour)%24,Math.floor(ms/60000)%60]
  .map((n,i)=>n?n+[' 天',' 小时',' 分钟'][i]:'').filter(Boolean).join(' ');
 return {...d,date:date(t),time:clock(t).slice(11,16),endText:clock(t),selected:t,
  span:ms===2*hour?'2':ms===12*hour?'12':ms===day?'24':'',total:(cost(ms)/100).toFixed(2),
  duration:[duration,ms%60000?Number((ms%60000/1000).toFixed(3))+' 秒':''].filter(Boolean).join(' ')};
}
function stayView(raw){
 check(raw&&Object.hasOwn(status,raw.state)&&typeof raw.enabled==='boolean'&&raw.dailyFen===99900&&stamp(raw.asOf)&&
  Number.isSafeInteger(raw.revision)&&raw.revision>=0&&/^[a-f0-9]{64}$/.test(raw.sourceHash)&&
  Array.isArray(raw.actions)&&raw.actions.every(a=>a==='REQUEST'||a==='WITHDRAW'));
 const {state,startsAt:start,endsAt:end,requestThrough:through}=raw;
 const request=raw.actions.includes('REQUEST'),withdraw=raw.actions.includes('WITHDRAW');
 check(!withdraw||state==='REQUESTED');
 check(!request||['AVAILABLE','DECLINED','EFFECTIVE'].includes(state));
 const bill=['OFFERED','AWAITING_SIGNATURE','REVIEW'].includes(state);
 const info={title:status[state],state,request,withdraw,bill,start,through,reason:raw.reason||'',enabled:raw.enabled};
 if(state==='UNAVAILABLE')return info;
 check(stamp(start)&&stamp(raw.through)&&stamp(raw.expiresAt)&&raw.through<=raw.expiresAt&&through<=raw.through);
 const d={...info,startText:clock(start),last:clock(through),endText:end?clock(end):''};
 if(!request){
  if(state==='REQUESTED'||bill||state==='EXPIRED'){
   check(stamp(end)&&end>start&&end<=raw.through&&cost(end-start)===raw.estimatedFen);
   return draft({...d,through:raw.through},end);
  }
  return d;
 }
 check(raw.enabled&&stamp(through)&&through>start&&raw.asOf<=start);
 const spans=[2,12,24].filter(h=>start+h*hour<=through).map(h=>({key:String(h),label:h===24?'1 天':h+' 小时'}));
 return draft({...d,spans,min:date(start),max:date(through)},Math.min(start+day,through));
}
function choose(d,key,value){
 check(d?.request);
 if(key==='span'){
  check(d.spans.some(x=>x.key===value));
  return draft(d,d.start+Number(value)*hour);
 }
 if(key==='end')return draft(d,d.through);
 check(key==='date'||key==='time');
 const dayText=key==='date'?value:d.date,time=key==='time'?value:d.time;
 check(/^\d{4}-\d\d-\d\d$/.test(dayText)&&/^\d\d:\d\d$/.test(time));
 const at=Date.parse(dayText+'T'+time+':00+08:00');
 check(stamp(at)&&date(at)===dayText&&clock(at).slice(11,16)===time);
 if(key==='date'&&dayText>=d.min&&dayText<=d.max){
  const first=(Math.floor(d.start/60000)+1)*60000;
  return draft(d,Math.min(d.through,Math.max(first,at)));
 }
 return draft(d,at);
}
module.exports={stayView,choose};
