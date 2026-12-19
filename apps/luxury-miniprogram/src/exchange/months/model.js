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

const {validTier,rule}=require('../../services/draw-term');
const period=30*day;
const flexStates={PENDING:'等待交付',ACTIVE:'订阅进行中',PAUSED:'订阅已暂停',RETURNED:'已还车',EXPIRED:'订阅已到期',USED:'时长已用完',TERMINATED:'订阅已结束'};
function span(ms){
 const days=Math.floor(ms/day),hours=Math.floor(ms%day/3600000),minutes=Math.floor(ms%3600000/60000);
 return [days&&days+' 天',hours&&hours+' 小时',minutes&&minutes+' 分钟'].filter(Boolean).join(' ')||(ms?'不足 1 分钟':'0 天');
}
function reminders(rows=[],b){
 check(Array.isArray(rows)&&rows.length<=2);
 const allowed=['notificationId','title','content','sentAt','readAt','stage','totalLeftMs','paidLeftMs','expiresAt'];
 return rows.map((n,i)=>{
  check(n&&Object.keys(n).every(key=>allowed.includes(key))&&safeId(n.notificationId)&&
   [7,30].includes(n.stage)&&b.firstAt&&n.expiresAt===b.expiresAt&&instant(n.sentAt)&&n.sentAt>=b.firstAt&&
   n.sentAt<=b.asOf&&n.sentAt>=b.expiresAt-n.stage*day&&n.sentAt<b.expiresAt-(n.stage===7?0:7*day)&&
   (!i||rows[0].stage<n.stage&&rows[0].notificationId!==n.notificationId)&&
   (n.readAt===null||instant(n.readAt)&&n.readAt>=n.sentAt)&&
   integer(n.totalLeftMs,1,b.entitlementDays*day)&&integer(n.paidLeftMs,0,Math.min(period,n.totalLeftMs))&&
   typeof n.title==='string'&&n.title.trim()&&n.title.length<=60&&typeof n.content==='string'&&n.content.trim()&&n.content.length<=1800);
  return {id:n.notificationId,title:n.title,content:n.content,sent:clock(n.sentAt).slice(0,16),sentMs:n.sentAt,
   read:n.readAt?clock(n.readAt).slice(0,16):'',total:span(n.totalLeftMs),paid:span(n.paidLeftMs)};
 });
}
function markRead(view,id,at){
 return {...view,reminders:view.reminders.map(row=>{
  if(row.id!==id)return row;
  check(instant(at)&&at>=row.sentMs);
  return {...row,read:clock(at).slice(0,16)};
 })};
}
function flexView(raw){
 const {total,minimum,kilometers,balance:b,segments}=raw;
 check(!('orderId' in raw)&&validTier(b,total)&&minimum===3&&integer(kilometers,1,2e9)&&
  Array.isArray(segments)&&segments.length===1&&segments[0]&&!('id' in segments[0])&&Object.hasOwn(flexStates,b.state)&&
  raw.effective===b.firstAt&&raw.expiresAt===b.expiresAt&&raw.expired===(b.state==='EXPIRED')&&instant(b.asOf)&&
  integer(b.paidMonths,0,total)&&integer(b.usedMs,0,total*period)&&integer(b.continuousMs,0,b.usedMs+b.unpaidUsedMs)&&
  integer(b.unpaidUsedMs,0,total*period)&&b.unpaidUsedMs===Math.max(0,b.usedMs-b.paidMonths*period));
 const pending=b.state==='PENDING',expired=b.state==='EXPIRED',paused=b.state==='PAUSED';
 check(pending?b.firstAt===null&&b.expiresAt===null&&b.usedMs===0:
  instant(b.firstAt)&&b.firstAt<=b.asOf&&instant(b.expiresAt)&&b.expiresAt>b.firstAt&&
  (b.state==='TERMINATED'||expired===(b.expiresAt<=b.asOf)));
 check(b.totalLeftMs===(expired||b.state==='TERMINATED'?0:total*period-b.usedMs)&&
  b.paidLeftMs===Math.min(b.totalLeftMs,Math.max(0,b.paidMonths*period-b.usedMs))&&
  (b.rotationAt===null?b.noticeBy===null:instant(b.rotationAt)&&b.rotationAt>=b.firstAt+period&&b.noticeBy===b.rotationAt-3*day)&&
  (b.designatedDueAt==null||instant(b.designatedDueAt)&&b.rotationAt&&b.firstAt&&b.designatedDueAt>b.firstAt&&
   b.designatedDueAt<=b.rotationAt&&b.designatedDueAt<=b.expiresAt&&!b.retainedUntil)&&
  (b.retainedUntil==null||instant(b.retainedUntil)&&b.rotationAt&&b.retainedUntil>b.rotationAt&&b.retainedUntil<=b.expiresAt&&
   b.retainedUntil<=b.asOf+b.totalLeftMs)&&
  (paused?instant(b.earliestResumeAt):b.earliestResumeAt===null));
 check(Array.isArray(segments[0].months)&&segments[0].months.length<=b.paidMonths);
 const months=segments[0].months.map((m,i)=>{
  check(m.month===i+1&&instant(m.from)&&m.from>=b.firstAt&&m.from<=b.asOf&&instant(m.to)&&m.to>=m.from+period&&
    m.usedMs===Math.min(period,Math.max(0,b.usedMs-i*period))&&m.allowance===kilometers&&
    integer(m.verifiedKm,0,2e9)&&integer(m.drives,0,10000)&&typeof m.readingPending==='boolean');
  return {month:m.month,start:clock(m.from),used:span(m.usedMs),finished:m.usedMs===period,cars:m.drives,
    mileage:'已核对 '+number(m.verifiedKm)+' 公里'+(m.readingPending?' · 其余待核对':'')};
 });
 return {flex:true,historyOnly:expired||b.state==='TERMINATED'||b.state==='USED',reminders:reminders(raw.expiryNotices,b),status:flexStates[b.state],state:b.state,total,first:pending?'交付后起算':clock(b.firstAt),
  expiresAt:pending?'首次交付起 '+b.validityMonths+' 个月内':clock(b.expiresAt),basis:'每月 '+number(kilometers)+' 公里',
  totalLeft:span(b.totalLeftMs),paidLeft:span(b.paidLeftMs),continuous:span(b.continuousMs),
  retained:b.retainedUntil?clock(b.retainedUntil):'',
  designated:b.designatedDueAt?clock(b.designatedDueAt):'',designatedMs:b.designatedDueAt||0,
  rotation:b.designatedDueAt||b.rotationAt===null?'':clock(b.rotationAt),resume:paused?clock(b.earliestResumeAt):'',
  lastUse:b.totalLeftMs<period,paidMs:b.paidLeftMs,remainingMs:b.totalLeftMs,expiryMs:b.expiresAt,earliestMs:b.earliestResumeAt,
  paidMonths:b.paidMonths,months,focus:months.length,asOf:clock(b.asOf),
  needsAdvance:!b.paidLeftMs&&b.totalLeftMs>0&&b.paidMonths>0&&['ACTIVE','RETURNED','PAUSED'].includes(b.state),
  canPause:b.earliestPauseAt!==null,expiredTime:expired?span(b.expiredMs):''};
}
const safeId=id=>typeof id==='string'&&/^[\w-]{1,128}$/.test(id);
function nextMonth(view,info){
 check(view.flex&&view.needsAdvance&&info&&['DUE','PENDING','REVIEW','WAITING','PAUSED'].includes(info.state));
 if(info.state==='WAITING'||info.state==='PAUSED')return {hint:'确认接下来的用车安排后，才需预付下一月。'};
 if(info.state==='REVIEW')return {hint:'续月依据正在核对，请勿重复付款。'};
 const due=info.state==='DUE';
 check(info.sequence===view.paidMonths+1&&info.sequence<=view.total&&integer(info.amountFen,1,2147483647)&&
  typeof info.enabled==='boolean'&&instant(info.until)&&(due?typeof info.sourceHash==='string'&&/^[a-f0-9]{64}$/.test(info.sourceHash):safeId(info.billId)));
 const kind=info.kind;
 const swap={OUTBOUND:'交付指定车前',DESIGNATED:'指定车使用中',RECOVERY:'换回套餐车辆前'};
 if(kind!==undefined){
  const roles={OUTBOUND:'RETURNED',DESIGNATED:'ACTIVE',RECOVERY:'RETURNED',ROTATION:'RETURNED',ACTIVE:'ACTIVE',RESUME:'PAUSED'};
  check(typeof kind==='string'&&roles[kind]===view.state&&Boolean(view.designated)===(kind==='DESIGNATED')&&
   (kind!=='DESIGNATED'||info.until<=view.designatedMs));
 }
 const label=swap[kind]||'';
 const cents=String(info.amountFen%100).padStart(2,'0');
 return {due,enabled:info.enabled,sequence:info.sequence,price:'¥'+number(Math.floor(info.amountFen/100))+'.'+cents,
  label,hint:!info.enabled?'续月付款暂未开放。':label?'本次只付订阅月费。指定费和换用服务费已另付，换车不重置当月里程。':'本次仅预付 30 天，换车不重置月内里程。'};
}
function checkedBill(info,answer){
 check(safeId(answer?.billId)&&answer.sequence===info.sequence&&answer.amountFen===info.amountFen);
 return answer.billId;
}
function calendar(raw){
 if(raw?.ruleVersionId===rule)return flexView(raw);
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
const selfPauseTitles={NONE:'暂时不用车',WITHDRAWN:'已撤回申请',DECLINED:'请重新核对申请',REQUESTED:'待平台安排收车',
 APPROVED:'收车已安排',PAUSED:'暂停已生效',REVIEW:'交还情况待核对',UNAVAILABLE:'当前无法申请暂停'};
function pauseView(row){
 check(row&&Object.prototype.hasOwnProperty.call(selfPauseTitles,row.state)&&Array.isArray(row.actions)&&
  row.actions.every(a=>a==='REQUEST'||a==='WITHDRAW')&&row.actions.length<=1&&
  typeof row.enabled==='boolean'&&(!row.actions.length||row.enabled)&&integer(row.revision,0,2147483646)&&
  typeof row.sourceHash==='string'&&/^[a-f0-9]{64}$/.test(row.sourceHash)&&instant(row.asOf));
 const state=row.state,request=row.actions.includes('REQUEST'),withdraw=row.actions.includes('WITHDRAW');
 check(!withdraw||state==='REQUESTED');
 const designated=row.designatedDueAt!=null;
 if(designated)check(instant(row.designatedDueAt)&&(row.directAt==null||row.designatedDueAt===row.directAt));
 const status={state,title:selfPauseTitles[state],request,withdraw,enabled:row.enabled,designated};
 if(state==='REQUESTED'||state==='APPROVED'||state==='PAUSED'){
  const approved=state==='APPROVED';
  if(state==='PAUSED'){
   check(instant(row.effectiveAt)&&row.effectiveAt<=row.asOf&&instant(row.earliestResumeAt)&&row.earliestResumeAt>=row.effectiveAt);
   return {...status,received:clock(row.effectiveAt),resume:clock(row.earliestResumeAt)};
  }
  check(instant(row.requestedAt)&&instant(row.plannedAt)&&row.plannedAt>=row.requestedAt+72*3600000);
  if(approved)check(instant(row.approvedAt)&&row.approvedAt<=row.plannedAt&&row.approvedAt>=row.requestedAt&&
    typeof row.location==='string'&&row.location.trim()&&typeof row.receiver==='string'&&row.receiver.trim());
  return {...status,submitted:clock(row.requestedAt),scheduled:clock(row.plannedAt),
   location:approved?row.location:'',receiver:approved?row.receiver:''};
 }
 if(!request)return {...status,reason:row.reason||''};
 const {from,through}=row.window;
 check(['NONE','WITHDRAWN','DECLINED'].includes(state)&&instant(from)&&instant(through)&&from<=through&&from>=row.asOf+72*3600000);
 const directAt=row.directAt;
 check(directAt===null||instant(directAt)&&directAt>=from&&directAt<=through);
 const rounded=Math.ceil(from/60000)*60000;
 const selectedAt=directAt||(rounded<=through?rounded:from);
 return draftTime({...status,reason:row.reason||'',from,through,directAt,rotationLabel:directAt?clock(directAt):'',earliest:clock(from),
    start:clock(from).slice(0,10).replace(/\./g,'-'),end:clock(through).slice(0,10).replace(/\./g,'-')},selectedAt);
}
function draftTime(d,selectedAt){
 const scheduled=clock(selectedAt);
 return {...d,selectedAt,scheduled,direct:selectedAt===d.directAt,
  date:scheduled.slice(0,10).replace(/\./g,'-'),time:scheduled.slice(11,16)};
}
function selectPause(d,key,value){
 check(d.request);
 if(key==='rotation'){check(d.directAt);return draftTime(d,d.directAt);}
 check(key==='date'||key==='time');
 const date=key==='date'?value:d.date,time=key==='time'?value:d.time;
 check(/^\d{4}-\d{2}-\d{2}$/.test(date)&&/^\d\d:\d\d$/.test(time));
 const ms=Date.parse(date+'T'+time+':00+08:00');
 check(instant(ms)&&clock(ms).slice(0,16)===date.replace(/-/g,'.')+' '+time&&ms>=d.from&&ms<=d.through);
 return draftTime(d,ms);
}
const resumeTitles={AVAILABLE:'恢复用车',REQUESTED:'待平台确认',APPROVED:'恢复用车已安排',
 CALENDAR_REQUIRED:'暂不能选择日期',NO_WINDOW:'暂无可约时间'};
const place=x=>typeof x==='string'&&x.trim()&&x.length<=120;

function resumeView(row,view,scarce=row?.window?.scarce){
 check(view?.state==='PAUSED'&&row&&Object.hasOwn(resumeTitles,row.state)&&Array.isArray(row.actions)&&
  row.actions.every(a=>a==='REQUEST'||a==='WITHDRAW')&&row.actions.length<=1&&
  typeof row.enabled==='boolean'&&(!row.actions.length||row.enabled)&&integer(row.revision,0,2147483646)&&
  typeof row.sourceHash==='string'&&/^[a-f0-9]{64}$/.test(row.sourceHash)&&instant(row.asOf)&&
  row.paidLeftMs===view.paidMs&&row.totalLeftMs===view.remainingMs&&
  row.expiresAt===view.expiryMs&&row.earliestResumeAt===view.earliestMs);
 const {state}=row,request=row.actions.includes('REQUEST'),withdraw=row.actions.includes('WITHDRAW');
 check((!withdraw||state==='REQUESTED')&&(!request||state==='AVAILABLE'));
 const status={state,title:resumeTitles[state],request,withdraw,reason:row.reason||'',enabled:row.enabled};
 if(state==='APPROVED'||state==='REQUESTED'){
  check(instant(row.requestedAt)&&row.requestedAt<=row.asOf&&instant(row.plannedAt)&&row.plannedAt>row.requestedAt&&
    row.plannedAt>=view.earliestMs&&row.plannedAt<view.expiryMs&&place(row.location)&&typeof row.scarce==='boolean');
  const selected={...status,scheduled:clock(row.plannedAt),location:row.location,scarce:row.scarce};
  if(state==='REQUESTED')return selected;
  check(safeId(row.allocationId)&&place(row.receiver)&&place(row.returnLocation)&&
    ['READY','DRAWN','CONFIRMED'].includes(row.allocationStatus)&&instant(row.endsAt)&&
    row.endsAt===Math.min(row.plannedAt+Math.min(period,row.totalLeftMs),row.expiresAt));
  return {...selected,receiver:row.receiver,returnLocation:row.returnLocation,until:clock(row.endsAt),allocationId:row.allocationId,
   closed:row.endsAt<=row.asOf,action:row.allocationStatus==='READY'?'免费抽取车辆':row.allocationStatus==='DRAWN'?'查看抽取结果':'查看交付安排'};
 }
 if(!request)return status;
 const w=scarce?row.rareWindow:row.window;
 check(w&&w.scarce===scarce&&typeof scarce==='boolean'&&typeof w.excused==='boolean'&&instant(w.from)&&instant(w.through)&&
  w.from>=row.earliestResumeAt&&w.from>row.asOf&&w.through===row.expiresAt-1&&w.from<=w.through);
 const {from,through}=w;
 const selectedAt=Math.ceil((from+120000)/60000)*60000;
 return draftTime({...status,scarce,canSwitch:!!row.rareWindow&&!row.window.scarce&&
  row.window.from<=through&&row.rareWindow.from<=through,excused:w.excused,
  from,through,earliest:clock(from),start:clock(from).slice(0,10).replace(/\./g,'-'),end:clock(through).slice(0,10).replace(/\./g,'-')},
  selectedAt<=through?selectedAt:from);
}

// Only the server issues a proposal. Reconcile the displayed figures with the
// service ledger before offering either customer action.
const sheetStates={WAITING:'等待核对',PRESENTED:'请核对结算明细',OBJECTED:'异议已提交',ACCEPTED:'你已确认明细',CHANGED:'明细更新中',EXECUTED:'已入账'};
const sheetFields=['posting','state','termState','sourceHash','revision','actions','amounts','note','customerNote','cause','receivedAt','firstAt','expiresAt'];
const sheetMoney=['monthlyFen','minimumFen','paidRentFen','outstandingFen','excludedFen','chargeFen','depositFen','depositReceivedFen',
 'priorAppliedFen','priorReturnedFen','priorReservedFen','availableFen','depositUseFen','refundFen','balanceDueFen'];
function yuan(fen){return '¥'+number(Math.floor(fen/100))+'.'+String(fen%100).padStart(2,'0');}
const postingKeys=['postedAt','confirmedAt','appliedFen','unpaidFen','chargeBillId','returnedFen','refundPendingFen','refundDueAt'];
function postedSummary(s,a){
 const p=s.posting,t=a.termination,last=t?.lastMonth;
 check(p&&Object.keys(p).every(k=>postingKeys.includes(k)||last&&['rentReturnedFen','rentPendingFen'].includes(k))&&
  (!last||integer(p.rentReturnedFen,0,t.rentRefundFen)&&integer(p.rentPendingFen,0,t.rentRefundFen)&&
   p.rentReturnedFen+p.rentPendingFen===t.rentRefundFen)&&
  instant(p.confirmedAt)&&instant(p.postedAt)&&p.confirmedAt>=s.receivedAt&&p.postedAt>=p.confirmedAt&&
  (s.termState!=='EXPIRED'||p.confirmedAt>=s.expiresAt)&&
  p.appliedFen===a.depositUseFen&&integer(p.unpaidFen,0,a.balanceDueFen)&&
  integer(p.returnedFen,0,a.refundFen)&&integer(p.refundPendingFen,0,a.refundFen)&&p.returnedFen+p.refundPendingFen===a.refundFen&&
  (p.refundDueAt===null||(a.refundFen>0||t?.rentRefundFen>0)&&instant(p.refundDueAt)&&p.refundDueAt>p.confirmedAt)&&
  (p.unpaidFen?typeof p.chargeBillId==='string'&&/^[\w-]{1,128}$/.test(p.chargeBillId):p.chargeBillId===null));
 const [label,amount]=p.unpaidFen?[a.termination?'待付解除补偿':'待补订阅费',p.unpaidFen]:a.balanceDueFen?[a.termination?'解除补偿已付':'补差已结清',a.balanceDueFen]:
  p.refundPendingFen?['待退保证金',p.refundPendingFen]:a.refundFen?['保证金已退回',p.returnedFen]:['本次应付余额',0];
 return {label,value:yuan(amount),posted:true,billId:p.chargeBillId,postedAt:clock(p.postedAt),confirmedAt:clock(p.confirmedAt),
  hasDue:p.unpaidFen>0,hasRefund:a.refundFen>0,returned:yuan(p.returnedFen),pending:p.refundPendingFen>0,hasDeadline:p.refundDueAt!==null,partReturned:p.returnedFen>0,paidPart:a.balanceDueFen>p.unpaidFen,
  ...(last?{rentReturned:yuan(p.rentReturnedFen),rentPending:yuan(p.rentPendingFen),waitingForRent:p.rentPendingFen>0}:{}),
  deadline:p.refundPendingFen||p.rentPendingFen?(p.refundDueAt?clock(p.refundDueAt):'工作日历待核对'):'',
  settled:yuan(a.balanceDueFen-p.unpaidFen)};
}
const exitLabels={VOLUNTARY_EXIT:'自愿提前解除',PROVIDER_EXIT:'供方原因解除',STATUTORY_EXIT:'依法解除'};
function maturityView(row,s){
 const b=row.balance,t=s?.amounts?.termination,exit=!!t;
 const closing=exit&&['ACCEPTED','EXECUTED'].includes(s.state)&&b?.state==='TERMINATED';
 check(row.ruleVersionId==='BLIND_BOX_FLEX_30D_V1'&&b&&['USED','EXPIRED','PAUSED','RETURNED','TERMINATED'].includes(b.state)&&s&&
  (s.state==='EXECUTED')===Object.hasOwn(s,'posting')&&Object.hasOwn(sheetStates,s.state)&&Object.keys(s).every(k=>sheetFields.includes(k))&&
  (s.termState===b.state||closing)&&s.firstAt===b.firstAt&&s.expiresAt===b.expiresAt&&
  /^[a-f0-9]{64}$/.test(s.sourceHash)&&integer(s.revision,0,2147483647)&&
  Array.isArray(s.actions)&&(s.actions.length===0||s.state==='PRESENTED'&&s.actions.length===2&&
   s.actions.includes(exit?'ACCEPT_EXIT':'ACCEPT')&&s.actions.includes('OBJECT'))&&
  [s.note,s.customerNote].every(t=>typeof t==='string'&&t.length<=800));
 const state=s.state,heading=sheetStates[state],a=s.amounts;
 if(state==='WAITING'||state==='CHANGED'){
  check(a===null&&s.note===''&&s.customerNote===''&&s.cause===null);
  return {state,heading,accept:false,ready:false};
 }
 check(a&&instant(s.receivedAt)&&s.receivedAt>=b.firstAt&&s.receivedAt<=b.asOf&&s.note.trim()&&
  (state==='OBJECTED'?s.customerNote.trim():!s.customerNote)&&s.revision>=2&&
  Object.keys(a).every(k=>exit&&k==='termination'||sheetMoney.includes(k)||['months','usedMs','expiredMs','paidMonths','paidExpiredMs'].includes(k))&&
  sheetMoney.every(k=>integer(a[k],0,2147483647))&&a.monthlyFen>0&&a.depositFen>0&&
  a.months===b.subscriptionMonths&&a.paidMonths===b.paidMonths&&a.usedMs===b.usedMs&&
  a.paidMonths===Math.ceil(a.usedMs/(30*day))&&a.paidExpiredMs===a.paidMonths*30*day-a.usedMs&&
  a.minimumFen===3*a.monthlyFen&&a.paidRentFen===a.paidMonths*a.monthlyFen&&
  a.outstandingFen===Math.max(0,a.minimumFen-(exit?t.validRentFen:a.paidRentFen))&&
  a.depositFen===a.depositReceivedFen&&
  a.availableFen===a.depositReceivedFen-a.priorAppliedFen-a.priorReturnedFen-a.priorReservedFen&&
  a.balanceDueFen===a.chargeFen-a.depositUseFen&&a.refundFen===a.availableFen-a.depositUseFen);
 let lastMonth;
 if(exit){
  const m=t.lastMonth;
  if(m){
   const history=row.segments?.[0]?.months?.[a.paidMonths-1];
   check(Object.keys(m).every(k=>['finalRentFen','monthlyKm','verifiedKm','allowanceKm','usedMs'].includes(k))&&
    integer(m.finalRentFen,0,a.monthlyFen)&&a.monthlyFen-m.finalRentFen===t.rentRefundFen&&
    integer(m.monthlyKm,1,999999)&&m.monthlyKm===row.kilometers&&m.monthlyKm===history?.allowance&&
    integer(m.usedMs,1,period-1)&&m.usedMs===a.usedMs%period&&m.usedMs===history.usedMs&&
    integer(m.verifiedKm,0,2e9)&&m.verifiedKm===history.verifiedKm&&!history.readingPending&&
    integer(m.allowanceKm,0,m.monthlyKm)&&(s.cause!=='VOLUNTARY_EXIT'||m.allowanceKm===Math.ceil(m.monthlyKm*m.usedMs/period)));
   lastMonth={rent:yuan(m.finalRentFen),used:span(m.usedMs),allowance:number(m.allowanceKm),actual:number(m.verifiedKm),
    over:number(Math.max(0,m.verifiedKm-m.allowanceKm)),hasExcess:m.verifiedKm>m.allowanceKm};
  }else check(m===undefined&&a.paidExpiredMs===0&&t.rentRefundFen===0);
  check(['PAUSED','RETURNED'].includes(s.termState)&&Object.hasOwn(exitLabels,s.cause)&&s.cause===t.cause&&
   Object.keys(t).every(k=>['cause','endedMs','validRentFen','rentRefundFen','lastMonth'].includes(k))&&
   t.endedMs===a.months*30*day-a.usedMs&&t.endedMs>0&&a.expiredMs===0&&
   t.validRentFen===a.paidRentFen-t.rentRefundFen&&a.excludedFen===a.outstandingFen&&
   a.chargeFen===(s.cause==='VOLUNTARY_EXIT'?Math.min(a.monthlyFen,a.outstandingFen):0)&&a.depositUseFen===0);
 }else check(['USED','EXPIRED'].includes(b.state)&&a.expiredMs===a.months*30*day-a.usedMs&&a.paidExpiredMs<=a.expiredMs&&
  (!a.outstandingFen?s.cause==='FULFILLED':a.excludedFen?['SUPPLIER','RELEASED'].includes(s.cause):s.cause==='CUSTOMER')&&
  a.chargeFen===a.outstandingFen-a.excludedFen&&a.depositUseFen===Math.min(a.chargeFen,a.availableFen));
 const detail=[
  ['签约月费',a.monthlyFen],...exit?[
   ['已付订阅费',a.paidRentFen],['实际履行费用',t.validRentFen],['应退订阅费',t.rentRefundFen],
   ['到期补款',0],['提前解除补偿',a.chargeFen]]:[
   ['最低付费 3 个月',a.minimumFen],['已付 '+a.paidMonths+' 个月',a.paidRentFen],
   ['原差额',a.outstandingFen],['免计金额',a.excludedFen],['应补订阅费',a.chargeFen]],
  ['实收保证金',a.depositReceivedFen],['此前已冲抵',a.priorAppliedFen],['此前已退回',a.priorReturnedFen],
  ['其他待退及预留',a.priorReservedFen],['可用保证金',a.availableFen],[exit?'应退保证金':'用于补差',exit?a.refundFen:a.depositUseFen]
 ].map(([label,amount])=>({label,value:yuan(amount)}));
 return {state,heading,detail,accept:s.actions.includes(exit?'ACCEPT_EXIT':'ACCEPT'),ready:true,exit,
  ...(exit?{reason:exitLabels[s.cause],ended:span(t.endedMs)}:{}),
  ...(lastMonth?{lastMonth,rentRefund:yuan(t.rentRefundFen)}:{}),
  expired:span(a.expiredMs),paidTime:span(a.paidExpiredMs),received:clock(s.receivedAt),
  note:s.note,customerNote:s.customerNote,refund:yuan(a.refundFen),charge:yuan(a.chargeFen),use:yuan(a.depositUseFen),
  due:yuan(a.balanceDueFen),
  ...(state==='EXECUTED'?postedSummary(s,a):{posted:false,billId:null,hasDue:a.balanceDueFen>0,
   label:a.balanceDueFen?(exit?'待付解除补偿':'冲抵后还需补交'):'拟退保证金',value:yuan(a.balanceDueFen||a.refundFen)})};
}
module.exports={maturityView,clock,markRead,calendar,resumeView,nextMonth,checkedBill,pauseView,selectPause};
