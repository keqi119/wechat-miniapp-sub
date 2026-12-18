import {JourneyHarness} from './seven-module-journey-fixtures';
import {seedTrustedCustomerProfile} from './customer-profile-fixture';
import {canonicalHash} from '../src/customers/types';
import {versionSnapshot} from '../src/products/snapshot';

export const appId='wxc7275031f0e23983';
export async function mainCarCustomer(h:JourneyHarness,label:string){
 const login=await h.customer(label);
 await seedTrustedCustomerProfile(h.db,login.id);
 await h.db.customerSession.updateMany({where:{customerId:login.id},data:{appId}});
 return {...login,headers:{...login.headers,'x-miniapp-appid':appId}};
}
export async function mainCarSources(h:JourneyHarness,targetModelId?:string,deferAgreement=false,pricing?:{monthlyFeeAmount:number;title:string;modelYear:number}){
 const createdBy=h.maker.id;
 const model=targetModelId?await h.db.modelDefinition.findUniqueOrThrow({where:{id:targetModelId}}):await h.db.modelDefinition.create({data:{brand:'本地测试',name:'GT',modelYear:2024,powertrainType:'FUEL'}});
 const photo=await h.proof(h.maker,'vehicle',true);
 const vehicle=await h.db.vehicle.create({data:{brand:model.brand,model:model.name,title:pricing?.title??'本地测试GT',year:pricing?.modelYear??2024,city:'上海',modelDefinitionId:model.id,mileageKm:500,status:'PUBLISHED',catalogPublished:true,coverFileId:photo.id,mediaFileIds:[photo.id],vin:'TEST'+h.prefix.replace(/-/g,'').slice(0,13).toUpperCase()}});
 await h.db.vehicleConditionAssessment.create({data:{vehicleId:vehicle.id,createdBy,assessedBy:createdBy,fireDamage:false,floodDamage:false,structuralDamage:false}});
 const creditCode='91'+h.prefix.replace(/-/g,'').slice(0,16).toUpperCase();
 const owner=await h.db.vehicleOwner.create({data:{name:'合成出租方',address:'测试',contactPhone:'13800000000',creditCode,createdBy,cooperationMode:'SIMPLE',status:'VERIFIED'}});
 if(!deferAgreement){
  const proof=await h.proof(h.maker);
  const agreement=await h.db.partnerAgreement.create({data:{ownerId:owner.id,status:'ACTIVE',createdBy}});
  const av=await h.db.partnerAgreementVersion.create({data:{agreementId:agreement.id,ownerId:owner.id,version:1,status:'ACTIVE',title:'合成授权',fileIds:[proof.id],vehicleIds:[vehicle.id],partnerRateBps:8000,contentHash:canonicalHash({vehicle:vehicle.id}),createdBy}});
  await h.db.partnerAgreement.update({where:{id:agreement.id},data:{currentVersionId:av.id}});
  await h.db.partnerAgreementVehicle.create({data:{vehicleId:vehicle.id,ownerId:owner.id,agreementId:agreement.id,agreementVersionId:av.id,assignedBy:createdBy}});
 }
 const product=await h.db.product.create({data:{name:pricing?.title??'GT',createdBy,luxuryPricingModelId:model.id}});
 const details={name:pricing?.title??'GT',months:3,monthlyFeeAmount:pricing?.monthlyFeeAmount??4499900,mileagePerMonthKm:1500,excessMileagePriceAmount:250,energyDescription:'充换电费用由客户自付',conditions:'测试'};
 const version=await h.db.productVersion.create({data:{...details,productId:product.id,version:1,configurationVersion:1,status:'PUBLISHED',businessKind:'LUXURY_MAINCAR',minimumTermMonths:3,scarceVehicle:false,vehicleIds:[vehicle.id],modelDefinitionIds:[model.id],createdBy,publishedBy:h.reviewer.id,publishedAt:new Date(),items:{create:{position:0,kind:'BASE_SUBSCRIPTION'}}},include:{items:{include:{benefitVersion:true}}}});
 const plan=await h.db.subscriptionPlan.create({data:{...details,vehicleId:vehicle.id,productVersionId:version.id,active:true,benefits:[]}});
 const snapshot=versionSnapshot(version);
 await h.db.vehicleListing.create({data:{vehicleId:vehicle.id,subscriptionPlanId:plan.id,productVersionId:version.id,status:'PUBLISHED',source:'EXPLICIT',productSourceHash:canonicalHash(snapshot),snapshot,createdBy}});
 const docIds:string[]=[];
 for(const type of ['usage-policy-luxury-maincar-quarter-v1','luxury-scene-policy-v1']){
  const prior=await h.db.legalDocument.aggregate({where:{type},_max:{version:true}});
  const doc=await h.db.legalDocument.create({data:{type,title:'合成规则',content:'本地核验材料',version:(prior._max.version||0)+1,status:'PUBLISHED',confirmedBy:h.reviewer.id,confirmedAt:new Date()}});
  docIds.push(doc.id);
 }
 return {vehicle,ownerId:owner.id,plan,offer:{category:'PERFORMANCE',title:pricing?.title??'GT',description:'性能主驾',yearMin:pricing?.modelYear??2024,yearMax:pricing?.modelYear??2024,conditionStandard:'无水泡火烧及结构损伤',modelDefinitionIds:[model.id],vehicleIds:[vehicle.id],productVersionId:version.id,policyDraft:{specialRestrictions:'无额外限制',conditionLimits:{allowFireDamage:false,allowFloodDamage:false,allowStructuralDamage:false},quarterPolicyDocumentId:docIds[0],scenePolicyDocumentId:docIds[1]}}};
}
