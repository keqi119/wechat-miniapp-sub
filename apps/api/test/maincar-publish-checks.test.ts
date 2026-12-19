import test from 'node:test';
import assert from 'node:assert/strict';
import {MainCarController} from '../src/luxury-maincar/controller';
import {readMainCarPublishChecks} from '../src/luxury-maincar/publish-checks';
import {currentMonthlyMainCarDocumentType,currentSceneDocumentType,luxuryCommercialRevision} from '../src/luxury-maincar/segmented-policy';

const model={id:'model-1',brand:'合成品牌',name:'GT',modelYear:2025};
const actor={id:'reviewer-account',role:'OPERATIONS',authVersion:1};
const limits={allowFireDamage:false,allowFloodDamage:false,allowStructuralDamage:false};
const createdBy='creator-account';
const product={id:'p-1',productId:'p',version:1,status:'PUBLISHED',businessKind:'LUXURY_MAINCAR',configurationVersion:3,
 name:'合成产品',months:3,minimumTermMonths:3,monthlyFeeAmount:3000000,mileagePerMonthKm:1500,excessMileagePriceAmount:1500,
 energyDescription:'自付',conditions:'分段',vehicleIds:[],modelDefinitionIds:[model.id],items:[{kind:'BASE_SUBSCRIPTION'}],
 publishedBy:'publisher',publishedAt:new Date()};
const offer={id:'offer-1',offerId:'offer',version:1,revision:2,status:'DRAFT',createdBy,title:'合成主驾',description:'合成说明',
 category:'PERFORMANCE',yearMin:2025,yearMax:2025,conditionStandard:'已核定',productVersionId:product.id,modelDefinitionIds:[model.id],
 vehicleIds:['car-a','car-b'],policyDraft:{commercialRevision:luxuryCommercialRevision,monthlyPolicyDocumentId:'m',scenePolicyDocumentId:'s',specialRestrictions:'无额外限制',conditionLimits:limits}};
const documents=[{id:'m',type:currentMonthlyMainCarDocumentType},{id:'s',type:currentSceneDocumentType}]
 .map(row=>({...row,version:1,status:'PUBLISHED',confirmedBy:'approver',confirmedAt:new Date(),content:'已核定内容'}));
const condition={fireDamage:false,floodDamage:false,structuralDamage:false};
const cars=[{id:'car-a',vin:'SYN00000000000001',status:'DRAFT',catalogPublished:false,conditionAssessment:condition},
 {id:'car-b',vin:'SYN00000000000002',status:'PUBLISHED',catalogPublished:true,conditionAssessment:{...condition,floodDamage:true}}]
 .map(row=>({...row,modelDefinitionId:model.id,modelDefinition:model}));

function fixture({withDocuments=false,samePerson=false,newer=false}={}){
 const audit={vehicleIds:[] as string[],planVehicleIds:[] as string[],agreementVehicleIds:[] as string[]};
 const tx={
  mainCarOfferVersion:{findUnique:async()=>offer,count:async()=>newer?1:0},
  product:{findUnique:async()=>null},
  productVersion:{findUnique:async()=>product},
  legalDocument:{findMany:async(_query?:any)=>withDocuments?documents:[]},
  modelDefinition:{findMany:async()=>[model],findUnique:async()=>({powertrainType:'FUEL'})},
  adminUser:{findMany:async()=>[{id:actor.id,staffPersonId:'reviewer-person'},{id:createdBy,staffPersonId:samePerson?'reviewer-person':'creator-person'}],
   findUnique:async()=>({...actor,active:true})},
  adminSession:{findUnique:async()=>({adminId:actor.id,authVersion:1,expiresAt:new Date(Date.now()+60000)})},
  vehicle:{findUnique:async({where:{id}}:{where:{id:string}})=>{audit.vehicleIds.push(id);return cars.find(row=>row.id===id);}},
  vehicleAssetProfile:{findUnique:async()=>null},
  vehicleListing:{findMany:async()=>[]},
  vehicleConditionAssessment:{findUnique:async()=>null},
  vehicleOperationalRestriction:{count:async()=>0},
  subscriptionPlan:{findFirst:async({where}:{where:any})=>{
   assert.equal(where.productVersionId,product.id);
   assert.equal(where.active,true);assert.deepEqual(where.listing,{status:'PUBLISHED',visible:true});
   audit.planVehicleIds.push(where.vehicleId);
   return null;
  }},
  partnerAgreementVehicle:{findUnique:async({where:{vehicleId}}:{where:{vehicleId:string}})=>{audit.agreementVehicleIds.push(vehicleId);return null;}},
  partnerAgreement:{findMany:async()=>[]},
  ownerVehicle:{findUnique:async()=>null},
  partnerVehicleBindingProposal:{findMany:async()=>[]},
 };
 return {tx,audit};
}

