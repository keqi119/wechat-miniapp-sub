const {sceneTransport} = require('./maincar');
const {rule:flexRule}=require('./draw-term');
const documented=rule=>rule==='BLIND_BOX_R4'||rule===flexRule;
const {sha256, shanghai} = require('./blind-box-requests');

const base = '/customer/luxury/blind-box/';
const statuses = {READY:'待抽取', DRAWN:'待确认车辆', CONFIRMED:'车辆已确认', CANCELLED:'配车已取消'};
const text = value => typeof value === 'string' && value.trim().length > 0;
const revision = value => Number.isSafeInteger(value) && value >= 0;
const year = value => Number.isInteger(value) && value >= 1900 && value <= 2100;
function check(ok) {
  if (!ok) throw Object.assign(Error('本单配车资料无法核对，请重新读取。'), {code:'BLIND_BOX_RESPONSE_INVALID'});
}
function pathId(id) {check(text(id) && id.length<=128); return encodeURIComponent(id);}
function time(value) {
  check(typeof value==='string' && Number.isFinite(Date.parse(value)));
  return shanghai(Date.parse(value));
}
function allocation(row, orderId) {
  check(row && row.orderId===orderId && pathId(row.id) && Object.hasOwn(statuses,row.status) &&
    ['INITIAL','ROTATION','RETURN','RESUME'].includes(row.kind) && revision(row.revision) && [0,1].includes(row.redrawCount));
  if(row.kind==='RESUME')check(row.ruleVersionId===flexRule&&text(row.location));
  if(row.kind==='RETURN')check(documented(row.ruleVersionId)&&text(row.location)&&text(row.designationId)&&/^[\w-]{1,128}$/.test(row.designationId));
  if (['DRAWN','CONFIRMED'].includes(row.status)) check(text(row.selected?.modelLabel) && year(row.selected.modelYear) && text(row.selected.lessorName));
  const deliveryLabels={PUBLISHED:'核对本次交付凭据',CUSTOMER_CONFIRMED:'查看已确认交付凭据',COMPLETED:'查看实际交付记录',OBJECTION_SUBMITTED:'查看交付异议'};
  const handovers=(row.handovers||[]).map(proof=>{
    check(pathId(proof.id) && ((proof.blindBoxLeg==='DELIVERY' && Object.hasOwn(deliveryLabels,proof.status)) ||
      (['ROTATION_RETURN','SEGMENT_RETURN'].includes(proof.blindBoxLeg) && proof.status==='COMPLETED')));
    return {id:proof.id,label:proof.blindBoxLeg==='DELIVERY'?deliveryLabels[proof.status]:'查看实际收车凭据'};
  });
  const names={BLIND_BOX_ALLOCATION:'B02 配车确认单',BLIND_BOX_CROSS_ALLOCATION:'B02 跨出租方配车确认单',BLIND_BOX_CROSS_LESSOR:'B03 跨出租方确认单'};
  const documents=(row.documents||[]).map(doc=>{
    check(pathId(doc.id)&&Object.hasOwn(names,doc.kind)&&text(doc.status));
    return {id:doc.id,label:names[doc.kind]+' · '+(doc.status==='ARCHIVED'?'查看归档':'查看签署进度')};
  });
  const delivered=(row.handovers||[]).some(h=>h.blindBoxLeg==='DELIVERY'&&h.status==='COMPLETED');
  const returned=row.vehicleUse==='RETURNED'||(row.handovers||[]).some(h=>h.blindBoxLeg!=='DELIVERY');
  const canDesignate=documented(row.ruleVersionId)&&row.status==='CONFIRMED'&&delivered&&!returned&&
    (row.vehicleUse==='ACTIVE'||(row.vehicleUse===undefined&&row.ruleVersionId==='BLIND_BOX_R4'));
  return {documents,delivered,returned,canDesignate,designationId:row.kind==='RETURN'?row.designationId:'',id:row.id, orderId, kind:row.kind, revision:row.revision, status:row.status, statusText:returned?'已还车':delivered?(row.kind==='RETURN'?'返程车已交付':'已交付'):statuses[row.status],
    handovers,ruleVersionId:row.ruleVersionId,redrawCount:row.redrawCount, startsAtText:time(row.startsAt), endsAtText:time(row.endsAt), location:row.location||'',
    receivedFingerprint:sha256(row.receivedFingerprint)?row.receivedFingerprint:'',
    deadlineText:row.deadlineAt?time(row.deadlineAt):'', receivedText:row.receivedAt?time(row.receivedAt):'', timely:row.timely,
    selected:row.selected?{modelLabel:row.selected.modelLabel,modelYear:row.selected.modelYear,lessorName:row.selected.lessorName}:null};
}
function createBlindBoxAllocationApi(config, request, platform) {
  const {call, owner, assertOwner, running, journal, save}=sceneTransport(config,request,platform,':blind-box-allocations');
  const keyFor=id=>'allocation:'+pathId(id);
  const pending=id=>journal().commands[keyFor(id)] || null;
  async function inbox() {
    const result=await call('GET',base+'rotation-notices');
    check(Array.isArray(result?.items));
    const seen=new Set();
    const items=result.items.map(row=>{
      const safe=id=>text(id)&&/^[\w-]{1,128}$/.test(id);
      check(safe(row?.id)&&safe(row.orderId)&&safe(row.allocationId)&&!seen.has(row.allocationId)&&revision(row.revision));
      seen.add(row.allocationId);
      const ready=row.status==='AWAITING_DRAW';
      check(ready||row.status==='AWAITING_RECEIPT');
      const exchangeText=time(row.exchangeAt),deadlineText=time(row.deadlineAt);
      check(text(row.location)&&row.location.length<=300&&Date.parse(row.issuedAt)<=Date.parse(row.exchangeAt));
      check(ready?Date.parse(row.receivedAt)>=Date.parse(row.issuedAt)&&Date.parse(row.receivedAt)<=Date.parse(row.exchangeAt):row.receivedAt===null);
      return {id:row.id,orderId:row.orderId,allocationId:row.allocationId,revision:row.revision,
        location:row.location,exchangeText,deadlineText,action:ready?'免费抽取':'查看并签收'};
    });
    const seenOrders=new Set();
    try{
      const pending=result.expiryItems===undefined?[]:result.expiryItems;
      check(Array.isArray(pending));
      const expiryItems=pending.map(row=>{
        check(text(row?.orderId)&&/^[\w-]{1,128}$/.test(row.orderId)&&!seenOrders.has(row.orderId)&&
          Number.isSafeInteger(row.expiresAt)&&row.expiresAt>0&&row.expiresAt<8e15);
        seenOrders.add(row.orderId);
        return {orderId:row.orderId,until:shanghai(row.expiresAt)};
      });
      return {items,expiryItems};
    }catch{return {items,expiryItems:[],expiryError:true};}
  }
  async function list(orderId) {
    const result=await call('GET',base+'orders/'+pathId(orderId)+'/allocations');
    check(Array.isArray(result?.items));
    const rows=result.items.map(row=>({...allocation(row,orderId),
      hasServiceCalendar:result.serviceCalendarVersion===1 && documented(row.ruleVersionId),
      hasDisclosure:documented(row.ruleVersionId),flex:row.ruleVersionId===flexRule}));
    check(new Set(rows.map(row=>row.id)).size===rows.length);
    return rows;
  }
  async function candidates(id, round) {
    check(round==='FIRST'||round==='REDRAW');
    const raw=await call('GET',base+'allocations/'+pathId(id)+'/candidates',{round});
    check(raw?.allocationId===id && raw.round===round && sha256(raw.fingerprint) && revision(raw.revision) && Array.isArray(raw.items));
    const items=raw.items.map(item=>{
      check(text(item?.key) && text(item.label) && Array.isArray(item.years) && item.years.length && item.years.every(year) &&
        item.probability?.numerator===1 && item.probability.denominator===raw.items.length);
      return {key:item.key,label:item.label,yearsText:item.years.join('、')+' 款',probabilityText:raw.items.length===1?'100%':'1/'+raw.items.length};
    });
    check(new Set(items.map(item=>item.key)).size===items.length);
    if(raw.mechanism!==undefined)check(round==='REDRAW'?raw.mechanism==='POINTS_REDRAW':
      raw.mechanism==='PACKAGE_REDRAW'||raw.mechanism==='ORIGINAL_MODEL'&&items.length===1);
    return {allocationId:id, round, mechanism:raw.mechanism||'', revision:raw.revision, fingerprint:raw.fingerprint, items, checkedText:time(raw.checkedAt)};
  }
  async function action(id, name, input) {
    check(['draw','confirm','acknowledge-rotation'].includes(name));
    const stamp=owner();
    if (!stamp) throw Object.assign(Error('请先登录。'),{code:'AUTH_REQUIRED'});
    const key=keyFor(id), lock=JSON.stringify([stamp,key]);
    if (running.has(lock)) throw Error('操作正在办理。');
    let cmd=pending(id);
    if (cmd && cmd.action!==name) throw Error('请先核对上次操作结果。');
    if (!cmd) {
      check(input?.allocationId===id && revision(input.revision));
      const body={revision:input.revision};
      if (name!=='confirm') {
        check(sha256(input.fingerprint) && input.items?.length>0);
        body.candidateFingerprint=input.fingerprint;
      }
      if (name==='draw') {
        check(['FIRST','REDRAW'].includes(input.round));
        body.round=input.round;
        body.idempotencyKey='draw-'+Date.now().toString(36)+'-'+Math.random().toString(36).slice(2);
      }
      cmd={action:name,body};
      save(key,cmd);
    }
    running.add(lock);
    try {
      const result=await call('POST',base+'allocations/'+pathId(id)+'/'+name,cmd.body);
      if (name==='draw') check(result?.round===cmd.body.round && result.revision===cmd.body.revision+1 &&
        result.pointsSpent===(cmd.body.round==='FIRST'?0:1) && text(result.modelLabel) && year(result.modelYear) && text(result.lessorName));
      if (name==='confirm') check(result?.allocationId===id && result.status==='CONFIRMED' && result.revision===cmd.body.revision+1);
      if (name==='acknowledge-rotation') check(result?.receivedAt && time(result.receivedAt) && typeof result.timely==='boolean');
      assertOwner(stamp);
      save(key,null);
      return result;
    } catch (error) {
      if (owner()===stamp && error.statusCode>=400 && error.statusCode<500 && ![408,429].includes(error.statusCode)) save(key,null);
      throw error;
    } finally {running.delete(lock);}
  }
  async function designationOrders(){
    const result=await call('GET',base+'designation-orders');
    check(Array.isArray(result?.items));const seen=new Set();
    return result.items.map(v=>{
      check(/^[\w-]{1,128}$/.test(v?.orderId)&&text(v?.orderId)&&text(v?.model)&&!seen.has(v.orderId));
      seen.add(v.orderId);return {orderId:v.orderId,model:v.model};
    });
  }
  function designationRequest(id,action,data){
    const path=base+'orders/'+pathId(id)+'/designations';
    if(!action)return call('GET',path);
    if(action==='options')return call('GET',path+'/options?custodyId='+pathId(data.custodyId)+'&startsAt='+encodeURIComponent(data.startsAt)+'&days='+encodeURIComponent(data.days));
    if(action==='submit')return call('POST',path,data);
    check(action==='cancel');
    return call('POST',path+'/'+pathId(data.id)+'/cancel',{revision:data.revision});
  }
  async function getDrawServiceMonths(id){
    check(typeof id==='string' && /^[\w-]{1,128}$/.test(id));
    return call('GET',base+'orders/'+pathId(id)+'/segments');
  }
  async function readDrawExpiry(id,orderId){
    check([id,orderId].every(x=>typeof x==='string'&&/^[\w-]{1,128}$/.test(x)));
    const row=await call('POST','/customer/notifications/'+pathId(id)+'/read',{});
    check(row?.resourceType==='luxury-draw-expiry'&&row.resourceId===orderId&&row.id===id&&
      typeof row.readAt==='string'&&Number.isSafeInteger(Date.parse(row.readAt)));
    return Date.parse(row.readAt);
  }
  async function drawMaturity(id,input){
    check(typeof id==='string'&&/^[\w-]{1,128}$/.test(id));
    const path=base+'orders/'+pathId(id)+'/maturity';
    if(input===undefined)return call('GET',path+'?posting=1');
    const {action,revision:r,sourceHash,idempotencyKey,note,confirmed}=input;
    const accept=action==='ACCEPT'||action==='ACCEPT_EXIT';
    check(revision(r)&&r>=2&&sha256(sourceHash)&&text(idempotencyKey)&&idempotencyKey.length>=8&&idempotencyKey.length<=128&&
      Object.keys(input).every(k=>['action','revision','sourceHash','idempotencyKey',accept?'confirmed':'note'].includes(k))&&
      (accept?confirmed===true:action==='OBJECT'&&text(note)&&note.length<=800));
    return call('POST',path,{action,revision:r,sourceHash,idempotencyKey,...(accept?{confirmed:true}:{note:note.trim()})});
  }
  async function drawAdvance(id,input){
    check(typeof id==='string' && /^[\w-]{1,128}$/.test(id));
    const path=base+'orders/'+pathId(id)+'/advance';
    if(input===undefined)return call('GET',path);
    const {sequence,sourceHash,idempotencyKey}=input;
    check(revision(sequence)&&sequence>=2&&sequence<=12&&sha256(sourceHash)&&text(idempotencyKey));
    return call('POST',path,{sequence,sourceHash,idempotencyKey});
  }
  async function period(id,input,stay=false){
    check(typeof id==='string' && /^[\w-]{1,128}$/.test(id));
    const path=base+'orders/'+pathId(id)+(stay?'/flex-stay':'/flex-pause');
    if(input===undefined)return call('GET',path);
    const {action,revision:r,sourceHash,idempotencyKey}=input;
    const field=stay?'endsAt':'plannedAt',stamp=input[field];
    check(revision(r)&&sha256(sourceHash)&&text(idempotencyKey)&&
      (action==='WITHDRAW'||action==='REQUEST'&&Number.isSafeInteger(stamp)));
    return call('POST',path,{action,revision:r,sourceHash,idempotencyKey,...(action==='REQUEST'?{[field]:stamp}:{})});
  }
  async function drawResume(id,input){
    check(typeof id==='string'&&/^[\w-]{1,128}$/.test(id));
    const path=base+'orders/'+pathId(id)+'/flex-resume';
    if(input===undefined)return call('GET',path);
    const {action,revision:r,sourceHash,idempotencyKey,plannedAt,location,scarce}=input;
    check(revision(r)&&sha256(sourceHash)&&text(idempotencyKey)&&
      (action==='WITHDRAW'||action==='REQUEST'&&Number.isSafeInteger(plannedAt)&&text(location)&&typeof scarce==='boolean'));
    return call('POST',path,{action,revision:r,sourceHash,idempotencyKey,...(action==='REQUEST'?{plannedAt,location,scarce}:{})});
  }
  return {drawMaturity,readDrawExpiry,getDrawServiceMonths,drawResume,drawAdvance,drawPause:(id,p)=>period(id,p),drawStay:(id,p)=>period(id,p,true),designationOrders,designationRequest,getDrawNotices:inbox,getRotationNotices:async()=>(await inbox()).items,getBlindBoxAllocations:list,blindBoxCandidates:candidates,blindBoxAllocationAction:action,blindBoxAllocationPending:pending};
}
module.exports={createBlindBoxAllocationApi};
