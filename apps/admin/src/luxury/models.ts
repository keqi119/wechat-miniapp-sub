import {can,moneyToCents} from '../core.ts';
import {maximumMainCarMonthlyFee,readTermFees,readTermDeposits,type DepositInputs,type DisplayTerm,type TermMonthlyFees} from './term-pricing.ts';
import type {PrepaidSource} from './maincar-prepaid.ts';

export const offersPath='/admin/luxury/maincar-offers';
export const requestsPath='/admin/luxury/maincar-requests';
export const itemPath=(path:string,id:string)=>path+'/'+encodeURIComponent(id);
export type Model={id:string;brand:string;name:string;modelYear:number|null};
export type Car={id:string;title:string;vin?:string;plateNumber?:string;modelDefinitionId:string;virtualAcceptanceScopeId?:string|null;revision:number};
type Scope={vehicleIds:string[];modelDefinitionIds:string[]};
export type Product=Scope&{id:string;productId:string;version:number;name:string;status:string;businessKind:string;configurationVersion?:number;months?:number;minimumTermMonths?:number;mileagePerMonthKm?:number;publishedBy?:string;publishedAt?:string;monthlyFeeAmount:number;termMonthlyFees?:TermMonthlyFees|null;termDepositAmounts?:TermMonthlyFees|null;excessMileagePriceAmount:number;scarceVehicle?:boolean|null;luxuryPricingModelId?:string|null;currentPricingVersionId?:string|null};
export type Limits={allowFireDamage:boolean;allowFloodDamage:boolean;allowStructuralDamage:boolean};
export type Policy={stockMode?:'MODEL';commercialRevision?:string;scarce?:boolean;quarterPolicyDocumentId?:string;monthlyPolicyDocumentId?:string;scenePolicyDocumentId?:string;sceneModelDefinitionIds?:string[];conditionLimits?:Limits;specialRestrictions?:string};
export type Document={id:string;type:string;title:string;status:string;version:number;confirmedBy?:string|null;confirmedAt?:string|null};
export type Snapshot=PrepaidSource&{scenePolicy?:{pricingRule?:string};offerVersionId:string;title:string;models:Model[];yearMin:number;yearMax:number;conditionStandard:string;specialRestrictions:string;excessMileagePriceAmount:number;mileagePolicy:{policyVersion?:string;quarterMonths?:number;quarterAllowanceKm?:number;monthlyAllowanceKm?:number}};
export type Offer=Scope&Partial<Snapshot>&{stockReview?:import('./stock-status.ts').StockReview;checkoutMode?:string;checkoutReadiness?:import('./application-status.ts').CheckoutReadiness;documentRelease?:'R4'|'R7'|'R8'|null;applicationCheck?:import('./application-status.ts').ApplicationCheck;offerId?:string;catalogState?:'HIDDEN'|'VISIBLE'|'HISTORY';publishedTerms?:DisplayTerm[];availableVehicleIds?:string[];id:string;revision:number;version:number;title:string;description:string;status:string;category:string;yearMin:number;yearMax:number;conditionStandard:string;productVersionId:string;policyDraft:Policy;canApply:boolean};
export type MainRequest={stockMode?:'MODEL';id:string;revision:number;status:string;customerId:string;requestedStartDate:string;requestedMonths?:number;note?:string;offerSnapshot:Snapshot;applicationId?:string;application?:{id:string;status:string;statusText:string;finalPlan?:{reviewStatus:string}};orderReadiness:{ready:boolean;blockers:{code:string;message:string}[]}};

