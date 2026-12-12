import {test} from 'node:test';
import assert from 'node:assert/strict';
import {VehicleBindingService} from '../src/partners/vehicle-binding';

const actor={id:'admin',role:'ADMIN',authVersion:1};
function fixture(releasedAt:Date|null){
 const modern={vehicleId:'vehicle',ownerId:'former-owner',agreementId:'agreement',agreementVersionId:'version',revision:9,releasedAt};
 const approved:any[]=[];
 const zero={count:async()=>0};
 const tx:any={
  $queryRaw:async()=>[],$executeRaw:async()=>0,
  adminUser:{findUnique:async()=>({...actor,active:true}),findMany:async()=>[{id:actor.id,staffPersonId:'person'}]},
  vehicleOwner:{findUnique:async()=>({id:'next-owner',status:'ACTIVE'})},vehicle:{findUnique:async()=>({id:'vehicle',holdId:null,reservedOrderId:null})},
  vehicleAssignment:zero,vehicleHold:zero,order:zero,fieldHandoverTask:zero,handover:zero,
  vehicleDocumentFile:zero,assetPrivateFile:zero,vehicleInspectionFile:zero,electronicFileQuarantine:zero,
  partnerAgreementVehicle:{findUnique:async()=>modern},
  partnerAgreement:{findUnique:async()=>({id:'agreement',ownerId:'former-owner',status:'ACTIVE',currentVersionId:'version'})},
  partnerAgreementVersion:{findUnique:async()=>({id:'version',agreementId:'agreement',ownerId:'former-owner',status:'ACTIVE',vehicleIds:['vehicle']})},
  ownerVehicle:{findUnique:async()=>null,upsert:async({create}:any)=>{approved.push(create);return create;}},
  partnerVehicleBindingProposal:{findUnique:async()=>({id:'proposal',ownerId:'next-owner',vehicleId:'vehicle',status:'SUBMITTED',bindingRevision:0,evidenceFileId:'evidence',submittedBy:actor.id}),update:async({data}:any)=>data},
  partnerVehicleBindingHistory:{updateMany:async()=>({count:0}),create:async({data}:any)=>data},
  storedFile:{count:async()=>0,findMany:async()=>[{id:'evidence',adminId:actor.id,customerId:null,purpose:'evidence',mimeType:'application/pdf',sha256:'a'.repeat(64)}]},
  archiveCommand:{findUnique:async()=>null,create:async({data}:any)=>data},auditLog:{create:async({data}:any)=>data},
 };
 const review=()=>new VehicleBindingService().rebind(tx,actor,'vehicle',{ownerId:'next-owner',proposalId:'proposal',revision:0,idempotencyKey:'synthetic-review'});
 return{modern,approved,review};
}
test('released modern provenance does not block otherwise valid mature legacy approval or mutate its tombstone',async()=>{
 const f=fixture(new Date('2026-12-07T03:00:00Z')),before=structuredClone(f.modern);
 const result=await f.review();assert.equal(result.ownerId,'next-owner');assert.equal(result.status,'APPROVED');assert.equal(f.approved.length,1);assert.deepEqual(f.modern,before);
});
test('unreleased modern holder still prevents a different legacy owner',async()=>{
 const f=fixture(null);await assert.rejects(f.review(),(error:any)=>error.getResponse?.().error?.code==='PARTNER_VEHICLE_AGREEMENT_CONFLICT');assert.equal(f.approved.length,0);
});
