import {randomUUID} from 'node:crypto';
import {canonicalHash} from '../src/customers/types';
import {ContractPdfArtifactWriterService} from '../src/contract/contract-pdf-artifact-writer.service';
import {mainCarSources} from './maincar-request-fixture';
import {command,type JourneyHarness,type Login} from './seven-module-journey-fixtures';
import {isCurrentLuxuryCommercialPolicy} from '../src/luxury-maincar/segmented-policy';

const DAY=86400000;
export async function sceneSources(h:JourneyHarness,mainOwnerId?:string,segmented=false,commercialV2=false,targetModelId?:string,signedOrderId?:string,sceneMonthlyFeeAmount?:number){
 const extra=Object.create(h);Object.defineProperty(extra,'prefix',{value:randomUUID()});
 const target=targetModelId?await h.db.modelDefinition.findUniqueOrThrow({where:{id:targetModelId}}):null;
 if(target&&sceneMonthlyFeeAmount&&target.modelYear===null)throw new Error('合成场景定价须绑定已确认的车型年款');
 const pricing=target&&target.modelYear!==null&&sceneMonthlyFeeAmount?{title:target.brand+' '+target.name,modelYear:target.modelYear,monthlyFeeAmount:sceneMonthlyFeeAmount}:undefined;
 const {offer,vehicle,plan}=await mainCarSources(extra,targetModelId,!!signedOrderId,pricing);
 if(!target){
  await h.db.modelDefinition.update({where:{id:vehicle.modelDefinitionId!},data:{name:'GT Touring'}});
  await h.db.vehicle.update({where:{id:vehicle.id},data:{model:'GT Touring',title:'本地测试 GT Touring'}});
 }
 if(mainOwnerId&&signedOrderId){
  const task=await h.db.electronicSigningTask.findFirstOrThrow({where:{orderId:signedOrderId,kind:'SUBSCRIPTION'}});
  const owner=await h.db.ownerESignAccount.findUniqueOrThrow({where:{ownerId:mainOwnerId}});
  const platform=await h.db.ownerESignAccount.findUniqueOrThrow({where:{ownerId:task.platformSubjectId!}});
  await h.db.ownerSeal.updateMany({where:{ownerId:{in:[mainOwnerId,platform.ownerId]}},data:{checkedAt:new Date()}});
  const {signJourneyRevenue}=await import('./partner-rent-journey-fixture');
  await signJourneyRevenue(h,vehicle.id,mainOwnerId,owner.managerCustomerId!,platform.ownerId,platform.managerCustomerId!,
   '沪·场景测试','ACTUAL_VIN');
 }else if(mainOwnerId){
  const createdBy=h.maker.id,proof=await h.proof(h.maker),ownerId=mainOwnerId;
  const agreement=await h.db.partnerAgreement.create({data:{ownerId,status:'ACTIVE',createdBy}});
  const av=await h.db.partnerAgreementVersion.create({data:{agreementId:agreement.id,ownerId,version:1,status:'ACTIVE',title:'合成场景实车授权',fileIds:[proof.id],vehicleIds:[vehicle.id],partnerRateBps:8000,contentHash:canonicalHash({vehicleId:vehicle.id,ownerId,proof:proof.id}),createdBy}});
  await h.db.partnerAgreement.update({where:{id:agreement.id},data:{currentVersionId:av.id}});
  await h.db.partnerAgreementVehicle.update({where:{vehicleId:vehicle.id},data:{ownerId,agreementId:agreement.id,agreementVersionId:av.id,assignedBy:createdBy,revision:{increment:1}}});
 }
 const draft=await h.post('/admin/luxury/maincar-offers',{...command(),...offer});
 await h.post('/admin/luxury/maincar-offers/'+draft.id+'/publish',command(draft.revision),h.reviewer);
 async function document(type:string,content:object){
  const version=1+((await h.db.legalDocument.aggregate({where:{type},_max:{version:true}}))._max.version||0);
  await h.db.legalDocument.updateMany({where:{type,status:'PUBLISHED'},data:{status:'RETIRED'}});
  return h.db.legalDocument.create({data:{type,version,title:'本地合成材料',content:JSON.stringify(content),status:'PUBLISHED',confirmedBy:h.reviewer.id,confirmedAt:new Date(),publishedAt:new Date()}});
 }
 const year=new Date().getUTCFullYear();
 await document('luxury-scene-scheduling-v1',{schema:commercialV2?'LUXURY_SCENE_SCHEDULING_V2':'LUXURY_SCENE_SCHEDULING_V1',scarcityByOfferVersion:{[draft.id]:false},calendar:{fromDate:year+'-01-01',throughDate:(year+1)+'-12-31',workingDates:[],closedDates:[],...(commercialV2?{holidayDates:[],holidaySource:{title:'本地合成日历，不用于真实履约',url:'https://fixture.gov.cn/synthetic-calendar'}}:{})}});
 const sceneType=commercialV2?'ELECTRONIC_LUXURY_SEGMENTED_SCENE_V2':segmented?'ELECTRONIC_LUXURY_SEGMENTED_SCENE_V1':'ELECTRONIC_LUXURY_SCENE_V1';
 await document(sceneType,{schema:sceneType,body:'本地合成往返约定',requiredSigners:['CUSTOMER','MAIN_OWNER','SCENE_OWNER','PLATFORM']});
 return {draft,vehicle,plan};
}
export async function sceneInsurance(h:JourneyHarness,vehicleId:string){
 const writer=new ContractPdfArtifactWriterService(h.db);
 const file=await writer.persistPdf(Buffer.from('%PDF-1.7\nSynthetic scene coverage '+randomUUID()+'\n%%EOF'),{customerId:null,name:'合成场景保单.pdf',purpose:'insurance'});
 await h.db.storedFile.update({where:{id:file.id},data:{adminId:h.maker.id}});
 const policy=await h.db.insurancePolicy.create({data:{insurer:'合成保险',policyNumber:randomUUID(),createdBy:h.maker.id}});
 await h.db.insurancePolicyFile.create({data:{policyId:policy.id,fileId:file.id,uploadedBy:h.maker.id,vehicleIds:[vehicleId]}});
 await h.db.insurancePolicyVersion.create({data:{policyId:policy.id,version:1,status:'APPROVED',effectiveAt:new Date(Date.now()-DAY),startAt:new Date(Date.now()-DAY),endAt:new Date(Date.now()+366*DAY),policyholder:'合成',insuredParty:'合成',vehicleIds:[vehicleId],coverageItems:['COMPULSORY_TRAFFIC','COMMERCIAL'].map(code=>({code,label:code,amount:100000000,deductible:'无',terms:'合成保险'})),terms:'仅本地',fileIds:[file.id],requirementVersionIds:[],reviewChecks:[{vehicleId,fileId:file.id,confirmed:true,note:'合成凭据'}],createdBy:h.maker.id,reviewedBy:h.reviewer.id,reviewedAt:new Date()}});
}
export async function alternateMainCar(h:JourneyHarness,main:any,ownerId:string,deferAgreement=false){
 const id=randomUUID(),vehicle=await h.db.vehicle.create({data:{brand:main.brand,model:main.model,title:main.title,year:main.year,city:main.city,modelDefinitionId:main.modelDefinitionId,mileageKm:505,status:'PUBLISHED',catalogPublished:true,vin:'TEST'+id.replaceAll('-','').slice(0,13).toUpperCase()}});
 const createdBy=h.maker.id,proof=await h.proof(h.maker);
 await h.db.vehicleConditionAssessment.create({data:{vehicleId:vehicle.id,createdBy,assessedBy:createdBy,fireDamage:false,floodDamage:false,structuralDamage:false}});
 if(!deferAgreement){
  const agreement=await h.db.partnerAgreement.create({data:{ownerId,status:'ACTIVE',createdBy}});
  const av=await h.db.partnerAgreementVersion.create({data:{agreementId:agreement.id,ownerId,version:1,status:'ACTIVE',title:'合成返程车授权',fileIds:[proof.id],vehicleIds:[vehicle.id],partnerRateBps:8000,contentHash:canonicalHash({vehicleId:vehicle.id,ownerId,proof:proof.id}),createdBy}});
  await h.db.partnerAgreement.update({where:{id:agreement.id},data:{currentVersionId:av.id}});
  await h.db.partnerAgreementVehicle.create({data:{vehicleId:vehicle.id,ownerId,agreementId:agreement.id,agreementVersionId:av.id,assignedBy:createdBy}});
 }
 await sceneInsurance(h,vehicle.id);
 return vehicle;
}
export async function confirmedSceneFixture(h:JourneyHarness,order:any,customer:Login,mainVehicle:any,options:{reason:'PROVIDER_REPLACEMENT'|'CUSTOMER_SCENE';disposition:'RESTORE_MAINCAR'|'END_SUBSCRIPTION'|'END_SEGMENT';alternateReturn?:boolean;nearServiceEnd?:boolean;sceneDays?:number;signedScene?:boolean;sceneMonthlyFeeAmount?:number}){
 const old=process.env.LUXURY_SCENE_TRANSACTIONS_ENABLED;
 try{
  process.env.LUXURY_SCENE_TRANSACTIONS_ENABLED='true';
  const {draft,vehicle:sceneVehicle}=await sceneSources(h,order.finalPlanSnapshot.mainCarContractSource.ownerId,order.finalPlanSnapshot.mainCarSnapshot.schema==='LUXURY_MAINCAR_SEGMENTED_V1',isCurrentLuxuryCommercialPolicy(order),order.finalPlanSnapshot.mainCarSnapshot.sceneModelDefinitionIds?.[0],options.signedScene?order.id:undefined,options.sceneMonthlyFeeAmount);
  await sceneInsurance(h,sceneVehicle.id);
  const active={where:{orderId:order.id,status:'ACTIVE' as const},select:{endDate:true}};
  const stage=order.finalPlanSnapshot.mainCarSnapshot.schema==='LUXURY_MAINCAR_SEGMENTED_V1'
   ?await h.db.luxuryServiceSegment.findFirstOrThrow(active):await h.db.orderServiceStage.findFirstOrThrow(active);
  const serviceEnd=new Date(stage.endDate.toISOString().slice(0,10)+'T00:00:00+08:00').getTime();
  const replacement=options.reason==='PROVIDER_REPLACEMENT',endSubscription=['END_SUBSCRIPTION','END_SEGMENT'].includes(options.disposition);
  const startAt=new Date(endSubscription?serviceEnd-3*DAY:options.nearServiceEnd?serviceEnd-5*DAY:Date.now()+(replacement?60000:10*DAY));
  const endAt=new Date(endSubscription?serviceEnd:+startAt+(replacement?3600000:(options.sceneDays??3)*DAY));
  const request={...command(order.revision),orderId:order.id,sceneOfferVersionId:draft.id,address:'合成上海交接地点',startAt:startAt.toISOString(),endAt:endAt.toISOString()};
  let created;
  if(replacement){
   const work=await h.db.assetWorkOrder.create({data:{vehicleId:mainVehicle.id,workOrderNo:'SYN-'+randomUUID(),kind:'REPAIR',occurredAt:new Date(),title:'合成故障',description:'现场核定',costConfirmationRequired:false,noCostReason:'本地合成',createdBy:h.maker.id,updatedBy:h.maker.id}});
   created=await h.post('/admin/luxury/scenarios/replacements',{...request,workOrderId:work.id});
  }else created=await h.post('/customer/luxury/scenarios',request,customer);
  const proof=await h.proof(h.maker);
  const returnVehicle=options.alternateReturn?await alternateMainCar(h,mainVehicle,order.finalPlanSnapshot.mainCarContractSource.ownerId):mainVehicle;
  const quoted=await h.post('/admin/luxury/scenarios/'+created.id+'/quote',{...command(created.revision),...(['R4','R7','R8'].includes(order.finalPlanSnapshot.mainCarSnapshot.documentRelease)&&!replacement?{r4Disclosure:{insuranceDetails:'合成场景保险',insuranceReference:'保险凭证-S',explanationReference:'合成说明记录-S'}}:{}),sceneVehicleId:sceneVehicle.id,...(endSubscription?{}:{returnVehicleId:returnVehicle.id}),region:'INSIDE_OUTER_RING',distanceMeters:0,distanceEvidenceId:proof.id,expiresAt:new Date(Date.now()+DAY).toISOString()});
  const booking=await h.post('/customer/luxury/scenarios/'+created.id+'/confirm',{...command(quoted.revision),quoteId:quoted.quote.id,commercialHash:quoted.quote.commercialHash},customer);
  return {booking,sceneVehicle,mainVehicle,returnVehicle,stage,startAt,endAt};
 }finally{if(old===undefined)delete process.env.LUXURY_SCENE_TRANSACTIONS_ENABLED;else process.env.LUXURY_SCENE_TRANSACTIONS_ENABLED=old;}
}