test('发布核对逐车反馈商品方案、共享车源、车况及协议缺项，规则缺项不阻断其他检查',async()=>{
 const {tx,audit}=fixture();
 const view=await readMainCarPublishChecks(tx,actor,offer.id);
 assert.equal(view.offerVersionId,offer.id);assert.equal(view.revision,offer.revision);assert.equal(view.latest,true);
 assert.equal(view.canPublish,true);
 assert.ok(view.sourceBlockers.some(b=>b.message.includes('月度里程')));
 assert.ok(view.sourceBlockers.some(b=>b.message.includes('场景服务')));
 assert.deepEqual([...new Set(audit.vehicleIds)],offer.vehicleIds);assert.deepEqual(audit.planVehicleIds,offer.vehicleIds);
 assert.deepEqual([...new Set(audit.agreementVehicleIds)],offer.vehicleIds);
 assert.deepEqual(view.vehicles.map(row=>row.id),offer.vehicleIds);
 const first=view.vehicles[0].blockers,second=view.vehicles[1].blockers;
 assert.ok(first.some(b=>b.code==='VEHICLE_NOT_ACTIVATED'));
 assert.ok(first.some(b=>b.code==='MAINCAR_STOCK_DISABLED'));
 assert.ok(second.some(b=>b.code==='MAINCAR_VEHICLE_MISMATCH'));
 for(const list of [first,second]){
  assert.ok(list.some(b=>b.code==='PLAN_UNAVAILABLE'));
  assert.ok(list.some(b=>b.code==='MAINCAR_COOPERATION_REQUIRED'));
  assert.ok(list.some(b=>b.code==='VEHICLE_INFO'));
  assert.ok(list.some(b=>b.code==='PARTNER_INFO'));
  assert.ok(list.some(b=>b.code==='PHOTOS'));
 }
});

test('商品上架权限允许创建人操作，旧版本或无权限角色仍不可发布',async()=>{
 const {tx}=fixture({withDocuments:true,samePerson:true});
 const view=await readMainCarPublishChecks(tx,{...actor,id:createdBy},offer.id);
 assert.equal(view.canPublish,true);assert.equal(view.latest,true);
 assert.ok(!view.sourceBlockers.some(b=>b.code==='MAINCAR_SELF_REVIEW'));
 assert.equal((await readMainCarPublishChecks(tx,{...actor,role:'FINANCE'},offer.id)).canPublish,false);
 const stale=fixture({withDocuments:true,newer:true});
 assert.equal((await readMainCarPublishChecks(stale.tx,actor,offer.id)).canPublish,false);
});

test('允许换用的目标车型不能替代本商品的主驾履约车型',async()=>{
 const {tx}=fixture({withDocuments:true});
 const sceneModel={...model,id:'scene-model',name:'Spider'};
 tx.mainCarOfferVersion.findUnique=async()=>({...offer,policyDraft:{...offer.policyDraft,sceneModelDefinitionIds:[sceneModel.id]}});
 tx.modelDefinition.findMany=async()=>[model,sceneModel];
 tx.vehicle.findUnique=async({where:{id}})=>({...cars.find(car=>car.id===id)!,modelDefinitionId:sceneModel.id,modelDefinition:sceneModel});
 const checks=await readMainCarPublishChecks(tx,actor,offer.id);
 assert.ok(checks.vehicles[0].blockers.some(blocker=>blocker.code==='MAINCAR_VEHICLE_MISMATCH'));
});

test('三版场景政策发布前分别显示缺失的主驾及场景正文',async()=>{
 const {tx}=fixture({withDocuments:true});
 tx.mainCarOfferVersion.findUnique=async()=>({...offer,policyDraft:{...offer.policyDraft,sceneModelDefinitionIds:[]}});
 tx.legalDocument.findMany=async({where}:any)=>(where.id||where.OR?.some((part:any)=>part.id?.in.includes('s')))?documents.map(d=>d.id==='s'?{...d,type:'luxury-scene-policy-v3'}:d):[];
 const checks=await readMainCarPublishChecks(tx,actor,offer.id);
 assert.ok(checks.sourceBlockers.some(blocker=>blocker.code==='MAINCAR_TEMPLATE_REQUIRED'));
 assert.ok(checks.sourceBlockers.some(blocker=>blocker.code==='SCENE_TEMPLATE_REQUIRED'));
 assert.ok(!checks.sourceBlockers.some(blocker=>blocker.code==='MAINCAR_SCENE_POLICY_UNAPPROVED'));
 assert.ok(checks.sourceBlockers.some(blocker=>blocker.code==='MAINCAR_MILEAGE_POLICY_UNAPPROVED'));
});

test('只允许具备当前豪车后台会话的人员读取检查，基础设施错误不伪装为检查结果',async()=>{
 const {tx}=fixture({withDocuments:true});
 const controller=new MainCarController({serial:async(run:any)=>run(tx)} as any);
 await assert.rejects(controller.adminPublishChecks(offer.id,{admin:actor}),{status:401});
 const expired=new Date(Date.now()-1000);
 tx.adminSession.findUnique=async()=>({adminId:actor.id,authVersion:1,expiresAt:expired});
 await assert.rejects(controller.adminPublishChecks(offer.id,{admin:actor,session:{id:'s'}}),{status:401});
 const req={admin:actor,session:{id:'s'}};
 tx.adminSession.findUnique=async()=>({adminId:actor.id,authVersion:1,expiresAt:new Date(Date.now()+60000)});
 assert.equal((await controller.adminPublishChecks(offer.id,req)).offerVersionId,offer.id);
 tx.vehicle.findUnique=async()=>{throw new Error('database unavailable');};
 await assert.rejects(controller.adminPublishChecks(offer.id,req),/database unavailable/);
});