export function mainCarRights(user?:{role?:string;permissions:string[]}){
 const read=!!user&&['OPERATIONS','ADMIN'].includes(user.role||'')&&can(user.permissions,'luxury.read');
 const write=read&&can(user!.permissions,'luxury.write');
 return {read,write,source:write&&can(user!.permissions,'products.write')};
}
export {maximumMainCarMonthlyFee};
export function modelSceneDailyRent(monthlyFen:number){
 return Number.isSafeInteger(monthlyFen)&&monthlyFen>0&&monthlyFen<=maximumMainCarMonthlyFee?Math.ceil(monthlyFen/200000)*10000:undefined;
}
export function currentMainCarPricing(version:Product){
 return version.businessKind==='LUXURY_MAINCAR'&&version.status==='PUBLISHED'&&!!version.publishedBy&&!!version.publishedAt&&
  typeof version.scarceVehicle==='boolean'&&
  !!version.luxuryPricingModelId&&version.modelDefinitionIds[0]===version.luxuryPricingModelId;
}
export function sourceDraft(input:{name:string;monthlyYuan:string;sixMonthlyYuan:string;twelveMonthlyYuan:string;depositYuan?:DepositInputs;excessYuan:string;energyDescription:string;conditions:string;months?:string;minimumTermMonths?:string;mileagePerMonthKm?:string;modelDefinitionIds:string[];scarceVehicle?:boolean}){
 const termMonthlyFees=readTermFees(input.monthlyYuan,input.sixMonthlyYuan,input.twelveMonthlyYuan),excessMileagePriceAmount=moneyToCents(input.excessYuan);
 if(!excessMileagePriceAmount)throw Error('超里程单价须为正数');
 if(!input.modelDefinitionIds.length||new Set(input.modelDefinitionIds).size!==input.modelDefinitionIds.length||input.modelDefinitionIds.some(id=>!id))throw Error('请选择车型及适用年款');
 if(typeof input.scarceVehicle!=='boolean')throw Error('请选择普通或稀缺车型');
 if(![input.name,input.energyDescription,input.conditions].every(v=>v.trim()&&v.trim().length<=500))throw Error('请填写产品名称、能源说明与适用条件（各限500字）');
 const integer=(value:string|undefined,min:number,max:number,label:string)=>{if(!value?.trim()||!/^\d+$/.test(value)||!Number.isSafeInteger(Number(value))||Number(value)<min||Number(value)>max)throw Error('请填写有效的'+label);return Number(value);};
 const months=integer(input.months??'3',3,3,'基准周期（3个月）'),minimumTermMonths=integer(input.minimumTermMonths??'3',3,3,'最低付费承诺（3个月）'),mileagePerMonthKm=integer(input.mileagePerMonthKm,0,2147483647,'每服务月包含里程');
 return {revision:0,businessKind:'LUXURY_MAINCAR',configurationVersion:3,name:input.name.trim(),months,minimumTermMonths,monthlyFeeAmount:termMonthlyFees[3],termMonthlyFees,...(input.depositYuan?{termDepositAmounts:readTermDeposits(termMonthlyFees,input.depositYuan)}:{}),excessMileagePriceAmount,mileagePerMonthKm,scarceVehicle:input.scarceVehicle,energyDescription:input.energyDescription.trim(),conditions:input.conditions.trim(),vehicleIds:[],modelDefinitionIds:input.modelDefinitionIds,items:[{kind:'BASE_SUBSCRIPTION'}]};
}
export const statusNames:Record<string,string>={SUBMITTED:'待受理',IN_REVIEW:'审核中',REJECTED:'已拒绝',CANCELLED:'已取消',FIRST_VEHICLE_CONFIRMED:'已确认首车',DRAFT:'草稿',PUBLISHED:'已发布',VOIDED:'已作废',APPROVED:'已通过',PENDING:'待审核',PENDING_REVIEW:'待审核'};
export function requestStatus(status:string,application?:{status:string;statusText?:string}|null){
 if(application&&['CANCELLED','REJECTED'].includes(application.status))return application.statusText||statusNames[application.status];
 return statusNames[status]||status;
}
export function scopedCars<T extends Pick<Car,'id'|'modelDefinitionId'|'virtualAcceptanceScopeId'>>(cars:T[],source:Scope,models:string[]){
 return cars.filter(car=>!car.virtualAcceptanceScopeId&&models.includes(car.modelDefinitionId)&&(source.vehicleIds.includes(car.id)||source.modelDefinitionIds.includes(car.modelDefinitionId)));
}
export function approvedPolicy(doc:Omit<Document,'id'|'title'>,kind:'quarter'|'monthly'|'scene',current=false){
 const existingType=kind==='quarter'?'usage-policy-luxury-maincar-quarter-v1':kind==='monthly'?`usage-policy-luxury-maincar-monthly-v${current?2:1}`:`luxury-scene-policy-v${current?2:1}`;
 const nextType=kind==='scene'?'luxury-scene-policy-v3':kind==='monthly'?'usage-policy-luxury-maincar-monthly-v3':undefined;
 return (doc.type===existingType||current&&doc.type===nextType)&&doc.status==='PUBLISHED'&&doc.version>0&&!!doc.confirmedBy&&!!doc.confirmedAt;
}
export function draftPolicyPair(docs:Document[],prior?:Policy,upgrade=false){
 const unique=(rows:Document[])=>rows.length===1?rows[0].id:'';
 const scenes=docs.filter(doc=>approvedPolicy(doc,'scene',true));
 const latest=scenes.filter(doc=>doc.type==='luxury-scene-policy-v3');
 const scene=upgrade?unique(latest):prior?.scenePolicyDocumentId?
  scenes.find(doc=>doc.id===prior.scenePolicyDocumentId)?.id??'':unique(latest.length?latest:scenes);
 const daily=upgrade||latest.some(doc=>doc.id===scene);
 const mileage=docs.filter(doc=>approvedPolicy(doc,'monthly',true)&&doc.type.endsWith(daily?'-v3':'-v2'));
 const monthly=!upgrade&&prior?.monthlyPolicyDocumentId&&mileage.some(doc=>doc.id===prior.monthlyPolicyDocumentId)
  ?prior.monthlyPolicyDocumentId:unique(mileage);
 return {scene,monthly};
}
export function offerReviewGaps(row:Offer,product:Product|undefined,docs:Document[]){
 const gaps:{message:string;href?:string;action?:string}[]=[];
 if(!product||product.status!=='PUBLISHED'||!product.publishedBy||!product.publishedAt)gaps.push({message:'来源产品尚未核定并发布',href:'#luxury-product-warehouse',action:'核对来源产品'});
 if(!row.vehicleIds.length)gaps.push({message:'尚未选择履约实车，请追加商品草稿补齐'});
 if(!row.policyDraft.conditionLimits)gaps.push({message:'车况限制尚未核定，请追加商品草稿补齐'});
 if(!row.policyDraft.specialRestrictions)gaps.push({message:'特殊限制说明尚未填写，请追加商品草稿补齐'});
 const monthly=product?.configurationVersion===3||row.schema==='LUXURY_MAINCAR_SEGMENTED_V1';
 const current=row.policyDraft.commercialRevision==='LUXURY_MAINCAR_COMMERCIAL_V2';
 const daily=docs.some(doc=>doc.id===row.policyDraft.scenePolicyDocumentId&&doc.type==='luxury-scene-policy-v3');
 for(const [kind,id,title] of [[monthly?'monthly':'quarter',monthly?row.policyDraft.monthlyPolicyDocumentId:row.policyDraft.quarterPolicyDocumentId,monthly?'月度里程政策':'季度里程政策'],['scene',row.policyDraft.scenePolicyDocumentId,'场景服务政策']] as const){
  const doc=docs.find(item=>item.id===id);
  if(!id)gaps.push({message:title+'尚未关联已批准并启用的版本',href:'#legal-documents',action:'核对规则版本'});
  else if(!doc)gaps.push({message:title+'关联的版本未找到，请重新核对',href:'#legal-documents',action:'核对规则版本'});
  else if(!approvedPolicy(doc,kind,current))gaps.push({message:title+'版本尚未批准并启用，或规则类型不匹配',href:'#legal-documents',action:'核对规则版本'});
  else if(row.status==='DRAFT'&&kind==='monthly'&&current&&!doc.type.endsWith(daily?'-v3':'-v2'))gaps.push({message:'月度里程政策须与场景政策配套，请追加草稿选择同版政策',href:'#legal-documents',action:'核对规则版本'});
 }
 return gaps;
}
export function matchingPlans<T extends {vehicleId:string;productVersionId:string;visible:boolean;status:string;subscriptionPlanId:string}>(rows:T[],vehicleId:string,source:string){
 return rows.filter(g=>g.vehicleId===vehicleId&&g.productVersionId===source&&g.visible&&g.status==='PUBLISHED'&&g.subscriptionPlanId);
}
export const modelLabel=(m:Model)=>[m.brand,m.name,m.modelYear?m.modelYear+'款':'年款未登记'].join(' ');
export const carLabel=(v:Car)=>[v.title,v.plateNumber,v.vin].filter(Boolean).join(' · ');
