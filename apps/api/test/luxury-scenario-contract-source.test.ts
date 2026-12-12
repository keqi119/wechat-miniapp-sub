import {test} from 'node:test';
import assert from 'node:assert/strict';
import {deriveFieldHandoverBatch} from '../src/field-handover/batches';
import {approvedElectronicBody} from '../src/electronic-documents/print';
import {hash} from '../src/common/data';
import {canonicalHash} from '../src/customers/types';

test('the approved dedicated scene body binds both lessor capacities to one verified signing identity',()=>{
 const content=JSON.stringify({schema:'ELECTRONIC_LUXURY_SCENE_V1',body:'约定场景及恢复主驾',requiredSigners:['CUSTOMER','MAIN_OWNER','SCENE_OWNER','PLATFORM']});
 const ref={documentId:'scene-template',version:2,contentHash:hash(content),mainOwnerId:'lessor',sceneOwnerId:'lessor'};
 const template={id:ref.documentId,version:2,status:'PUBLISHED',type:'ELECTRONIC_LUXURY_SCENE_V1',content,confirmedBy:'legal',confirmedAt:new Date(1),publishedAt:new Date(2)};
 assert.equal(approvedElectronicBody(template,'VEHICLE_SWAP',undefined,ref),'约定场景及恢复主驾');
 assert.equal(approvedElectronicBody({...template,status:'RETIRED'},'VEHICLE_SWAP',undefined,ref),'约定场景及恢复主驾');
 for(const other of [{...template,id:'replacement'},{...template,status:'RETIRED',content:content+' '},{...template,status:'DRAFT'},{...template,status:'RETIRED',publishedAt:null}])assert.throws(()=>approvedElectronicBody(other,'VEHICLE_SWAP',undefined,ref));
 for(const changed of [{...ref,sceneOwnerId:'other'},{...ref,contentHash:'other'},{...ref,version:3}])assert.throws(()=>(approvedElectronicBody as any)(template,'VEHICLE_SWAP',undefined,changed));
 assert.throws(()=>(approvedElectronicBody as any)(template,'VEHICLE_SWAP'));
});

test('the field batch for a confirmed scenario uses its own verified quote and actual outgoing assignment',()=>{
 const ids={orderId:'order',customerId:'customer'},at=new Date('2026-10-28T00:00:00Z');
 const snapshot={schema:'LUXURY_SCENE_V1',...ids,scenarioId:'booking',leg:'OUTBOUND',originalAssignmentId:'assignment',targetVehicleId:'scene'};
 const quote={id:'quote',changeId:'out',revision:2,status:'CONFIRMED',snapshot,commercialHash:canonicalHash(snapshot)};
 const change={...ids,kind:'LUXURY_SCENE',scenarioId:'booking',leg:'OUTBOUND',id:'out',activeQuoteId:'quote',targetVehicleId:'scene',status:'AWAITING_FINANCE'};
 const facts={order:{id:'order',customerId:'customer',vehicleId:'main',currentAssignmentId:'assignment'},termsVersions:[],changes:[change],quotes:[quote],assignments:[{...ids,id:'assignment',status:'ACTIVE',vehicleId:'main',startAt:at,startReadingKm:900,endAt:null,endReadingKm:null,returnHandoverId:null,deliveryHandoverId:'initial'}],handovers:[{...ids,id:'initial',type:'DELIVERY',status:'COMPLETED',vehicleId:'main',assignmentId:'assignment',actualAt:at,readingKm:900}],tasks:[],verifiedScenarioQuotes:{out:'quote'}};
 const batch=()=>deriveFieldHandoverBatch({orderId:'order',type:'SWAP_RETURN',changeId:'out'},facts);
 assert.equal(batch().vehicleAssignmentId,'assignment');assert.equal(batch().batchKey,'CHANGE:out:RETURN');
 facts.verifiedScenarioQuotes.out='previous';assert.throws(batch);
});

test('the actual scene delivery stays inside the confirmed interval after a late start',async()=>{
 const {scenarioDeliveryInWindow}=await import('../src/luxury-scenarios/fulfillment-guard');
 const b={startAt:new Date(100),endAt:new Date(250),serviceEndAt:new Date(300)};
 assert.equal(scenarioDeliveryInWindow(b,'OUTBOUND',new Date(110)),true);
 assert.equal(scenarioDeliveryInWindow(b,'OUTBOUND',new Date(99)),false);
 assert.equal(scenarioDeliveryInWindow(b,'OUTBOUND',new Date(250)),false);
 assert.equal(scenarioDeliveryInWindow(b,'RETURN',new Date(249)),false);
 assert.equal(scenarioDeliveryInWindow(b,'RETURN',new Date(251)),true);
 assert.equal(scenarioDeliveryInWindow(b,'RETURN',new Date(300)),false);
});


test('scene contract points to the exact printed document, archived version and signed source file',async()=>{
 const {assertScenarioContractFileBinding}=await import('../src/luxury-scenarios/contracts');
 const template={documentId:'approved',version:3},version={archiveId:'archive',templateId:'approved',templateVersion:3,sourceFileId:'source'};
 const contract={documentId:'approved',templateVersion:3,sourceFileId:'source',offlineArchiveId:'archive'};
 assert.doesNotThrow(()=>assertScenarioContractFileBinding(contract,version,template));
 for(const wrong of [{documentId:'other'},{templateVersion:4},{sourceFileId:'other'},{offlineArchiveId:'old-archive'}])assert.throws(()=>assertScenarioContractFileBinding({...contract,...wrong},version,template));
});
