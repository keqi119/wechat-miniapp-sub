const statuses={SUBMITTED:'已提交，等待运营联系',IN_REVIEW:'运营审核中',NEEDS_INFO:'待补充资料',AWAITING_CONFIRMATION:'请核对最终方案',FIRST_VEHICLE_CONFIRMED:'首车已确认，等待正式方案',FINAL_PLAN_CONFIRMED:'方案已确认',REJECTED:'申请已拒绝',CANCELLED:'申请已取消'};
const {quoteDisclosure,publicTerms}=require('./quote-disclosure');
function applicationActionView(row){
 if(!row)return row;
 const awaiting=row.status==='AWAITING_CONFIRMATION'&&!!row.finalPlan;
 const declared=action=>!Array.isArray(row.actions)||row.actions.some(item=>item.id===action);
 const readinessBlocked=row.orderReadiness?.ready===false||!!row.luxuryPackage&&row.orderReadiness?.ready!==true;
 const orderBlockers=readinessBlocked?(row.orderReadiness?.blockers||[]).filter(item=>typeof item?.message==='string'&&item.message.trim()):[];
 if(readinessBlocked&&!orderBlockers.length)orderBlockers.push({code:'ORDER_NOT_READY',message:'当前套餐尚未开放正式建单，请等待运营确认后续安排。'});
 const disclosure=row.mainCar&&row.finalPlan?quoteDisclosure(row.finalPlan.commercialTerms?.mainCarR4,row.requiresDisclosure,true):null;
 if(awaiting&&disclosure?.blocker)orderBlockers.push({code:'MISSING_QUOTE_DISCLOSURE',message:disclosure.blocker});
 const finalPlan=disclosure?{...row.finalPlan,commercialTerms:{...row.finalPlan.commercialTerms,mainCarR4:publicTerms(disclosure)}}:row.finalPlan;
 return {...row,finalPlan,disclosure,canConfirmFinalPlan:awaiting&&!readinessBlocked&&!disclosure?.blocker&&declared('confirm'),canRejectFinalPlan:awaiting&&declared('reject'),orderBlockers};
}
function luxuryApplicationView(row){
 const linked=row.applicationId&&row.application?.id===row.applicationId?row.application:null;
 const status=linked?.status||row.status,closed=['CANCELLED','REJECTED'].includes(status);
 return {...row,status,statusText:statuses[status]||linked?.statusText||status,
  assignedVehicle:closed?null:row.assignedVehicle,historicalVehicle:closed?row.assignedVehicle||null:null,
  vehicleNotice:closed?'本申请已结束，原首车预留已释放；下列车辆仅为历史安排。':linked?'首台车辆已由运营安排，后续以本申请最新方案与交付记录为准。':'运营将核对资料及车源，与您确认首台用车。意向车型尚未形成预订。',
  canCancel:row.canCancel===true&&!row.applicationId&&!closed&&['SUBMITTED','IN_REVIEW'].includes(status),
  continueText:closed?'查看已结束申请记录':'查看方案与后续办理',
 };
}
module.exports={applicationActionView,luxuryApplicationView};
