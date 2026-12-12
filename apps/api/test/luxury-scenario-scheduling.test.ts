import test from 'node:test';
import assert from 'node:assert/strict';
import {parseSchedulingSource,checkWindow} from '../src/luxury-scenarios/scheduling-policy';
import {customerInput,quoteInput} from '../src/luxury-scenarios/types';
import {assertMainCarVehicle} from '../src/luxury-maincar/policy';
import {sceneCatalogItem} from '../src/luxury-scenarios/catalog';

const requested=new Date('2026-11-26T01:00:00Z');
const calendar={fromDate:'2026-11-01',throughDate:'2026-12-31',workingDates:['2026-11-28'],closedDates:['2026-11-27']};
const doc={id:'d',type:'luxury-scene-scheduling-v1',status:'PUBLISHED',version:1,confirmedBy:'r',confirmedAt:requested,publishedAt:requested,content:JSON.stringify({schema:'LUXURY_SCENE_SCHEDULING_V1',scarcityByOfferVersion:{a:false,b:true},calendar})};
test('published explicit classification and holiday overrides determine minimum lead time',()=>{
 const normal=parseSchedulingSource(doc,'a'),scarce=parseSchedulingSource(doc,'b');
 const start=new Date('2026-12-01T01:00:00Z'),end=new Date('2026-12-04T01:00:00Z');
 assert.doesNotThrow(()=>checkWindow('CUSTOMER_SCENE',requested,start,end,end,normal));
 assert.throws(()=>checkWindow('CUSTOMER_SCENE',requested,start,end,end,scarce));
 assert.throws(()=>parseSchedulingSource(doc,'missing'));
 assert.throws(()=>parseSchedulingSource({...doc,status:'DRAFT'},'a'));
 assert.doesNotThrow(()=>checkWindow('PROVIDER_REPLACEMENT',requested,requested,new Date(+requested+3600000),end,null));
});
test('return promise accepts an equivalent VIN only with verified model, year and condition',()=>{
 const model={id:'gt',brand:'test',name:'GT',modelYear:2024},promise={models:[model],yearMin:2023,yearMax:2025,vehicleIds:['original'],conditionLimits:{allowFireDamage:false,allowFloodDamage:false,allowStructuralDamage:false}} as any;
 const alternate={id:'alternate',vin:'TESTAAAA123456789',modelDefinitionId:model.id,modelDefinition:model,conditionAssessment:{fireDamage:false,floodDamage:false,structuralDamage:false}};
 assert.throws(()=>assertMainCarVehicle(promise,alternate));
 assert.doesNotThrow(()=>assertMainCarVehicle(promise,alternate,false));
 for(const mutation of [{virtualAcceptanceScopeId:'virtual'},{modelDefinition:{...model,modelYear:2022}},{conditionAssessment:{...alternate.conditionAssessment,fireDamage:true}},{vin:'bad'}])assert.throws(()=>assertMainCarVehicle(promise,{...alternate,...mutation},false));
});
test('anonymous scene catalogue shows a model price and classified lead; masks candidate stock and capacity',()=>{
 const item=sceneCatalogItem({id:'offer',title:'GT',category:'PERFORMANCE',description:'跑车',monthlyFeeAmount:4999900,models:[],modelDefinitionIds:[],yearMin:2024,yearMax:2025,vehicleIds:['private-vin'],canApply:true},true);
 assert.equal(item.monthlyFeeAmount,4999900);assert.equal(item.leadTime?.days,7);
 assert.equal('vehicleIds' in item,false);assert.equal('canApply' in item,false);
});
test('catalogue admission follows server rollout and approved scheduling/template sources',()=>{
 const offer={id:'offer'};
 assert.deepEqual(sceneCatalogItem(offer,false,{enabled:true,templateReady:true,sourceReady:false}).availableActions,[]);
 assert.deepEqual(sceneCatalogItem(offer,false,{enabled:false,templateReady:true,sourceReady:true}).availableActions,[]);
 assert.deepEqual(sceneCatalogItem(offer,null,{enabled:true,templateReady:true,sourceReady:true}).availableActions,[]);
 assert.deepEqual(sceneCatalogItem(offer,false,{enabled:true,templateReady:false,sourceReady:true}).availableActions,[]);
 assert.deepEqual(sceneCatalogItem(offer,false,{enabled:true,templateReady:true,sourceReady:true}).availableActions,['REQUEST_SCENE']);
});
test('customer and operator inputs refuse invented price, waiver and final disposition',()=>{
 const base={revision:0,idempotencyKey:'booking-test-key',startAt:requested.toISOString(),endAt:requested.toISOString(),orderId:'o',sceneOfferVersionId:'a',address:'上海'};
 assert.ok(customerInput.safeParse(base).success);
 for(const key of ['reason','workOrderId','totalFen','returnDisposition'])assert.equal(customerInput.safeParse({...base,[key]:'fake'}).success,false);
 assert.equal(quoteInput.safeParse({revision:0,idempotencyKey:base.idempotencyKey,sceneVehicleId:'a',expiresAt:requested.toISOString(),region:'INSIDE_OUTER_RING',distanceMeters:0,distanceEvidenceId:'e',serviceFeeFen:0}).success,false);
});
