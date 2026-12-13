import assert from 'node:assert/strict';
import {randomUUID,randomInt} from 'node:crypto';
import {hash} from '../src/common/data';
import {canonicalHash} from '../src/customers/types';
import {versionSnapshot} from '../src/products/snapshot';
import {productVersionInclude} from '../src/products/types';
import {buildMainCarSnapshot} from '../src/luxury-maincar/policy';
import {buildElectronicLessorSnapshot,requireCurrentElectronicLessor} from '../src/electronic-documents/initial-terms';
import {snapshotLuxuryRevenueRule} from '../src/partners/luxury-authority';
import {verifyScenarioVehicleAuthority} from '../src/luxury-scenarios/contracts';
import {buildMainCarContractSource} from '../src/luxury-maincar/contracts';
import {currentMainCarSource} from '../src/luxury-maincar/electronic-source';
import {luxuryCommercialRevision,currentMonthlyMainCarDocumentType,currentSceneDocumentType,currentSegmentedMainCarTemplateType} from '../src/luxury-maincar/segmented-policy';
import {snapshotUsagePolicy} from '../src/usage/policy';
import {readContractWorkspace} from '../src/electronic-documents/workspace';
import {prepareElectronicDocument} from '../src/electronic-documents/prepare';
import {signingParties} from './electronic-fixtures';

