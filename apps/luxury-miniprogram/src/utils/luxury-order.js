const scopedLists=['entitlements','addons','orderchanges','mileages'];
function luxuryOrder(record,id) {
  if(typeof id!=='string'||!id || record?.id!==id || record.type!=='orders' || record.orderDetail?.orderId!==id || !['LUXURY_MAINCAR','LUXURY_LEGACY'].includes(record.businessKind)) throw Error('订单归属或业务类型尚未核实，请从我的订单重新进入。');
  return {id,businessKind:record.businessKind,title:record.businessKind==='LUXURY_MAINCAR'?'主驾订阅订单':'历史套餐订单'};
}
async function readScopedOrder(services,orderId) {
  const id=orderId || (await services.getDashboard()).subscription?.id;
  if(!id)throw Error('暂无可核对的订单，请查看我的订单。');
  return luxuryOrder(await services.getRecord('orders',id),id);
}
function safeOrderRecord(record,id) {
  luxuryOrder(record,id);
  const detail=record.orderDetail;
  if((record.mainCarSchema||detail.mainCarSchema)==='LUXURY_MAINCAR_SEGMENTED_V1')return record;
  const rows=value=>Array.isArray(value)?value.filter(row=>row?.label!=='每月里程'):value;
  return {...record,orderDetail:{...detail,summaryRows:rows(detail.summaryRows),sections:Array.isArray(detail.sections)?detail.sections.map(section=>({...section,rows:rows(section.rows)})):detail.sections}};
}
function validOrderRelated(orderId,group,id,item){
  if(typeof orderId!=='string'||!orderId||!item||item.id!==id||!['contracts','bills','handovers'].includes(group))return false;
  const expected=group==='handovers'?'/pages/handover/index?id='+encodeURIComponent(id):'/pages/record/index?type='+group+'&id='+encodeURIComponent(id);
  if(item.url===expected)return true;
  if(group!=='contracts')return false;
  const own=encodeURIComponent(orderId);
  if(item.phase==='BUSINESS_CONFIRMATION'&&['cancellation04','termination'].some(kind=>item.url==='/pages/contract-plan/index?orderId='+own+'&kind='+kind))return true;
  const workspace='/pages/electronic-contracts/index?orderId='+own;
  return item.url===workspace||typeof item.url==='string'&&item.url.startsWith(workspace+'&taskId=')&&/^[A-Za-z0-9_-]+$/.test(item.url.slice((workspace+'&taskId=').length));
}
module.exports={readScopedOrder,safeOrderRecord,scopedLists,validOrderRelated};
