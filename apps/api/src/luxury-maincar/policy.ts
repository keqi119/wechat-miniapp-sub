import {hasMainCarBundle,type MainCarEdition} from './document-edition';
import {r4MileageType,reviewedPolicyRelease,mainCarDocuments} from './r4-documents';
import {termMonthlyFeesInput,type TermMonthlyFees,termDepositAmountsInput,type TermDepositAmounts,validTermDeposits} from '../products/types';
import {monthlyTermsText} from './monthly-terms';
import {monthlyBillingPolicy,monthlyTermMonths,sharedMileageRule,monthlyExitRule} from './monthly-version';
import {ensure} from '../common/errors';
import {hash} from '../common/data';
import {sameCatalogModel} from './catalog-name';
import {canonicalHash} from '../customers/types';
import {offerModelIds,policyDraft} from './types';
import {dailyRentMainCarTemplateType,isSegmentedMainCar,segmentedMainCarSchema,monthlyMainCarPolicyVersion,monthlyMainCarDocumentType,segmentedCommercialPolicy,legacySegmentedCommercialPolicy,isCurrentLuxuryCommercialPolicy,currentMonthlyMainCarDocumentType,currentSceneDocumentType,dailyRentSceneDocumentType,dailyRentSegmentedCommercialPolicy,luxuryCommercialRevision,mainCarScenePricingRule} from './segmented-policy';
import {sceneDailyRentPricingRule,type ScenePricingRule} from '../luxury-scenarios/pricing-types';
export {isSegmentedMainCar} from './segmented-policy';