/** Persisted current V0.4 sources; signing identity is synthetic and no provider is contacted. */
export async function verifySimpleCooperationMainCar(db:any,f:any,subscription:any,platform:any,writer:any,perCar=false){
 const model=await db.modelDefinition.create({data:{brand:'Synthetic',name:'Sample',modelYear:2026,powertrainType:'FUEL'}});
 await db.vehicle.update({where:{id:f.vehicle.id},data:{modelDefinitionId:model.id,powertrainType:'PURE_ELECTRIC'}});
 const definition=await db.product.create({data:{name:'合成V04主驾',createdBy:f.actor.id}}),product=await db.productVersion.create({data:{productId:definition.id,version:1,status:'PUBLISHED',name:'合成V04主驾',businessKind:'LUXURY_MAINCAR',configurationVersion:3,months:3,minimumTermMonths:3,monthlyFeeAmount:900000,mileagePerMonthKm:2200,excessMileagePriceAmount:1000,energyDescription:'能源费用自付',conditions:'合成条件',vehicleIds:[f.vehicle.id],modelDefinitionIds:[model.id],createdBy:f.actor.id,items:{create:{kind:'BASE_SUBSCRIPTION',position:0}}},include:productVersionInclude}),p=versionSnapshot(product);
 const doc=async(type:string,content:string)=>db.legalDocument.create({data:{type,content,title:'合成V04正文',version:perCar?1+((await db.legalDocument.findFirst({where:{type},orderBy:{version:'desc'}}))?.version??0):randomInt(10000,2000000000),status:'PUBLISHED',confirmedBy:f.actor.id,confirmedAt:new Date(),publishedAt:new Date()}});
 const monthly=await doc(currentMonthlyMainCarDocumentType,JSON.stringify({schema:'LUXURY_MAINCAR_MONTHLY_V1',earlyReturnAllowance:'ACTUAL_DAYS_CEIL_KM',body:'每月{{baseAllowanceKm}}公里，超额每公里{{excessPriceYuan}}元。'})),scene=await doc(currentSceneDocumentType,'合成V04本单场景约定'),template=await doc(currentSegmentedMainCarTemplateType,JSON.stringify({schema:currentSegmentedMainCarTemplateType,body:'仅供本地合成核验的V04主驾三方正文。',requiredSigners:['CUSTOMER','OWNER','PLATFORM']}));
 const main=buildMainCarSnapshot({id:randomUUID(),offerId:randomUUID(),version:1,title:'合成V04主驾',description:'合成',category:'PERFORMANCE',modelDefinitionIds:[model.id],yearMin:2025,yearMax:2027,conditionStandard:'无重大损伤',vehicleIds:[f.vehicle.id],productVersionId:p.productVersionId,policyDraft:{commercialRevision:luxuryCommercialRevision,monthlyPolicyDocumentId:monthly.id,scenePolicyDocumentId:scene.id,specialRestrictions:'合成约定',conditionLimits:{allowFireDamage:false,allowFloodDamage:false,allowStructuralDamage:false}}},p,[monthly,scene],[model]);
 const plan=await db.subscriptionPlan.create({data:{vehicleId:f.vehicle.id,productVersionId:p.productVersionId,name:p.name,months:3,monthlyFeeAmount:p.monthlyFeeAmount,mileagePerMonthKm:p.mileagePerMonthKm,excessMileagePriceAmount:p.excessMileagePriceAmount,energyDescription:p.energyDescription,conditions:p.conditions,benefits:[]}});
 const app=await db.application.create({data:{customerId:subscription.customer.id,vehicleId:f.vehicle.id,subscriptionPlanId:plan.id,businessKind:'LUXURY_MAINCAR',mainCarSnapshot:main,mainCarRequestedMonths:1,profile:{},consents:{},idempotencyKey:randomUUID(),requestHash:'a'.repeat(64)}});
 const b:any={...(subscription.order.finalPlanSnapshot as any),contractMode:'ELECTRONIC',months:1,monthlyFeeAmount:p.monthlyFeeAmount,depositAmount:main.depositAmount,mileagePerMonthKm:p.mileagePerMonthKm,excessMileagePriceAmount:p.excessMileagePriceAmount,productSnapshot:p,mainCarSnapshot:main,usagePolicy:await snapshotUsagePolicy(db,p,undefined,main)};
 b.lessorSnapshot={...b.lessorSnapshot,templateId:template.id,templateVersion:template.version,templateHash:hash(template.content)};
 if(perCar){
  await doc('owner-data-sharing','本次资料仅供合成测试出租方 {{lessorName}} 核验。');
  const vehicleId=f.vehicle.id,dates={startDate:'2030-04-01',endDate:'2030-04-30'};
  await assert.rejects(buildElectronicLessorSnapshot(db,vehicleId,dates,false),
   (e:any)=>e?.getResponse?.().error?.code==='ELECTRONIC_COOPERATION_REQUIRED');
  const lessor=await buildElectronicLessorSnapshot(db,vehicleId,dates,luxuryCommercialRevision);
  assert.equal(lessor.luxuryTerm?.mode,'FIXED_RENT');
  assert.equal(lessor.partnerRateBps,null);
  assert.equal(lessor.templateId,template.id);
  await requireCurrentElectronicLessor(db,vehicleId,lessor,luxuryCommercialRevision);
  const period={startsAt:new Date('2030-04-01T07:00:00+08:00'),endsAt:new Date('2030-04-04T07:00:00+08:00')};
  const scoped=await buildElectronicLessorSnapshot(db,vehicleId,dates,luxuryCommercialRevision,period);
  assert.equal(scoped.leaseRange.endDate,'2030-04-04');
  await requireCurrentElectronicLessor(db,vehicleId,scoped,luxuryCommercialRevision);
  const candidate={vehicleId,vin:f.vehicle.vin,modelDefinitionId:model.id,modelYear:2026,lessorSnapshot:scoped};
  await verifyScenarioVehicleAuthority(db,candidate,dates.startDate,period);
  await assert.rejects(verifyScenarioVehicleAuthority(db,candidate,dates.startDate,{...period,endsAt:new Date('2032-01-01T00:00:00.001+08:00')}),
   (e:any)=>e?.getResponse?.().error?.code==='SCENE_AUTHORIZATION_CHANGED');
  b.lessorSnapshot=lessor;
  b.revenueRuleSnapshot=await db.serial((tx:any)=>snapshotLuxuryRevenueRule(tx,lessor.ownerId,vehicleId,dates,lessor));
  b.startDate=dates.startDate;b.firstDueDate=dates.startDate;
  b.commercialTerms.handoverArrangement='计划2030-04-01于合成测试交付中心交付';
 }
 b.mainCarContractSource=await buildMainCarContractSource(db,app,b);b.lessorSnapshot.mainCarContractSource=b.mainCarContractSource;delete b.commercialHash;b.commercialHash=canonicalHash(b);
 const order=await db.order.create({data:{applicationId:app.id,customerId:app.customerId,vehicleId:f.vehicle.id,businessKind:'LUXURY_MAINCAR',contractMode:'ELECTRONIC',status:'AWAITING_SIGNATURE',confirmedMileageKm:0,finalPlanSnapshot:b}});
 await db.contract.create({data:{orderId:order.id,customerId:order.customerId,kind:'SUBSCRIPTION',executionMode:'ELECTRONIC',documentHash:b.commercialHash,documentId:template.id,templateVersion:template.version}});
 assert.equal((await currentMainCarSource(db,order)).family,currentSegmentedMainCarTemplateType);
 const workspace=await readContractWorkspace(db,{kind:'ADMIN',id:f.actor.id,role:f.actor.role,authVersion:f.actor.authVersion},order.id,{configured:true,signingEnabled:true});
 assert.ok(workspace.readiness[0].missing.every((m:any)=>!m.field.startsWith('V31_')&&!m.field.startsWith('product.')&&!m.field.startsWith('cooperation.')),JSON.stringify(workspace.readiness[0].missing));
 const resolveParties=async()=>signingParties().map(p=>({...p,subjectId:p.role==='CUSTOMER'?order.customerId:p.role==='OWNER'?f.owner.id:platform.id,autoAuthority:null,certificate:{...p.certificate,checkedAt:new Date().toISOString()}}));
 const prepared=await db.serial((tx:any)=>prepareElectronicDocument(tx,{kind:'SUBSCRIPTION',resourceId:order.id,revision:order.revision,idempotencyKey:randomUUID()},f.actor.id,writer,{resolveParties,printParties:async(_tx:any,parties:any)=>parties.map((p:any)=>p.role==='CUSTOMER'?{...p,identityNumber:'000000000000000000',phone:'13800000000'}:p),fontPath:'C:/Windows/Fonts/msyh.ttc'}));
 const archive=await db.archiveVersion.findUniqueOrThrow({where:{id:prepared.archiveVersionId}});assert.equal(archive.templateId,template.id);assert.equal(archive.scopeSnapshot.mainCarSource.family,currentSegmentedMainCarTemplateType);assert.equal(archive.scopeSnapshot.v31Sources,undefined);
 if(perCar)assert.doesNotMatch(JSON.stringify(archive.scopeSnapshot.mainCarSource),/luxuryTerm|partnerRateBps|monthlyAmountFen|C02-A/);
 await db.vehicle.update({where:{id:f.vehicle.id},data:{vin:'SYN00000000000009'}});
 const stale=await readContractWorkspace(db,{kind:'ADMIN',id:f.actor.id,role:f.actor.role,authVersion:f.actor.authVersion},order.id,{configured:true,signingEnabled:true});assert.ok(stale.readiness[0].missing.some((m:any)=>m.field==='MAINCAR_SOURCE_CHANGED'));
 await db.vehicle.update({where:{id:f.vehicle.id},data:{vin:f.vehicle.vin}});
}
