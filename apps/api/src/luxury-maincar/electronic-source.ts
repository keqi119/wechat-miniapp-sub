import {hasMainCarBundle} from './document-edition';
import {ensure} from '../common/errors';
import {canonicalHash} from '../customers/types';
import {assertMainCarSnapshot,sceneScopeForDocument} from './policy';
import {mainCarTemplateFor,buildMainCarContractSource,assertMainCarPrice,assertMainCarProduct} from './contracts';
import {isSegmentedMainCar,mainCarScenePricingRule} from './segmented-policy';
import {sceneDailyRentPricingDescription} from '../luxury-scenarios/pricing';
import {usagePolicyAppendix} from '../usage/policy';
import {requireFrozenLuxuryAgreement} from '../partners/luxury-authority';

export function mainCarOrder(order:any){
 const main=order?.businessKind==='LUXURY_MAINCAR',plan=order?.finalPlanSnapshot;
 ensure(main===!!plan?.mainCarSnapshot&&(!main||!plan.luxuryPackageSnapshot),409,'MAINCAR_SOURCE_CHANGED','主驾订单归属与冻结条款不一致');
 return main;
}
export function frozenMainCarSource(order:any){
 ensure(mainCarOrder(order),409,'MAINCAR_SOURCE_CHANGED','找不到主驾来源');
 const p=order.finalPlanSnapshot,s=assertMainCarSnapshot(p.mainCarSnapshot),source=p.mainCarContractSource;
 assertMainCarPrice(s,p);assertMainCarProduct(s,p.productSnapshot);
 ensure((!s.billingPolicy||source?.billingPolicy===s.billingPolicy&&source.monthlyTermsText===s.monthlyTermsText&&source.firstMonthRentFen===s.monthlyFeeAmount)&&source?.family===mainCarTemplateFor(s)&&(!isSegmentedMainCar(s)||source.requestedMonths===p.months),409,'MAINCAR_SOURCE_CHANGED','缺少主驾专用来源');
 const {sourceHash,...facts}=source;
 ensure(sourceHash===canonicalHash(facts)&&canonicalHash(source)===canonicalHash(p.lessorSnapshot.mainCarContractSource)&&source.customerId===order.customerId&&source.applicationId===order.applicationId&&source.offerSnapshotHash===s.snapshotHash&&source.vehicle.id===p.lessorSnapshot.vehicleId&&source.template.id===p.lessorSnapshot.templateId&&source.template.hash===p.lessorSnapshot.templateHash&&source.template.version===p.lessorSnapshot.templateVersion,409,'MAINCAR_SOURCE_CHANGED','主驾合同冻结来源不一致');
 return source;
}
export async function currentMainCarSource(tx:any,order:any){
 const frozen=frozenMainCarSource(order),plan=order.finalPlanSnapshot;
 const application=await tx.application.findUnique({where:{id:order.applicationId}});
 const originalVehicleId=isSegmentedMainCar(order)?plan.lessorSnapshot.vehicleId:order.vehicleId;
 ensure(application?.customerId===order.customerId&&application.vehicleId===originalVehicleId,409,'MAINCAR_SOURCE_CHANGED','申请与订单原始车辆或主体不符');
 const source=await buildMainCarContractSource(tx,application,plan,frozen.template,frozen.documents);
 ensure(canonicalHash(source)===canonicalHash(frozen),409,'MAINCAR_SOURCE_CHANGED','实际主驾来源已变化');
 await requireFrozenLuxuryAgreement(tx,originalVehicleId,plan.lessorSnapshot,plan.revenueRuleSnapshot,plan.lessorSnapshot.leaseRange);
 return source;
}
export function assertMainCarArchive(order:any,version:any,contract:any){
 const source=frozenMainCarSource(order),scope=version.scopeSnapshot;
 ensure(scope?.mainCarSource&&canonicalHash(scope.mainCarSource)===canonicalHash(source)&&version.templateId===source.template.id&&version.templateVersion===source.template.version&&scope.templateHash===source.template.hash&&contract.documentId===source.template.id&&contract.templateVersion===source.template.version&&!scope.v31Sources,409,'MAINCAR_ARCHIVE_MISMATCH','签署档案或正文与客户确认的主驾方案不符');
}
export function mainCarDocumentTerms(plan:any){
 const s=assertMainCarSnapshot(plan.mainCarSnapshot);
 return {usageAppendix:usagePolicyAppendix(plan.usagePolicy),sections:[
  ...(s.billingPolicy?[{title:'主驾订阅月付特别约定',rows:[
   {label:'适用规则',value:s.monthlyTermsText!},
   {label:'首月订阅费及后续每月单价',value:(s.monthlyFeeAmount/100).toFixed(2)+'元'},
   {label:'履约保证金',value:(s.depositAmount/100).toFixed(2)+'元'},
   {label:'最低付费承诺',value:'3 个月，合计 '+(3*s.monthlyFeeAmount/100).toFixed(2)+'元'},
   {label:'每 30 天里程',value:s.mileagePolicy.monthlyAllowanceKm+' 公里'},
  ]}]:[]),
  {title:'约定主驾车与服务',rows:[
   {label:'主驾车型',value:s.models.map(model=>model.brand+' '+model.name).join('、')},{label:'年款范围',value:s.yearMin+'—'+s.yearMax},{label:'车况标准',value:s.conditionStandard},{label:'特殊限制',value:s.specialRestrictions},
   ...(s.billingPolicy?[]:isSegmentedMainCar(s)?[{label:'合同有效期',value:'合同生效起12个月，所有用车须在有效期内结束'},{label:'最低付费承诺',value:'3个月'},{label:'可使用总时长',value:s.months+'个完整服务月'},{label:'首次启用',value:plan.months+'个完整服务月；本段月租须交付前付清'},{label:'锁定主驾月费',value:(s.monthlyFeeAmount/100).toFixed(2)+'元'},{label:'保证金',value:(s.depositAmount/100).toFixed(2)+(hasMainCarBundle(s.documentRelease)?'元（暂停不退）':'元（两个锁定主驾月费；暂停不退）')},{label:'每月里程',value:s.mileagePolicy.monthlyAllowanceKm+'公里；当月清零，不结转；跨车合计'},{label:'退补款时限',value:'结算确认后7个工作日；无争议余额先退'}]:[{label:'订阅期限',value:'3个月'},{label:'每月订阅费',value:(s.monthlyFeeAmount/100).toFixed(2)+'元'},{label:'固定押金',value:'60000.00元'},{label:'季度里程',value:'4500公里，按月核验，按季度结算'}]),
   ...(hasMainCarBundle(s.documentRelease)?[{label:'首车真实年款',value:plan.mainCarContractSource.vehicle.modelYear+'款'},{label:'首车号牌',value:plan.mainCarContractSource.vehicle.plateNumber||'未登记'}]:[]),
   {label:'实际首车 VIN',value:plan.mainCarContractSource.vehicle.vin},{label:'约定交付日',value:plan.startDate.slice(0,10)},{label:'交付安排',value:plan.commercialTerms.handoverArrangement},{label:'车辆标识',value:plan.commercialTerms.vehicleIdentification},{label:'客户地址',value:plan.commercialTerms.customerAddress},
   {label:'充换电约定',value:plan.energyDescription},{label:'适用条件',value:plan.conditions},...plan.productSnapshot.benefits.map((b:any)=>({label:b.name,value:[b.description,b.conditions,b.kind==='COUNT'?String(b.totalQuantity)+b.unit:''].filter(Boolean).join('；')}))]},
  {title:'本单批准的场景规则',rows:[
   ...sceneScopeForDocument(s.sceneModels),
   ...(mainCarScenePricingRule(s)?[{label:'场景换用补差',value:sceneDailyRentPricingDescription}]:[]),
   {label:'规则正文',value:plan.mainCarContractSource.sceneContent}]}]};
}
