import {hasMainCarBundle} from './document-edition';
import {readMainCarBundle,type R4Bundle} from './r4-documents';
import {z} from 'zod';
import {ensure} from '../common/errors';
import {hash} from '../common/data';
import {canonicalHash} from '../customers/types';
import {assertMainCarSnapshot, assertMainCarVehicle,mainCarMileageDocumentType,mainCarSceneDocumentType} from './policy';
import {isSegmentedMainCar,segmentedMainCarTemplateType,currentSegmentedMainCarTemplateType,dailyRentMainCarTemplateType,isCurrentLuxuryCommercialPolicy,mainCarScenePricingRule} from './segmented-policy';

export const mainCarTemplateType='ELECTRONIC_LUXURY_MAINCAR_V1';
const approvedBody=z.object({schema:z.literal(mainCarTemplateType),body:z.string().trim().min(1),requiredSigners:z.tuple([z.literal('CUSTOMER'),z.literal('OWNER'),z.literal('PLATFORM')])}).strict();
const segmentedBody=approvedBody.extend({schema:z.literal(segmentedMainCarTemplateType)});
export const mainCarTemplateFor=(snapshot:any)=>mainCarScenePricingRule(snapshot)?dailyRentMainCarTemplateType:isCurrentLuxuryCommercialPolicy(snapshot)?currentSegmentedMainCarTemplateType:isSegmentedMainCar(snapshot)?segmentedMainCarTemplateType:mainCarTemplateType;
export const isMainCarTemplateType=(type:unknown)=>type===mainCarTemplateType||type===segmentedMainCarTemplateType||type===currentSegmentedMainCarTemplateType||type===dailyRentMainCarTemplateType;
export type MainCarTemplateReference={id:string;version:number;hash:string};
export function mainCarBody(doc:any,frozen?:MainCarTemplateReference){
 if(frozen)ensure(doc&&doc.id===frozen.id&&doc.version===frozen.version&&hash(doc.content)===frozen.hash,409,'MAINCAR_TEMPLATE_CHANGED','须读取原订单冻结的模板版本和正文');
 ensure(isMainCarTemplateType(doc?.type)&&(doc.status==='PUBLISHED'||frozen&&doc.status==='RETIRED')&&doc.confirmedBy?.trim()&&doc.confirmedAt&&doc.publishedAt&&new Date(doc.publishedAt)>=new Date(doc.confirmedAt)&&Number.isSafeInteger(doc.version)&&doc.version>0,409,'MAINCAR_TEMPLATE_REQUIRED','主驾订阅专用正文须经批准发布');
 const parsed=validateMainCarTemplateContent(doc.content);ensure(parsed.schema===doc.type,409,'MAINCAR_TEMPLATE_INVALID','正文内容与模板业务版本不一致');return parsed.body;
}
export async function requireDailyRentMainCarTemplate(tx:any){
 const rows=await tx.legalDocument.findMany({where:{type:dailyRentMainCarTemplateType,status:'PUBLISHED'},take:2});
 ensure(rows.length===1&&rows[0].type===dailyRentMainCarTemplateType,409,'MAINCAR_TEMPLATE_REQUIRED','请先核定并发布一份支持场景临租日价的主驾订阅合同');
 mainCarBody(rows[0]);
}
export function validateMainCarTemplateContent(content:string,expectedType?:string){
 let raw:unknown;try{raw=JSON.parse(content);}catch{}
 const parsed=z.union([approvedBody,segmentedBody,approvedBody.extend({schema:z.literal(currentSegmentedMainCarTemplateType)}),approvedBody.extend({schema:z.literal(dailyRentMainCarTemplateType)})]).safeParse(raw);
 ensure(parsed.success,409,'MAINCAR_TEMPLATE_INVALID','主驾合同正文与签署主体配置不完整');
 ensure(expectedType===undefined||parsed.data.schema===expectedType,400,'VALIDATION','主驾合同正文与文书类型不匹配，请重新核对版本');
 return parsed.data;
}
export function mainCarApplication(app:any){
 const main=app?.businessKind==='LUXURY_MAINCAR';
 ensure(main===!!app?.mainCarSnapshot&&(!main||!app.luxuryPackageSnapshot),409,'MAINCAR_APPLICATION_SOURCE','主驾业务归属与冻结来源不一致');
 return main;
}
export function assertMainCarPrice(snapshot:any,terms:any){
 const s=assertMainCarSnapshot(snapshot);
 const segmented=isSegmentedMainCar(s);
 ensure(!terms.acceptancePricing&&(!terms.pricingMode||terms.pricingMode==='STANDARD')&&terms.monthlyFeeAmount===s.monthlyFeeAmount&&(s.billingPolicy?terms.months===s.months:segmented?Number.isInteger(terms.months)&&terms.months>=1&&terms.months<=s.months:terms.months===s.months)&&(terms.depositAmount===undefined||terms.depositAmount===s.depositAmount)&&terms.excessMileagePriceAmount===s.excessMileagePriceAmount&&terms.mileagePerMonthKm===(segmented?s.mileagePolicy.monthlyAllowanceKm:1500),409,'MAINCAR_PRICE_CHANGED','须采用该主驾商品已核准月费、押金和里程单价');
}
export function assertMainCarRequestedMonths(application:any,months:number){const s=assertMainCarSnapshot(application.mainCarSnapshot);if(isSegmentedMainCar(s))ensure(Number.isInteger(application.mainCarRequestedMonths)&&application.mainCarRequestedMonths>=1&&(s.billingPolicy?application.mainCarRequestedMonths===s.months:application.mainCarRequestedMonths<=s.months)&&months===application.mainCarRequestedMonths,409,'MAINCAR_SEGMENT_MONTHS_CHANGED','订阅期限须与客户申请冻结选择一致');}
export function assertMainCarProduct(snapshot:any,listed:any){
 const s=assertMainCarSnapshot(snapshot);
 const {listingId,listingRevision,sourceHash,...product}=listed??{};
 ensure(product.businessKind==='LUXURY_MAINCAR'&&s.productHash===canonicalHash(product)&&s.productVersionId===product.productVersionId,409,'MAINCAR_PRODUCT_CHANGED','主驾产品与申请冻结版本不一致');
}
export async function readMainCarRule(tx:any,ref:any,type:string,historical=false){
 const doc=await tx.legalDocument.findUnique({where:{id:ref.documentId}});
 ensure(doc?.id===ref.documentId&&doc.version===ref.version&&doc.type===type&&(doc.status==='PUBLISHED'||historical&&doc.status==='RETIRED'&&doc.publishedAt&&new Date(doc.publishedAt)>=new Date(doc.confirmedAt))&&doc.confirmedAt&&doc.confirmedBy&&hash(doc.content)===ref.contentHash,409,'MAINCAR_RULE_CHANGED','当前批准规则与主驾商品冻结来源不一致');
 return doc;
}
export async function buildMainCarContractSource(tx:any,application:any,plan:any,frozenTemplate?:MainCarTemplateReference,frozenBundle?:R4Bundle){
 ensure(mainCarApplication(application)&&plan.contractMode==='ELECTRONIC',409,'MAINCAR_CONTRACT_MODE','主驾须通过专用三方电子合同办理');
 const s=assertMainCarSnapshot(application.mainCarSnapshot);
 assertMainCarRequestedMonths(application,plan.months);
 assertMainCarPrice(s,plan);assertMainCarProduct(s,plan.productSnapshot);
 const vehicle=await tx.vehicle.findUnique({where:{id:application.vehicleId},include:{conditionAssessment:true,modelDefinition:true}});
 assertMainCarVehicle(s,vehicle,s.stockMode!=='MODEL');
 const lessor=plan.lessorSnapshot,template=await tx.legalDocument.findUnique({where:{id:lessor.templateId}});
 mainCarBody(template,frozenTemplate);
 ensure(template.type===mainCarTemplateFor(s),409,'MAINCAR_TEMPLATE_CHANGED','本单须使用匹配的主驾规则版本正文');
 ensure(lessor.templateHash===hash(template.content)&&lessor.templateVersion===template.version&&lessor.vehicleId===vehicle.id,409,'MAINCAR_TEMPLATE_CHANGED','逐单正文或车辆与出租方来源不符');
 const quarter=await readMainCarRule(tx,s.mileagePolicy.document,mainCarMileageDocumentType(s),!!frozenTemplate),scene=await readMainCarRule(tx,s.scenePolicy.document,mainCarSceneDocumentType(s),!!frozenTemplate);
 ensure(plan.usagePolicy?.policyVersion===s.mileagePolicy.policyVersion&&plan.usagePolicy.templateHash===hash(quarter.content),409,'MAINCAR_RULE_CHANGED','逐单季度附件来源不符');
 const documents=hasMainCarBundle(s.documentRelease)?await readMainCarBundle(tx,s.documentRelease,frozenBundle):undefined;
 if(documents)ensure((!frozenTemplate||frozenBundle)&&documents.M01.id===template.id&&documents.M03.id===quarter.id&&documents.M04.id===scene.id,
  409,'MAINCAR_R4_CHANGED','逐单文书与签署版本不一致');
 const facts={...(s.billingPolicy?{billingPolicy:s.billingPolicy,monthlyTermsText:s.monthlyTermsText,firstMonthRentFen:s.firstMonthRentFen}:{}),...(documents?{documents}:{}),family:mainCarTemplateFor(s),applicationId:application.id,customerId:application.customerId,offerSnapshotHash:s.snapshotHash,productHash:s.productHash,vehicle:{id:vehicle.id,vin:vehicle.vin,plateNumber:vehicle.plateNumber,modelDefinitionId:vehicle.modelDefinitionId,modelYear:vehicle.modelDefinition.modelYear},ownerId:lessor.ownerId,agreementVersionId:lessor.agreementVersionId,agreementHash:lessor.agreementHash,template:{id:template.id,version:template.version,hash:hash(template.content)},...(isSegmentedMainCar(s)?{requestedMonths:plan.months,monthly:s.mileagePolicy.document}:{quarter:s.mileagePolicy.document}),scene:s.scenePolicy.document,sceneContent:scene.content};
 return {...facts,sourceHash:canonicalHash(facts)};
}
export type MainCarContractSource=Awaited<ReturnType<typeof buildMainCarContractSource>>;