export const quarterDocumentType='usage-policy-luxury-maincar-quarter-v1';
export const sceneDocumentType='luxury-scene-policy-v1';
export const monthlyDocumentType=monthlyMainCarDocumentType;
export const mainCarMileageDocumentType=(snapshot:any)=>hasMainCarBundle(snapshot?.documentRelease)?r4MileageType:isCurrentLuxuryCommercialPolicy(snapshot)?currentMonthlyMainCarDocumentType:isSegmentedMainCar(snapshot)?monthlyDocumentType:quarterDocumentType;
export const mainCarSceneDocumentType=(snapshot:any)=>mainCarScenePricingRule(snapshot)?dailyRentSceneDocumentType:isCurrentLuxuryCommercialPolicy(snapshot)?currentSceneDocumentType:sceneDocumentType;
export function draftSceneDocumentType(docs:any[],id:string|undefined,current:boolean){
 if(!current)return sceneDocumentType;
 const document=docs.find(doc=>doc.id===id);
 return document?.type===dailyRentSceneDocumentType?dailyRentSceneDocumentType:currentSceneDocumentType;
}
export function mainCarPolicyDocumentRef(docs:any[],id:string|undefined,type:string){
 const doc=docs.find(doc=>doc.id===id);
 ensure(doc?.status==='PUBLISHED'&&doc.type===type&&doc.confirmedBy&&doc.confirmedAt&&doc.version>0&&doc.content?.trim(),409,'MAINCAR_POLICY_UNAPPROVED','须先批准并发布对应规则文件');
 return {documentId:doc.id,version:doc.version,contentHash:hash(doc.content)};
}
export interface ModelSource {id:string;brand:string;name:string;modelYear:number|null}
function validSceneModel(model:ModelSource|undefined):model is ModelSource{
 return !!model&&typeof model.brand==='string'&&!!model.brand.trim()&&typeof model.name==='string'&&!!model.name.trim()
  &&typeof model.modelYear==='number'&&Number.isInteger(model.modelYear)&&model.modelYear>=1900&&model.modelYear<=2100;
}
export function sceneModelsFromIds(ids:string[]|undefined,sources:ModelSource[]){
 return ids?.map(id=>{
  const model=sources.find(candidate=>candidate.id===id);
  ensure(validSceneModel(model),409,'MAINCAR_SCENE_MODEL_INVALID','请核对换用车型及其年款');
  const {brand,name,modelYear}=model;
  return {id,brand,name,modelYear};
 });
}
export function sceneScopeForDocument(models:ModelSource[]|undefined){
 if(models===undefined)return [];
 return [{label:'允许换用车型',value:models.length?models.map(model=>[model.brand,model.name,model.modelYear+'款'].join(' ')).join('、'):'仅主驾'}];
}
export function buildMainCarSnapshot(row:any,product:any,docs:any[],modelSources:ModelSource[],sceneModelSources=modelSources):MainCarSnapshot{
 const models=row.modelDefinitionIds.map((id:string)=>{
  const model=modelSources.find(model=>model.id===id);
  ensure(model&&model.brand.trim()&&model.name.trim()&&model.modelYear!=null&&Number.isInteger(model.modelYear)&&model.modelYear>=row.yearMin&&model.modelYear<=row.yearMax,409,'MAINCAR_MODEL_REQUIRED','车型定义或年款与约定不一致');
  return {id:model.id,brand:model.brand,name:model.name,modelYear:model.modelYear};
 }) as ModelSource[];
 ensure(models.length>0&&models.every(model=>model.brand===models[0].brand&&model.name===models[0].name),409,'MAINCAR_MODEL_REQUIRED','每一主驾商品须指定同一品牌车型');
 if(typeof product.scarceVehicle==='boolean')ensure(
  models.every(model=>product.modelDefinitionIds?.includes(model.id))&&
   row.yearMin===Math.min(...models.map(model=>model.modelYear!))&&row.yearMax===Math.max(...models.map(model=>model.modelYear!)),
  409,'MAINCAR_MODEL_REQUIRED','商品车型及年款须与唯一车型定价一致'
 );
 const draft=policyDraft.parse(row.policyDraft);
 const sceneModels=sceneModelsFromIds(draft.sceneModelDefinitionIds,sceneModelSources);
 const segmented=product.configurationVersion===3,current=draft.commercialRevision===luxuryCommercialRevision;
 const scenePolicyType=draftSceneDocumentType(docs,draft.scenePolicyDocumentId,current);
 const dailyRent=scenePolicyType===dailyRentSceneDocumentType;
 const r4=dailyRent&&docs.some(doc=>doc.id===draft.monthlyPolicyDocumentId&&doc.type===r4MileageType);
 const activeContracts=r4&&row.status==='DRAFT'?docs.filter(doc=>doc.type===dailyRentMainCarTemplateType&&doc.status==='PUBLISHED'):[];
 ensure(activeContracts.length<=1,409,'MAINCAR_R4_CHANGED','存在重复启用的主合同，请先核对文书版本');
 const documentRelease=r4?reviewedPolicyRelease(docs.find(doc=>doc.id===draft.monthlyPolicyDocumentId),
  docs.find(doc=>doc.id===draft.scenePolicyDocumentId),row.status==='DRAFT'?activeContracts[0]:row.snapshot?.documentRelease):undefined;
 ensure(!current||segmented,409,'MAINCAR_PRODUCT_TERMS','当前商务规则仅适用于分段主驾产品');
 ensure(product.businessKind==='LUXURY_MAINCAR'&&(product.configurationVersion===undefined||[1,3].includes(product.configurationVersion)),409,'MAINCAR_PRODUCT_UNAPPROVED','主驾须使用对应独立业务产品配置');
 ensure(product.productVersionId===row.productVersionId&&product.minimumTermMonths===3&&(segmented?Number.isInteger(product.months)&&product.months>=3&&product.months<=12&&Number.isInteger(product.mileagePerMonthKm)&&product.mileagePerMonthKm>=0&&product.mileagePerMonthKm<=2147483647:product.months===3&&product.mileagePerMonthKm===1500),409,'MAINCAR_PRODUCT_TERMS','主驾产品期限或里程配置不完整');
 ensure([product.monthlyFeeAmount,product.excessMileagePriceAmount].every(value=>Number.isInteger(value)&&value>0&&value<=2147483647),409,'MAINCAR_PRICE_REQUIRED','请先核定并发布月费及超里程单价');
 ensure(draft.conditionLimits&&draft.specialRestrictions&&row.vehicleIds.length,409,'MAINCAR_OFFER_INCOMPLETE','请核定车况、特殊限制及真实车源');
 ensure(!segmented||product.monthlyFeeAmount<=715827882,409,'MAINCAR_PRICE_REQUIRED','最低三个月承诺超过金额上限');
 if(draft.stockMode)ensure(segmented&&product.termMonthlyFees&&product.termDepositAmounts,409,'MAINCAR_MODEL_REQUIRED','按车型供车须使用三档月费和保证金');
 const data={
  ...(draft.stockMode?{stockMode:draft.stockMode}:{}),
  ...(segmented&&product.termDepositAmounts?{termDepositAmounts:termDepositAmountsInput.parse(product.termDepositAmounts)}:{}),
  ...(segmented&&product.termMonthlyFees?{termMonthlyFees:termMonthlyFeesInput.parse(product.termMonthlyFees)}:{}),
  ...(documentRelease?{documentRelease}:{}),
  schema:segmented?segmentedMainCarSchema:'LUXURY_MAINCAR_V1',offerId:row.offerId,offerVersionId:row.id,version:row.version,title:row.title,description:row.description,category:row.category,
  models,modelDefinitionIds:row.modelDefinitionIds,yearMin:row.yearMin,yearMax:row.yearMax,conditionStandard:row.conditionStandard,conditionLimits:draft.conditionLimits,specialRestrictions:draft.specialRestrictions,vehicleIds:row.vehicleIds,
  productVersionId:product.productVersionId,productHash:canonicalHash(product),monthlyFeeAmount:product.monthlyFeeAmount as number,months:segmented?product.months:3,depositKind:segmented&&!product.termDepositAmounts?'TWO_MONTHS':'FIXED',depositAmount:segmented?(product.termDepositAmounts?.[3]??product.monthlyFeeAmount*2):6000000,excessMileagePriceAmount:product.excessMileagePriceAmount as number,
  ...(segmented?{minimumTermMonths:3,validityMonths:12,minimumSegmentMonths:1,segmentedPolicy:{...(dailyRent?dailyRentSegmentedCommercialPolicy:current?segmentedCommercialPolicy:legacySegmentedCommercialPolicy),scarceVehicle:product.scarceVehicle??draft.scarce??false}}:
   typeof product.scarceVehicle==='boolean'?{scarceVehicle:product.scarceVehicle}:{}),
  mileagePolicy:segmented?{policyVersion:monthlyMainCarPolicyVersion,monthlyAllowanceKm:product.mileagePerMonthKm,document:mainCarPolicyDocumentRef(docs,draft.monthlyPolicyDocumentId,r4?r4MileageType:current?currentMonthlyMainCarDocumentType:monthlyDocumentType)}:{policyVersion:'LUXURY_MAINCAR_QUARTER_V1',quarterMonths:3,quarterAllowanceKm:4500,document:mainCarPolicyDocumentRef(docs,draft.quarterPolicyDocumentId,quarterDocumentType)},
  ...(draft.sceneModelDefinitionIds===undefined?{}:{sceneModelDefinitionIds:[...draft.sceneModelDefinitionIds],sceneModels}),
  scenePolicy:{policyVersion:current?'LUXURY_SCENE_V2':'LUXURY_SCENE_V1',document:mainCarPolicyDocumentRef(docs,draft.scenePolicyDocumentId,scenePolicyType),...(dailyRent?{pricingRule:sceneDailyRentPricingRule}:{})}
 };
 return {...data,snapshotHash:canonicalHash(data)};
}
export type MainCarSnapshot={monthlyExitRule?:typeof monthlyExitRule;monthlyMileageRule?:typeof sharedMileageRule;initialActivationRule?:'AVAILABLE_WINDOW_V1';stockMode?:'MODEL';termDepositAmounts?:TermDepositAmounts;termMonthlyFees?:TermMonthlyFees;billingPolicy?:typeof monthlyBillingPolicy;baseOfferSnapshotHash?:string;baseMonths?:number;firstMonthRentFen?:number;monthlyTermsText?:string;documentRelease?:MainCarEdition;schema:string;offerId:string;offerVersionId:string;version:number;title:string;description:string;category:string;models:ModelSource[];modelDefinitionIds:string[];yearMin:number;yearMax:number;conditionStandard:string;conditionLimits:{allowFireDamage:boolean;allowFloodDamage:boolean;allowStructuralDamage:boolean};specialRestrictions:string;vehicleIds:string[];productVersionId:string;productHash:string;monthlyFeeAmount:number;months:number;depositKind:string;depositAmount:number;excessMileagePriceAmount:number;scarceVehicle?:boolean;minimumTermMonths?:number;validityMonths?:number;minimumSegmentMonths?:number;segmentedPolicy?:(typeof dailyRentSegmentedCommercialPolicy|typeof segmentedCommercialPolicy|typeof legacySegmentedCommercialPolicy)&{scarceVehicle:boolean};mileagePolicy:{policyVersion:string;quarterMonths?:number;quarterAllowanceKm?:number;monthlyAllowanceKm?:number;document:{documentId:string;version:number;contentHash:string}};sceneModelDefinitionIds?:string[];sceneModels?:ModelSource[];scenePolicy:{policyVersion:string;document:{documentId:string;version:number;contentHash:string};pricingRule?:ScenePricingRule};snapshotHash:string};
/** Never mutate the price version or reuse a customer-selected period as an initial bill count. */
export function freezeMonthlyApplication(base:MainCarSnapshot,months:number,expectedHash:string):MainCarSnapshot{
 const source=assertMainCarSnapshot(base),term=monthlyTermMonths(months);
 ensure(isSegmentedMainCar(source)&&!source.billingPolicy&&source.snapshotHash===expectedHash,409,'MAINCAR_SOURCE_CHANGED','车型月费或订阅条款已更新，请重新申请');
 const {snapshotHash,...data}=source;
 const rate=source.termMonthlyFees?.[term];
 ensure(rate,409,'TERM_FEES_REQUIRED','本车型尚未发布周期月费，请稍后再试');
 const facts={...data,baseOfferSnapshotHash:snapshotHash,baseMonths:source.months,months:term,minimumSegmentMonths:0,
  monthlyExitRule,monthlyMileageRule:sharedMileageRule,initialActivationRule:'AVAILABLE_WINDOW_V1' as const,billingPolicy:monthlyBillingPolicy,monthlyFeeAmount:rate,depositAmount:source.termDepositAmounts?.[term]??2*rate,firstMonthRentFen:rate,monthlyTermsText:monthlyTermsText(term)};
 return {...facts,snapshotHash:canonicalHash(facts)};
}
export function assertMainCarSnapshot(snapshot:any):MainCarSnapshot{
 ensure(snapshot&&typeof snapshot==='object'&&!Array.isArray(snapshot),409,'MAINCAR_SNAPSHOT_INVALID','主驾冻结条款缺失');
 const {snapshotHash,...data}=snapshot;
 if(data.stockMode!==undefined)ensure(data.stockMode==='MODEL'&&data.termMonthlyFees&&data.termDepositAmounts&&isSegmentedMainCar(data),409,'MAINCAR_SNAPSHOT_INVALID','主驾车源范围与定价不符');
 if(data.termDepositAmounts!==undefined){
  const deposits=termDepositAmountsInput.safeParse(data.termDepositAmounts);
  ensure(deposits.success&&isSegmentedMainCar(data)&&data.depositKind==='FIXED'&&validTermDeposits(data.termMonthlyFees,deposits.data),409,'MAINCAR_SNAPSHOT_INVALID','请核对各订阅周期的履约保证金');
 }
 if(data.termMonthlyFees!==undefined){
  const fees=termMonthlyFeesInput.safeParse(data.termMonthlyFees);
  ensure(fees.success&&isSegmentedMainCar(data)&&(data.billingPolicy?data.monthlyFeeAmount===fees.data[data.months as 3|6|12]:data.months===3&&data.monthlyFeeAmount===fees.data[3]),409,'MAINCAR_SNAPSHOT_INVALID','请核对车型各订阅周期的月费');
 }
 if(data.monthlyExitRule!==undefined||data.monthlyMileageRule!==undefined||data.initialActivationRule!==undefined||data.billingPolicy!==undefined||data.baseOfferSnapshotHash!==undefined||data.monthlyTermsText!==undefined||data.firstMonthRentFen!==undefined||data.baseMonths!==undefined){
  const {monthlyExitRule:exit,monthlyMileageRule,initialActivationRule,billingPolicy,baseOfferSnapshotHash,baseMonths,firstMonthRentFen,monthlyTermsText:terms,...original}=data;
  ensure((exit===undefined||exit===monthlyExitRule&&monthlyMileageRule===sharedMileageRule)&&(monthlyMileageRule===undefined||monthlyMileageRule===sharedMileageRule)&&(initialActivationRule===undefined||initialActivationRule==='AVAILABLE_WINDOW_V1')&&billingPolicy===monthlyBillingPolicy&&isSegmentedMainCar(original)&&[3,6,12].includes(original.months)&&original.minimumSegmentMonths===0&&
    original.termMonthlyFees&&original.depositAmount===(original.termDepositAmounts?.[original.months as 3|6|12]??2*firstMonthRentFen)&&firstMonthRentFen===original.monthlyFeeAmount&&terms===monthlyTermsText(original.months)&&snapshotHash===canonicalHash(data),409,'MAINCAR_SNAPSHOT_INVALID','月付周期或签约条款已变化');
  assertMainCarSnapshot({...original,monthlyFeeAmount:original.termMonthlyFees[3],depositAmount:original.termDepositAmounts?.[3]??original.termMonthlyFees[3]*2,months:baseMonths,minimumSegmentMonths:1,snapshotHash:baseOfferSnapshotHash});
  return snapshot;
 }
 const sceneIds=data.sceneModelDefinitionIds;
 const sceneModels=data.sceneModels;
 const pricingRule=mainCarScenePricingRule(data);
 if(data.documentRelease!==undefined)ensure(hasMainCarBundle(data.documentRelease)&&pricingRule&&
  data.mileagePolicy?.document?.contentHash===hash(mainCarDocuments(data.documentRelease).M03.content)&&
  data.scenePolicy?.document?.contentHash===hash(mainCarDocuments(data.documentRelease).M04.content),409,'MAINCAR_SNAPSHOT_INVALID','主驾文书版本与冻结规则不一致');
 ensure(data.scenePolicy?.pricingRule===pricingRule,409,'MAINCAR_SNAPSHOT_INVALID','主驾场景冻结计价规则已变化');
 ensure(sceneIds===undefined?sceneModels===undefined:offerModelIds.safeParse(sceneIds).success&&Array.isArray(sceneModels)
   &&sceneIds.length===sceneModels.length&&sceneModels.every((model:ModelSource,index:number)=>validSceneModel(model)&&model.id===sceneIds[index]),
   409,'MAINCAR_SNAPSHOT_INVALID','主驾冻结换用车型已变化');
 if(isSegmentedMainCar(data)){
  const valid=(n:any)=>Number.isSafeInteger(n)&&n>=0&&n<=2147483647;
  const current=isCurrentLuxuryCommercialPolicy(data);
  const commercialPolicy=pricingRule?dailyRentSegmentedCommercialPolicy:current?segmentedCommercialPolicy:legacySegmentedCommercialPolicy;
  ensure(snapshotHash===canonicalHash(data)&&Number.isInteger(data.months)&&data.months>=3&&data.months<=12&&data.minimumTermMonths===3&&data.validityMonths===12&&data.minimumSegmentMonths===1&&data.depositKind===(data.termDepositAmounts?'FIXED':'TWO_MONTHS')&&valid(data.monthlyFeeAmount)&&data.monthlyFeeAmount>0&&data.monthlyFeeAmount<=715827882&&valid(data.depositAmount)&&data.depositAmount===(data.termDepositAmounts?.[3]??data.monthlyFeeAmount*2)&&valid(data.excessMileagePriceAmount)&&data.excessMileagePriceAmount>0&&data.mileagePolicy?.policyVersion===monthlyMainCarPolicyVersion&&valid(data.mileagePolicy.monthlyAllowanceKm)&&typeof data.segmentedPolicy?.scarceVehicle==='boolean'&&canonicalHash(data.segmentedPolicy)===canonicalHash({...commercialPolicy,scarceVehicle:data.segmentedPolicy.scarceVehicle})&&data.scenePolicy?.policyVersion===(current?'LUXURY_SCENE_V2':'LUXURY_SCENE_V1'),409,'MAINCAR_SNAPSHOT_INVALID','分段主驾冻结条款已变化');
  return snapshot;
 }
 ensure(data.schema==='LUXURY_MAINCAR_V1'&&snapshotHash===canonicalHash(data)&&data.months===3&&data.depositKind==='FIXED'&&data.depositAmount===6000000&&data.mileagePolicy?.quarterAllowanceKm===4500&&data.mileagePolicy.policyVersion==='LUXURY_MAINCAR_QUARTER_V1'&&data.scenePolicy?.policyVersion==='LUXURY_SCENE_V1',409,'MAINCAR_SNAPSHOT_INVALID','主驾冻结条款已变化');
 return snapshot;
}
export type MainCarVehicleCriteria=Pick<MainCarSnapshot,'models'|'yearMin'|'yearMax'|'vehicleIds'>&Partial<Pick<MainCarSnapshot,'conditionLimits'>>;

