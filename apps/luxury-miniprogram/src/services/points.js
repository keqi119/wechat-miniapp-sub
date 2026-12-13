const {sceneTransport}=require('./maincar');

const thresholdFen=1_000_000;
const pageSize=20;
const maxRevision=2_147_483_647;
const shanghaiOffsetMs=8*60*60*1000;
const integer=value=>Number.isSafeInteger(value)&&value>=0;
const revision=value=>integer(value)&&value<=maxRevision;
const timestamp=value=>integer(value)&&value<=8.64e15-shanghaiOffsetMs;
const eventLabels={
  SETTLEMENT:'结算消费计入',REFUND:'退款扣减消费',GRANT:'获取积分',DEBT_OFFSET:'新积分抵扣待冲回',
  REVERSE:'退款冲回积分',REDEEM:'重抽使用积分',EXPIRE:'积分到期',
};
const feeLabels={
  SUBSCRIPTION_RENT:'订阅租金',MAINCAR_SCENE_UPGRADE:'场景换用补差',BLIND_BOX_DESIGNATION:'车型指定费',
  SWAP_SERVICE:'换用服务费',DEPOSIT:'保证金',TRANSPORT:'运输费',
  BLIND_BOX_RETENTION_RENT:'原车留用附加租金',BLIND_BOX_ROTATION_OVERDUE:'轮换超期责任款',
  PENALTY:'违约金',COMPENSATION:'赔偿款',UNUSED_MINIMUM_RENT:'未使用月份最低承诺租金',
};

function check(condition){
  if(!condition)throw Object.assign(Error('积分资料暂时无法核对，请重新读取。'),{code:'POINTS_SOURCE_INVALID'});
}
function money(fen){
  const yuan=String(Math.trunc(fen/100)).replace(/\B(?=(\d{3})+(?!\d))/g,',');
  return '¥'+yuan+'.'+String(fen%100).padStart(2,'0');
}
function shanghai(value){
  return new Date(value+shanghaiOffsetMs).toISOString().slice(0,16).replace('T',' ');
}

function historyEvent(event){
  check(event&&typeof event.id==='string'&&!!event.id.trim()&&
    Object.prototype.hasOwnProperty.call(eventLabels,event.kind)&&timestamp(event.at)&&
    integer(event.points)&&Number.isSafeInteger(event.amountFen)&&typeof event.pendingReversal==='boolean'&&
    (event.expiresAt===undefined||timestamp(event.expiresAt))&&(!event.pendingReversal||event.kind==='REVERSE'));
  const eligibleConsumption=event.kind==='SETTLEMENT'||event.kind==='REFUND';
  check(eligibleConsumption?event.points===0&&(event.kind==='SETTLEMENT'?event.amountFen>=0:event.amountFen<=0):
    event.amountFen===0&&event.points>0&&(event.kind!=='REDEEM'||event.points===1));
  let label=event.pendingReversal?'退款后待冲回':eventLabels[event.kind];
  let change='';
  if(eligibleConsumption){
    if(event.amountFen)change=(event.amountFen>0?'+':'−')+money(Math.abs(event.amountFen));
    else label=event.kind==='SETTLEMENT'?'本笔结算未计入积分':'本笔退款未影响积分';
  }else{
    const sign=event.kind==='GRANT'?'+':event.kind==='EXPIRE'||event.kind==='REDEEM'?'−':'';
    change=sign+event.points+' 分';
  }
  return {
    id:event.id,label,change,time:shanghai(event.at),
    feeLabel:Object.prototype.hasOwnProperty.call(feeLabels,event.feeKind)?feeLabels[event.feeKind]:'',
  };
}

function pointsView(raw,beforeRevision){
  check(raw&&revision(raw.revision)&&integer(raw.availablePoints)&&integer(raw.pendingReversalPoints)&&
    integer(raw.netConsumptionFen)&&raw.thresholdPoints===Math.floor(raw.netConsumptionFen/thresholdFen)&&
    raw.progressFen===raw.netConsumptionFen%thresholdFen&&raw.nextPointRequiresFen===thresholdFen-raw.progressFen&&
    integer(raw.expiredUnpostedPoints)&&Array.isArray(raw.expiring)&&Array.isArray(raw.events)&&
    (raw.nextBeforeRevision===null||revision(raw.nextBeforeRevision)&&raw.nextBeforeRevision>0&&raw.nextBeforeRevision<=raw.revision&&
      (beforeRevision===undefined||raw.nextBeforeRevision<beforeRevision)));
  let lastExpiry=-1,available=0;
  const expiring=raw.expiring.map(item=>{
    check(item&&timestamp(item.expiresAt)&&item.expiresAt>lastExpiry&&integer(item.points)&&item.points>0);
    lastExpiry=item.expiresAt;
    available+=item.points;
    return {expiresAt:item.expiresAt,expiresText:shanghai(item.expiresAt),points:item.points};
  });
  check(available===raw.availablePoints);
  const ids=new Set(),revisions=new Set();
  let lastRevision=raw.revision;
  const events=raw.events.map(event=>{
    check(event&&revision(event.revision)&&event.revision>0&&event.revision<=lastRevision&&
      (beforeRevision===undefined||event.revision<beforeRevision)&&!ids.has(event.id));
    lastRevision=event.revision;
    ids.add(event.id);
    revisions.add(event.revision);
    return historyEvent(event);
  });
  check(revisions.size<=pageSize&&(raw.nextBeforeRevision===null||raw.nextBeforeRevision<=lastRevision));
  return {
    revision:raw.revision,nextBeforeRevision:raw.nextBeforeRevision,events,
    summary:{
      availablePoints:raw.availablePoints,pendingReversalPoints:raw.pendingReversalPoints,expiring,
      progressAmount:money(raw.progressFen),remainingAmount:money(raw.nextPointRequiresFen),
      progressPercent:raw.progressFen*100/thresholdFen,
    },
  };
}

function createLuxuryPointsApi(config,request,platform){
  const transport=sceneTransport(config,request,platform,':points');
  async function getLuxuryPoints(beforeRevision){
    check(beforeRevision===undefined||revision(beforeRevision)&&beforeRevision>0);
    const owner=transport.owner();
    const query={limit:pageSize,...(beforeRevision===undefined?{}:{beforeRevision})};
    const raw=await transport.call('GET','/customer/luxury/points',query);
    transport.assertOwner(owner);
    return pointsView(raw,beforeRevision);
  }
  return {getLuxuryPoints,luxuryPointsOwner:transport.owner};
}

module.exports={createLuxuryPointsApi};
