import {sceneTemplateType,segmentedSceneTemplateType,currentSegmentedSceneTemplateType,dailyRentSceneTemplateType,validateSceneTemplateContent} from '../luxury-scenarios/scene-template';
import {canonicalHash} from '../customers/types';
import {monthlyBillingPolicy} from '../luxury-maincar/monthly-version';
import {mainCarTemplateType, mainCarBody, assertMainCarPrice, assertMainCarProduct} from '../luxury-maincar/contracts';
import {segmentedMainCarSchema,segmentedMainCarTemplateType,luxuryCommercialRevision,currentSegmentedMainCarTemplateType,dailyRentMainCarTemplateType} from '../luxury-maincar/segmented-policy';
import {z} from 'zod';
import {ensure} from '../common/errors';
import {hash} from '../common/data';
import {currentDocuments} from '../auth/consents';
import {agreedPeriod,dateSpan,periodFacts} from '../partners/luxury-authority';
import type {TermRange} from '../partners/luxury-terms';
import {readLuxuryAgreementSnapshot,readSimpleAgreementSnapshot,type LuxuryAgreementSnapshot} from '../partners/simple-agreements';
import {NINDA_PLATFORM_LEGAL_ENTITY} from '../common/platform-legal-entity';
import {requireCurrentVirtualScope} from '../virtual-acceptance/scope';
import {r4OrderTerms} from '../luxury-maincar/r4-terms';
export const electronicCommercialTermsInput=z.object({mainCarR4:r4OrderTerms.optional(),vehicleIdentification:z.string().trim().min(1).max(1000),customerAddress:z.string().trim().min(1).max(1000),handoverArrangement:z.string().trim().min(1).max(1500)}).strict();
export const agreedFeeComponentsInput=z.object({baseFeeAmount:z.number().int().nonnegative().max(2147483647),mileageMonthlyFeeAmount:z.number().int().nonnegative().max(2147483647)}).strict();
export function assertAgreedFeeComponents(product:any,input:any,applicationSnapshot?:any){
 if(product?.businessKind==='LUXURY_MAINCAR'){
  ensure(input.agreedFeeComponents==null,409,'MAINCAR_PRICE_CHANGED','主驾产品不拆分基础费和里程费');
  // The listing keeps its three-month reference price. Only a frozen application can select another tier.
  if(product.termMonthlyFees!=null||applicationSnapshot?.billingPolicy){
   ensure(applicationSnapshot?.billingPolicy===monthlyBillingPolicy,409,'MAINCAR_PRICE_CHANGED','请核对申请选定的订阅周期及签约月费');
   assertMainCarProduct(applicationSnapshot,product);
   assertMainCarPrice(applicationSnapshot,input);
   ensure(product.termMonthlyFees?.[input.months]===input.monthlyFeeAmount,409,'MAINCAR_PRICE_CHANGED','报价与该周期发布的月费不符');
  }else ensure(input.monthlyFeeAmount===product.monthlyFeeAmount,409,'MAINCAR_PRICE_CHANGED','主驾产品使用逐车型核准月费');
  return undefined;
 }
 const components=input.agreedFeeComponents??(input.monthlyFeeAmount===product.monthlyFeeAmount?{baseFeeAmount:product.baseFeeAmount,mileageMonthlyFeeAmount:product.mileageMonthlyFeeAmount}:null);
 ensure(agreedFeeComponentsInput.safeParse(components).success&&components.baseFeeAmount+components.mileageMonthlyFeeAmount===input.monthlyFeeAmount,409,'V31_PRICE_COMPONENTS_REQUIRED','须填写与确认月费一致的真实基础费和里程费');
 ensure(input.monthlyFeeAmount===product.monthlyFeeAmount||input.priceAdjustmentReason?.trim(),409,'PRODUCT_PRICE_ADJUSTMENT_REQUIRED','月费调整须填写原因');return components;
}
export async function electronicPlatformParty(tx:any){
 const account=process.env.FADADA_PLATFORM_CUSTOMER_ID?await tx.ownerESignAccount.findUnique({where:{providerCustomerId:process.env.FADADA_PLATFORM_CUSTOMER_ID},include:{owner:true}}):null;
 ensure(account?.owner?.name===NINDA_PLATFORM_LEGAL_ENTITY&&account.owner.subjectType==='ENTERPRISE',409,'ELECTRONIC_PLATFORM_MISMATCH','须配置宁达实际企业账号');
 return{role:'PLATFORM',partyId:account.owner.id,name:account.owner.name,subjectType:'ENTERPRISE'};
}
const sceneTemplates={
 LUXURY_SCENE:sceneTemplateType,
 LUXURY_SEGMENTED_SCENE:segmentedSceneTemplateType,
 LUXURY_SEGMENTED_SCENE_V2:currentSegmentedSceneTemplateType,
 LUXURY_SEGMENTED_SCENE_V3:dailyRentSceneTemplateType,
};
const mainCarTemplates={
 [segmentedMainCarSchema]:segmentedMainCarTemplateType,
 [luxuryCommercialRevision]:currentSegmentedMainCarTemplateType,
 [dailyRentMainCarTemplateType]:dailyRentMainCarTemplateType,
};
type MainCarSigningKind=boolean|keyof typeof mainCarTemplates;
type SigningKind=MainCarSigningKind|keyof typeof sceneTemplates;
/** Admission compares the complete rendered sharing notice and its template with the reviewed quote. */
export async function requireCurrentElectronicLessor(tx:any,vehicleId:string,snapshot:any,mainCar:MainCarSigningKind){
 ensure(snapshot?.leaseRange,409,'OWNER_LESSOR_CHANGED','实际出租方或告知已变化');
 const current=await buildElectronicLessorSnapshot(tx,vehicleId,snapshot.leaseRange,mainCar,mainCar&&snapshot.authorityPeriod?agreedPeriod(snapshot):undefined);
 const {mainCarContractSource,...base}=snapshot;
 ensure(canonicalHash(current)===canonicalHash(base),409,'OWNER_LESSOR_CHANGED','实际出租方或告知已变化');
}
export async function buildElectronicLessorSnapshot(tx:any,vehicleId:string,range:{startDate:string;endDate:string},mainCar:SigningKind=false,perVehicleRange?:TermRange){
 const virtual=await requireCurrentVirtualScope(tx,{vehicleId,action:'LESSOR'});
 // The existing cooperation may be paper or electronic; this new customer contract remains ELECTRONIC.
 const source:LuxuryAgreementSnapshot|null=mainCar?await readLuxuryAgreementSnapshot(tx,vehicleId,range,perVehicleRange):await readSimpleAgreementSnapshot(tx,vehicleId,range);ensure(source,409,'ELECTRONIC_COOPERATION_REQUIRED','须有覆盖本车完整租期的有效合作协议');
 const owner=await tx.vehicleOwner.findUniqueOrThrow({where:{id:source.ownerId}}),binding=await tx.partnerAgreementVehicle.findUniqueOrThrow({where:{vehicleId}});
 const sceneType=typeof mainCar==='string'?sceneTemplates[mainCar as keyof typeof sceneTemplates]:undefined;
 const templateType=typeof mainCar==='string'?sceneType??mainCarTemplates[mainCar as keyof typeof mainCarTemplates]:mainCar?mainCarTemplateType:'ELECTRONIC_V31_SUBSCRIPTION';
 const [currentTemplate,notice]=await currentDocuments(tx,[templateType,'owner-data-sharing']),template=virtual?await tx.legalDocument.findUnique({where:{id:virtual.subscriptionTemplateId}}):currentTemplate;ensure(template?.confirmedBy&&notice.confirmedBy,409,'LEGAL_NOT_APPROVED','正文及资料告知须已批准');
 if(mainCar){ensure(!virtual,409,'MAINCAR_VEHICLE_MISMATCH','主驾与场景须绑定真实车辆');if(sceneType)validateSceneTemplateContent(template.content,sceneType);else mainCarBody(template);}
 if(virtual)ensure(source.agreementVersionId===virtual.cooperationVersionId&&source.ownerId===virtual.ownerId&&hash(template.content)===virtual.subscriptionTemplateHash,409,'VIRTUAL_COOPERATION_CHANGED','须使用指定测试范围中已签归档合作及精确正文');
 const content=notice.content.replace(/\{\{(\w+)\}\}/g,(m:string,k:string)=>({lessorName:owner.name,lessorCreditCode:owner.creditCode,lessorAddress:owner.address,lessorPhone:owner.contactPhone} as any)[k]||m);ensure(!content.includes('{{'),409,'OWNER_NOTICE_INCOMPLETE','资料告知缺少真实出租方资料');
 const precise=source.luxuryTerm&&perVehicleRange&&'startsAt' in perVehicleRange?perVehicleRange:undefined;
 const leaseRange=precise?dateSpan(precise):source.luxuryTerm&&perVehicleRange&&'startDate' in perVehicleRange?perVehicleRange:range;
 return{version:4,mode:'SIMPLE_AGREEMENT',executionMode:'ELECTRONIC',platformLegalEntityName:NINDA_PLATFORM_LEGAL_ENTITY,subjectType:owner.subjectType,ownerId:owner.id,name:owner.name,creditCode:owner.creditCode,address:owner.address,phone:owner.contactPhone,profileRevision:owner.revision,vehicleId,bindingRevision:binding.revision,agreementId:source.agreementId,agreementVersionId:source.agreementVersionId,agreementHash:source.contentHash,partnerRateBps:source.partnerRateBps,...(source.luxuryTerm?{luxuryTerm:source.luxuryTerm}:{}),...(precise?{authorityPeriod:periodFacts(precise)}:{}),leaseRange,templateId:template.id,templateVersion:template.version,templateHash:hash(template.content),sharingNotice:{id:notice.id,version:notice.version,title:notice.title,content,contentHash:hash(content),templateHash:hash(notice.content)}};
}
