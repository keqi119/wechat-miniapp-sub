import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {canonicalHash} from '../src/customers/types';
import {shanghaiDay} from '../src/usage/rules';
import {sceneSources} from './luxury-scenario-fixture';
import {command,JourneyHarness} from './seven-module-journey-fixtures';

test('scene catalog includes eligible model stock and recalculates its daily counts from manual work schedules', {skip:process.env.NODE_ENV!=='test'},async()=>{
 const h=new JourneyHarness(),prev=process.env.LUXURY_SCENE_TRANSACTIONS_ENABLED;
 try{
  process.env.LUXURY_SCENE_TRANSACTIONS_ENABLED='true';
  await h.start();
  const {draft,vehicle,plan}=await sceneSources(h);
  const binding=await h.db.partnerAgreementVehicle.findUniqueOrThrow({where:{vehicleId:vehicle.id}});
  const listing=await h.db.vehicleListing.findUniqueOrThrow({where:{subscriptionPlanId:plan.id}});
  const prefix=randomUUID().replaceAll('-','').slice(0,13).toUpperCase();
  const alt=await h.db.vehicle.create({data:{brand:vehicle.brand,model:vehicle.model,title:'同车型第二辆合格车辆',year:vehicle.year,city:vehicle.city,modelDefinitionId:vehicle.modelDefinitionId,mileageKm:501,status:'PUBLISHED',catalogPublished:true,vin:'TEST'+prefix}});
  const staff=h.maker.id;
  await h.db.vehicleConditionAssessment.create({data:{vehicleId:alt.id,createdBy:staff,assessedBy:staff,fireDamage:false,floodDamage:false,structuralDamage:false}});
  const agreement=await h.db.partnerAgreement.create({data:{ownerId:binding.ownerId,status:'ACTIVE',createdBy:staff}});
  const proof=await h.proof(h.maker);
  const agreementVersion=await h.db.partnerAgreementVersion.create({data:{agreementId:agreement.id,ownerId:binding.ownerId,version:1,status:'ACTIVE',title:'第二辆车的有效协议',fileIds:[proof.id],vehicleIds:[alt.id],partnerRateBps:8000,contentHash:canonicalHash({vehicleId:alt.id}),createdBy:staff}});
  await h.db.partnerAgreement.update({where:{id:agreement.id},data:{currentVersionId:agreementVersion.id}});
  await h.db.partnerAgreementVehicle.create({data:{vehicleId:alt.id,ownerId:binding.ownerId,agreementId:agreement.id,agreementVersionId:agreementVersion.id,assignedBy:staff}});
  const {id:_,vehicleId:_old,createdAt:_a,...rules}=plan;
  const altPlan=await h.db.subscriptionPlan.create({data:{...rules,vehicleId:alt.id}});
  await h.db.vehicleListing.create({data:{vehicleId:alt.id,productVersionId:plan.productVersionId!,subscriptionPlanId:altPlan.id,status:'PUBLISHED',source:'EXPLICIT',productSourceHash:listing.productSourceHash,snapshot:listing.snapshot as any,createdBy:staff}});

  const now=Date.now(),day=(offset:number)=>shanghaiDay(new Date(now+offset*86_400_000));
  const path='/admin/luxury/scene-offers?modelDefinitionId='+vehicle.modelDefinitionId+'&inventoryFromDate='+day(10)+'&inventoryThroughDate='+day(13);
  const read=async()=>(await h.get(path)).items.find((item:any)=>item.id===draft.id);
  const before=await read();
  assert.deepEqual(before.inventory.days.map((d:any)=>d.availableVehicleCount),[2,2,2,2]);
  assert.equal(before.inventory.earliestBookableDate,day(10));
  assert.equal(JSON.stringify(before).includes(alt.vin!),false);
  assert.equal(before.availableActions.includes('REQUEST_SCENE'),true);
  const manuallyScheduled=await h.db.assetWorkOrder.create({data:{vehicleId:alt.id,workOrderNo:'SYN-'+randomUUID(),kind:'MAINTENANCE',scheduledAt:new Date(day(11)+'T13:00:00+08:00'),occurredAt:new Date(now),title:'人工定时保养',description:'本地测试',costConfirmationRequired:false,noCostReason:'测试',createdBy:staff,updatedBy:staff}});
  const changed=await read();
  assert.deepEqual(changed.inventory.days.map((d:any)=>d.availableVehicleCount),[2,1,2,2]);
  await h.post('/admin/asset-work-orders/'+manuallyScheduled.id+'/cancel',{...command(manuallyScheduled.revision),reason:'运营取消测试排班'});
  assert.deepEqual((await read()).inventory.days.map((d:any)=>d.availableVehicleCount),[2,2,2,2]);
  assert.equal(h.externalCalls+h.payment.providerCalls+h.esignCalls,0);
 }finally{
  if(prev===undefined)delete process.env.LUXURY_SCENE_TRANSACTIONS_ENABLED;else process.env.LUXURY_SCENE_TRANSACTIONS_ENABLED=prev;
  await h.close();
 }
});
