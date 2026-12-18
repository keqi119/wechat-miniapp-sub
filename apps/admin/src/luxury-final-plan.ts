import {requiresMainCarDisclosure} from './luxury/r4-disclosure.ts';
import type {Field} from './resources.ts';
import type {FinalPlanDefaults} from './final-plan-defaults.ts';
import {electronicPlanBody} from './electronic-source-model.ts';
import {r4PlanFields,readR4Disclosure} from './luxury/r4-disclosure.ts';
import {prepaidTerms} from './luxury/maincar-prepaid.ts';
export function luxuryFixedValues(defaults:FinalPlanDefaults):Record<string,unknown>{
 if(!defaults.luxuryPackage)return {};
 const snapshot=defaults.luxuryPackage,values=defaults.values;
 const segmented=snapshot.schema==='LUXURY_MAINCAR_SEGMENTED_V1';
 const months=segmented?snapshot.requestedMonths:snapshot.months;
 const prepaid=prepaidTerms(snapshot);
 if(prepaid&&!prepaid.ok)throw Error(prepaid.message);
 if(prepaid&&defaults.contractMode!=='ELECTRONIC')throw Error('按月预付的主驾申请须使用配套电子签方案，请核对签约方式。');
 if(!prepaid&&segmented&&(!Number.isSafeInteger(months)||Number(months)<1||Number(months)>snapshot.months||snapshot.minimumTermMonths!==3||snapshot.depositAmount!==snapshot.monthlyFeeAmount*2))throw Error('分段订阅来源不完整，请重新读取');
 // The validated billing snapshot fixes both the amount and the basis. A fixed
 // deposit may equal two monthly fees without being a multiplier-based deposit.
 const kind=prepaid?snapshot.depositKind:segmented?'TWO_MONTHS':'FIXED';
 if(snapshot.depositKind!==kind||values.depositKind!==kind||!Number.isSafeInteger(values.depositAmount)||values.depositAmount!==snapshot.depositAmount||values.monthlyFeeAmount!==snapshot.monthlyFeeAmount||values.months!==months)throw Error('冻结条款与服务端报价不一致，请重新读取');
 return {monthlyFeeAmount:values.monthlyFeeAmount,months:values.months,depositAmount:values.depositAmount,depositKind:kind,pricingMode:'STANDARD',priceAdjustmentReason:'',acceptancePricingScope:undefined,...(values.agreedFeeComponents?{agreedBaseFeeAmount:values.agreedFeeComponents.baseFeeAmount,agreedMileageFeeAmount:values.agreedFeeComponents.mileageMonthlyFeeAmount}:{})};
}
export function luxuryFinalPlanFields(fields:Field[],defaults:FinalPlanDefaults):Field[]{
 if(!defaults.luxuryPackage)return fields;luxuryFixedValues(defaults);
 const segmented=defaults.luxuryPackage.schema==='LUXURY_MAINCAR_SEGMENTED_V1';
 if(segmented&&defaults.contractMode==='ELECTRONIC'){
  fields=fields.filter(f=>!['agreedBaseFeeAmount','agreedMileageFeeAmount'].includes(f.key));
  if(requiresMainCarDisclosure(defaults.luxuryPackage.documentRelease)){
   fields.push(...r4PlanFields.map(({key,label}):Field=>({key,label,required:true,maxLength:500,
    ...(key==='insuranceDetails'?{type:'textarea',hint:'按本车实际披露材料及接收记录填写，每项最多 500 字。'}:{})})));
  }
 }
 const prepaid=prepaidTerms(defaults.luxuryPackage);
 const visible=fields.filter(f=>!['pricingMode','priceAdjustmentReason'].includes(f.key));
 if(prepaid){
  const index=visible.findIndex(f=>f.key==='depositAmount');
  if(index>=0&&visible.some(f=>f.key==='monthlyFeeAmount')){
   const [deposit]=visible.splice(index,1);
   visible.splice(visible.findIndex(f=>f.key==='monthlyFeeAmount')+1,0,deposit);
  }
 }
 return visible.map(f=>{
  if(prepaid&&f.key==='creditRuleVersion')return {...f,label:'信用核验规则版本'};
  if(f.key==='depositAmount'){
   const hint=prepaid&&defaults.luxuryPackage?.depositKind==='FIXED'?'履约保证金按申请时所选周期锁定，暂停期间保留。':
    segmented?'保证金为两个锁定主驾月费，暂停不退':'来自申请冻结套餐的固定押金，不按信用档位倍数计算';
   return {...f,label:segmented?'履约保证金（元）':f.label,readOnly:true,creditDerived:false,submit:false,hint};
  }
  if(f.key==='months')return {...f,label:prepaid?'订阅周期（月）':segmented?'本次用车月数':f.label,readOnly:true,min:defaults.values.months,max:defaults.values.months,
   hint:prepaid?'按客户选定的总周期核对，首期预付 1 个月租金。':segmented?'本次申请冻结的用车月数；12个月内最低付费承诺为3个月':'来自申请冻结套餐的固定期限'};
  if(['monthlyFeeAmount','agreedBaseFeeAmount','agreedMileageFeeAmount'].includes(f.key))return {...f,readOnly:true,hint:'来自发布产品和申请冻结套餐，不能在本单改价'};
  return f;
 });
}
export function luxuryFinalPlanBody(body:Record<string,unknown>,defaults:FinalPlanDefaults){
 if(!defaults.luxuryPackage)return body;luxuryFixedValues(defaults);
 if(body.monthlyFeeAmount!==defaults.values.monthlyFeeAmount||body.months!==defaults.values.months)throw Error('本单费用与期限必须保持申请冻结套餐');
 const {priceAdjustmentReason:_,...rest}=body;return {...rest,pricingMode:'STANDARD',depositAmount:defaults.values.depositAmount};
}
export function preparedPlanBody(body:Record<string,unknown>,defaults:FinalPlanDefaults):Record<string,unknown>{
 if(defaults.contractMode!=='ELECTRONIC')return luxuryFinalPlanBody(body,defaults);
 if(defaults.luxuryPackage?.schema!=='LUXURY_MAINCAR_SEGMENTED_V1')return luxuryFinalPlanBody(electronicPlanBody(body),defaults);
 // Main-car uses one frozen monthly fee. The electric product's fee split is inapplicable.
 const {vehicleIdentification,customerAddress,handoverArrangement,agreedBaseFeeAmount,agreedMileageFeeAmount,
  agreedFeeComponents,firstDueDate,...rest}=body;
 for(const {key} of r4PlanFields)delete rest[key];
 const commercialTerms={vehicleIdentification,customerAddress,handoverArrangement,
  ...(requiresMainCarDisclosure(defaults.luxuryPackage.documentRelease)?{mainCarR4:readR4Disclosure(body,true)}:{})};
 return luxuryFinalPlanBody({...rest,commercialTerms},defaults);
}
