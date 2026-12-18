const {requiresMainCarDisclosure}=require('../utils/quote-disclosure');
const {applicationActionView} = require('./luxury-application');
function pairedApplication(app,request) {
  const pair=request.application;
  if(!pair || pair.id!==app.id || request.applicationId!==app.id || pair.revision!==app.revision || pair.status!==app.status || pair.finalPlan?.id!==app.finalPlan?.id || pair.finalPlan?.revision!==app.finalPlan?.revision || pair.finalPlan?.commercialHash!==app.finalPlan?.commercialHash) throw Error('关联申请或最终方案版本已变化，请重新读取。');
  const terms=request.terms,plan=app.finalPlan;
  let finalPlan=null;
  if(plan) {
    const policy=plan.usagePolicy,doc=terms.mileagePolicy.document,segmented=terms.schema==='LUXURY_MAINCAR_SEGMENTED_V1';
    const usagePolicyComplete=!!(policy && (segmented?policy.policyVersion==='LUXURY_MAINCAR_MONTHLY_V1'&&policy.baseAllowanceKm===terms.mileagePolicy.monthlyAllowanceKm:policy.policyVersion==='LUXURY_MAINCAR_QUARTER_V1'&&policy.quarterMonths===3&&policy.quarterAllowanceKm===4500) && plan.usagePolicyVersion===policy.policyVersion && policy.packageSnapshotHash===terms.snapshotHash && policy.documentId===doc.documentId && policy.documentVersion===doc.version && policy.templateHash===doc.contentHash && /^[a-f0-9]{64}$/.test(policy.hash) && policy.content?.trim() && policy.excessPriceAmount===terms.excessMileagePriceAmount);
    const complete=usagePolicyComplete && plan.contractMode==='ELECTRONIC' && plan.termsComplete===true && plan.months===(segmented?request.requestedMonths:terms.months) && plan.product?.months===(terms.billingPolicy?terms.baseMonths:terms.months) && (!terms.billingPolicy||plan.mainCarTerms?.billingPolicy===terms.billingPolicy && plan.mainCarTerms?.firstMonthRentFen===terms.monthlyFeeAmount && plan.mainCarTerms?.monthlyTermsText===terms.monthlyTermsText) && plan.product?.minimumTermMonths===(segmented?3:terms.months) && plan.monthlyFeeAmount===terms.monthlyFeeAmount && plan.depositAmount===terms.depositAmount && plan.excessMileagePriceAmount===terms.excessMileagePriceAmount && /^[a-f0-9]{64}$/.test(plan.commercialHash) && !!plan.startDateText && plan.startDateText!=='待确认' && !!plan.notes && !!plan.energyText && Array.isArray(plan.benefits);
    finalPlan={...plan,usagePolicyComplete,complete};
  }
  return applicationActionView({...app,mainCar:true,requiresDisclosure:requiresMainCarDisclosure(terms.documentRelease),sceneScopeText:terms.sceneScopeText,finalPlan,orderReadiness:request.orderReadiness});
}
function dashboardView(row,sub) {
  if(!row?.application?.order || row.application.order.id!==sub?.id || row.applicationId!==sub.applicationId || !sub.statusText)throw Error('订单与主驾申请尚未核对，请刷新。');
  return {id:sub.id,statusText:sub.statusText,canBrowseScenes:sub.status==='ACTIVE'&&!!sub.currentAssignment?.vehicle?.id,currentVehicle:sub.currentAssignment?.vehicle?.title||'尚无已核实的在用车辆',vehicleStageText:sub.vehicleStageText||'',endDate:sub.endDate||'',modelText:row.terms.modelText,yearsText:row.terms.yearsText};
}
module.exports={pairedApplication,dashboardView};
