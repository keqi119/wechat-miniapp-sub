const {sceneTransport}=require('./maincar');
const {shanghai}=require('./blind-box-requests');
const labels={OFFERED:'待核对报价',AWAITING_SIGNATURE:'待签署',EFFECTIVE:'留用已生效',REVIEW:'需人工复核',CANCELLED:'已取消'};
function check(value){if(!value)throw Error('留用资料已变化，请刷新本单。');}
function retentionRow(row,orderId){
 check(row&&row.orderId===orderId&&row.id&&Object.hasOwn(labels,row.status)&&Number.isInteger(row.revision)&&
   /^[a-f0-9]{64}$/.test(row.sourceHash)&&row.vin&&row.ownerName&&Number.isSafeInteger(row.estimatedFen)&&row.estimatedFen>=0&&
   Number.isSafeInteger(row.monthlyFen)&&row.monthlyFen>0&&Date.parse(row.endsAt)>Date.parse(row.startsAt));
 const crossLessor=row.signingKind==='BLIND_BOX_CROSS_RETENTION';
 check(typeof row.ownerName==='string'&&row.ownerName.trim()&&(crossLessor?
  typeof row.subscriptionOwnerName==='string'&&row.subscriptionOwnerName.trim():
  (row.signingKind===undefined||row.signingKind==='VEHICLE_SWAP')&&row.subscriptionOwnerName===undefined));
 const partiesText=crossLessor?'四方':'三方';
 const detail=row.statement;
 let actual={};
 if(detail!==undefined){
  check(row.status==='EFFECTIVE'&&row.settled===true&&detail&&Number.isSafeInteger(detail.amountFen)&&detail.amountFen>=0&&
   Number.isFinite(detail.actualMinutes)&&detail.actualMinutes>=0&&Number.isSafeInteger(detail.termCount)&&detail.termCount>0&&
   (detail.amountFen>0?typeof row.billId==='string'&&row.billId:row.billId===null));
  const seconds=Math.round(detail.actualMinutes*60),rest=seconds%60;
  actual={actualText:(detail.amountFen/100).toFixed(2),durationText:Math.floor(seconds/60)+' 分钟'+(rest?' '+rest+' 秒':'')};
 }
 return {...row,...actual,crossLessor,partiesText,signingKind:row.signingKind||'VEHICLE_SWAP',
   label:row.settled&&row.status==='EFFECTIVE'?'已结算':row.status==='AWAITING_SIGNATURE'?'待'+partiesText+'签署':labels[row.status],estimate:(row.estimatedFen/100).toFixed(2),monthly:(row.monthlyFen/100).toFixed(2),
   startsText:shanghai(Date.parse(row.startsAt)),endsText:shanghai(Date.parse(row.endsAt))};
}
function retentionConfirmation(row){
 check(row.status==='OFFERED'&&row.id&&/^[a-f0-9]{64}$/.test(row.sourceHash));
 return {revision:row.revision,sourceHash:row.sourceHash,idempotencyKey:'b04-confirm-'+row.sourceHash};
}
function rotationRow(r,id){
 const ok=state=>{if(!state)throw Error('轮换结算与本单不符，请刷新核对。');};
 const fen=n=>Number.isSafeInteger(n)&&n>=0;
 ok(r&&r.orderId===id&&id&&typeof r.custodyId==='string'&&r.custodyId&&typeof r.vin==='string'&&r.vin&&
  r.dailyFen===99900&&fen(r.amountFen)&&(r.amountFen?typeof r.billId==='string'&&r.billId:r.billId===null)&&
  Array.isArray(r.events)&&r.events.length&&Date.parse(r.returnedAt)>Date.parse(r.deliveredAt));
 const stamp=n=>new Date(n+28800000).toISOString().slice(0,19).replace('T',' ');
 const minutes=n=>String(Number(n.toFixed(3)));
 const same=(a,b)=>Math.abs(a-b)<1e-6;
 const labels={UNVERIFIED:'未能核实',NO_STOCK:'无合格车源',ENTRY_OUTAGE:'抽卡入口或系统故障',CANNOT_RECEIVE:'供方无法接车',SUPPLIER:'供方原因',SETTLED:'已结清'};
 const received=Date.parse(r.returnedAt);
 // Older servers did not include the review timeline. Never infer a notice
 // from a scheduled handover, and never surface file IDs or reviewer notes.
 const hasTimeline=r.notices!==undefined||r.exclusions!==undefined;
 ok(!hasTimeline||Array.isArray(r.notices)&&Array.isArray(r.exclusions));
 const notices=(r.notices||[]).map((n,index)=>{
  const at=Date.parse(n.receivedAt),due=Date.parse(n.deadlineAt),meet=Date.parse(n.exchangeAt),end=Date.parse(n.endsAt);
  ok(at>=Date.parse(r.deliveredAt)&&at<=received&&at<=meet&&meet<end&&Number.isFinite(due)&&
   n.timely===(at<=due-72*3600000&&meet<=due));
  return {index,due,timely:n.timely,received:stamp(at),exchange:stamp(meet),end};
 });
 const excluded=(r.exclusions||[]).map((x,index)=>{
  const start=Date.parse(x.startsAt),end=Date.parse(x.endsAt);
  ok(Object.hasOwn(labels,x.kind)&&start<end&&r.events.some(e=>start>=e.dueAt&&end<=e.endAt));
  return {index,start,end,label:labels[x.kind],from:stamp(start),to:stamp(end)};
 });
 let total=0,until=Date.parse(r.deliveredAt)+720*3600000;
 const events=r.events.map(e=>{
  const {dueAt,endAt,attributableMinutes:a,excludedMinutes:x,graceMinutes:g,billableMinutes:b,amountFen:f}=e;
  ok(Number.isSafeInteger(dueAt)&&Number.isSafeInteger(endAt)&&dueAt>=until&&endAt>dueAt&&endAt<=Date.parse(r.returnedAt)&&
   [a,x,g,b].every(n=>Number.isFinite(n)&&n>=0)&&fen(f)&&same(g,Math.min(60,a))&&same(a+x,(endAt-dueAt)/60000)&&same(b+g,a));
  const proofs=notices.filter(n=>n.due===dueAt);
  ok(!hasTimeline||!a||proofs.some(n=>n.timely&&n.end>dueAt));
  ok(f===Math.floor((Math.round(b*60000)*999+432000)/864000));
  total+=f;until=endAt;
  return {dueAt,notices:proofs,exclusions:excluded.filter(x=>x.start>=dueAt&&x.end<=endAt),start:stamp(dueAt),end:stamp(endAt),held:minutes(a+x),excluded:minutes(x),grace:minutes(g),charge:minutes(b),amount:(f/100).toFixed(2)};
 });
 ok(total===r.amountFen);
 return {custodyId:r.custodyId,vin:r.vin,returned:stamp(received),amount:(total/100).toFixed(2),billId:r.billId,events};
}
function createBlindBoxRetentionApi(config,request,platform){
 const {call,owner,assertOwner}=sceneTransport(config,request,platform,':blind-box-allocations');
 const path=id=>'/customer/luxury/blind-box/orders/'+encodeURIComponent(id)+'/retentions';
 return {
  async getRotationSettlements(id){
   const stamp=owner(),result=await call('GET','/customer/luxury/blind-box/orders/'+encodeURIComponent(id)+'/rotation-settlements');
   assertOwner(stamp);
   if(!Array.isArray(result?.items))throw Error('轮换结算未能读取，请刷新重试。');
   return result.items.map(r=>rotationRow(r,id));
  },
  async getRetentionOffers(id){
   const stamp=owner(),result=await call('GET',path(id));assertOwner(stamp);check(Array.isArray(result.items));
   return result.items.map(r=>retentionRow(r,id));
  },
  async confirmRetention(row){
   const stamp=owner(),body=retentionConfirmation(row),result=await call('POST',path(row.orderId)+'/'+encodeURIComponent(row.id)+'/confirm',body);
   assertOwner(stamp);check(result.id===row.id&&result.status==='AWAITING_SIGNATURE');return result;
  },
 };
}
module.exports={rotationRow,retentionRow,retentionConfirmation,createBlindBoxRetentionApi};