export function mainCarVehicleFacts(snapshot:MainCarVehicleCriteria,vehicle:any,requireOfferInventory=true){
 const actual=vehicle?.conditionAssessment,limits=snapshot.conditionLimits;
 const model=vehicle?.modelDefinition;
 const promised=snapshot.models.find(source=>source.id===vehicle?.modelDefinitionId);
 const modelMatches=promised&&promised.modelYear!=null&&promised.modelYear>=snapshot.yearMin&&promised.modelYear<=snapshot.yearMax&&sameCatalogModel(model,promised);
 const identity=!!(/^[A-HJ-NPR-Z0-9]{17}$/.test(vehicle?.vin||'')&&!vehicle.virtualAcceptanceScopeId&&(!requireOfferInventory||snapshot.vehicleIds.includes(vehicle.id))&&modelMatches);
 const assessed=!!actual&&[actual.fireDamage,actual.floodDamage,actual.structuralDamage].every(flag=>typeof flag==='boolean');
 const withinLimits=assessed&&!!limits&&(!actual.fireDamage||limits.allowFireDamage)&&(!actual.floodDamage||limits.allowFloodDamage)&&(!actual.structuralDamage||limits.allowStructuralDamage);
 return {identity,assessed,withinLimits};
}

export function assertMainCarVehicle(snapshot:MainCarSnapshot,vehicle:any,requireOfferInventory=true){
 const facts=mainCarVehicleFacts(snapshot,vehicle,requireOfferInventory);
 ensure(facts.identity&&facts.withinLimits,409,'MAINCAR_VEHICLE_MISMATCH','实车、年款或已核验车况不符合主驾承诺');
}
