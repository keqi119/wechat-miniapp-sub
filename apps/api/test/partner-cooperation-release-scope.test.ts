import {test} from 'node:test';
import assert from 'node:assert/strict';
import {assertSimpleCooperationVehicleBindings} from '../src/electronic-documents/simple-cooperation-document';
import {saveElectronicCooperationDraft} from '../src/electronic-documents/cooperation';
import {OwnerH5Service} from '../src/owner-h5/service';
import {publicationReadiness} from '../src/vehicles/publish-readiness';
import {BaasService} from '../src/vehicle-baas/service';
import {readCooperationWorkspace} from '../src/electronic-documents/cooperation-workspace';

const at=new Date('2026-12-07T03:00:00Z');
const actor={id:'operator',role:'OPERATIONS' as const,authVersion:1};
const errorCode=(code:string)=>(error:any)=>error?.getResponse?.().error?.code===code;
function fixture(){
 const binding:any={vehicleId:'vehicle',ownerId:'former-owner',agreementId:'former',agreementVersionId:'former-v1',revision:8,releasedAt:at};
 const exits:any[]=[];
 const tx:any={
  partnerAgreementVehicle:{findUnique:async()=>binding},
  partnerCooperationExit:{findFirst:async({where}:any)=>exits.find(row=>row.agreementId===where.agreementId&&(row.vehicleId===null||row.vehicleId===where.OR[0].vehicleId))??null},
  partnerAgreement:{findUnique:async()=>({id:'former',status:'ACTIVE'})},
  ownerVehicle:{findUnique:async()=>null},
 };
 const version:any={id:'new-v1',agreementId:'new',vehicleIds:['vehicle'],electronicTerms:{replacements:[]}};
 return{tx,binding,exits,version};
}

test('a previously signed competing version cannot restore a released slot without the post-release revision',async()=>{
 const f=fixture();f.tx.partnerAgreement.findUnique=async()=>({id:'former',status:'STOPPED'});
 await assert.rejects(assertSimpleCooperationVehicleBindings(f.tx,f.version),errorCode('COOPERATION_BINDING_RELEASED'));
});
test('same-agreement released vehicles cannot be restored by a later prepared version',async()=>{
 const f=fixture();f.version.agreementId='former';f.exits.push({agreementId:'former',vehicleId:'vehicle'});
 await assert.rejects(assertSimpleCooperationVehicleBindings(f.tx,f.version),errorCode('COOPERATION_SCOPE_EXITED'));
});
test('durable exits still reject the same agreement after the canonical slot was assigned elsewhere',async()=>{
 const f=fixture();f.binding.releasedAt=null;f.binding.agreementId='new';f.version.agreementId='new';f.exits.push({agreementId:'new',vehicleId:null});
 await assert.rejects(assertSimpleCooperationVehicleBindings(f.tx,f.version),errorCode('COOPERATION_SCOPE_EXITED'));
});
test('a fresh agreement accepts the current release revision but rejects a stale explicit replacement',async()=>{
 const f=fixture();f.version.electronicTerms.replacements=[{vehicleId:'vehicle',agreementId:'former',revision:8}];
 await assertSimpleCooperationVehicleBindings(f.tx,f.version);
 f.version.electronicTerms.replacements[0].revision=7;
 await assert.rejects(assertSimpleCooperationVehicleBindings(f.tx,f.version),errorCode('REVISION_CONFLICT'));
});
test('unreleased existing assignment keeps its original conflict and same-agreement behavior',async()=>{
 const f=fixture();f.binding.releasedAt=null;
 await assert.rejects(assertSimpleCooperationVehicleBindings(f.tx,f.version),errorCode('SIMPLE_VEHICLE_CONFLICT'));
 f.version.agreementId='former';await assertSimpleCooperationVehicleBindings(f.tx,f.version);
});
function draftFixture(){
 const f=fixture(),writes:any[]=[];let current:any;
 Object.assign(f.tx,{
  $executeRaw:async()=>0,$queryRaw:async()=>[],
  adminUser:{findUnique:async()=>({...actor,active:true})},
  vehicle:{findUnique:async()=>({id:'vehicle'})},
  vehicleOwner:{findUnique:async()=>({id:'owner',status:'ACTIVE'})},
  archiveCommand:{findUnique:async()=>null,create:async({data}:any)=>data},
  partnerAgreement:{create:async()=>({id:'new',ownerId:'owner',revision:0,status:'DRAFT'}),update:async({data}:any)=>({id:'new',ownerId:'owner',...data})},
  partnerAgreementVersion:{findFirst:async()=>null,create:async({data}:any)=>{current={id:'new-v1',...data};writes.push(current);return current;}},
  auditLog:{create:async({data}:any)=>data},
 });
 return{...f,writes};
}
test('new electronic draft freezes the current release revision without a caller replacement',async()=>{
 const f=draftFixture();await saveElectronicCooperationDraft(f.tx,actor,'owner',{cooperationMode:'SIMPLE',status:'DRAFT',revision:0,idempotencyKey:'release-draft-01',vehicleIds:['vehicle'],partnerRateBps:8000});
 assert.deepEqual(f.writes[0].electronicTerms.replacements,[{vehicleId:'vehicle',agreementId:'former',revision:8}]);
});
test('draft save never silently replaces an explicit stale reference',async()=>{
 const f=draftFixture();const replacements=[{vehicleId:'vehicle',agreementId:'former',revision:7}];
 await saveElectronicCooperationDraft(f.tx,actor,'owner',{cooperationMode:'SIMPLE',status:'DRAFT',revision:0,idempotencyKey:'release-draft-02',vehicleIds:['vehicle'],partnerRateBps:8000,replacements});
 assert.deepEqual(f.writes[0].electronicTerms.replacements,replacements);
});
test('company current-vehicle projection excludes a released binding even for a delegated viewer',async()=>{
 const f=fixture();f.binding.ownerId='owner';f.binding.agreementId='agreement';f.binding.agreementVersionId='version';
 const agreement={id:'agreement',ownerId:'owner',status:'ACTIVE',currentVersionId:'version'};
 const version={id:'version',agreementId:'agreement',ownerId:'owner',status:'ACTIVE',vehicleIds:['vehicle'],partnerRateBps:8000,fileIds:[],executionMode:'OFFLINE'};
 Object.assign(f.tx,{vehicle:{findUnique:async()=>({id:'vehicle',title:'合成车辆',status:'PUBLISHED'})},vehicleOwner:{findUnique:async()=>({id:'owner'})},partnerAgreement:{findUnique:async()=>agreement},partnerAgreementVersion:{findUnique:async()=>version}});
 const service=new OwnerH5Service(f.tx,{} as any,{} as any,{} as any,{} as any);
 assert.equal(await (service as any).companyVehicle(f.tx,'owner',f.binding,{agreement,version},'2026-12-07'),null);
});

test('a released owner alone cannot satisfy publication partner readiness',async()=>{
 const f=fixture(),version={id:'former-v1',agreementId:'former',ownerId:'former-owner',status:'ACTIVE',vehicleIds:['vehicle']};
 Object.assign(f.tx,{
  vehicle:{findUnique:async()=>({id:'vehicle',powertrainType:'FUEL',revision:1})},modelDefinition:{findUnique:async()=>null},
  vehicleAssetProfile:{findUnique:async()=>null},vehicleListing:{findMany:async()=>[]},vehicleConditionAssessment:{findUnique:async()=>null},
  partnerAgreement:{findMany:async()=>[],findUnique:async()=>({id:'former',ownerId:'former-owner',status:'ACTIVE',currentVersionId:'former-v1'})},
  partnerAgreementVersion:{findUnique:async()=>version},
  vehicleOwner:{findUnique:async()=>({id:'former-owner',name:'合成公司',status:'ACTIVE',subjectType:'ENTERPRISE',creditCode:'91310000123456789X',address:'合成地址',contactPhone:'13800000000'})},
 });
 const value=await publicationReadiness(f.tx,'vehicle',undefined,at);
 assert.equal(value.checks.find(row=>row.key==='PARTNER_INFO')?.passed,false);
});
test('BaaS registration does not recommend a released current owner or revive its legacy fallback',async()=>{
 const f=fixture();Object.assign(f.tx,{
  adminUser:{findUnique:async()=>({...actor,active:true})},vehicle:{findUnique:async()=>({id:'vehicle',revision:0})},vehicleAssetProfile:{findUnique:async()=>null},
  partnerAgreement:{findMany:async()=>[]},ownerVehicle:{findUnique:async()=>({ownerId:'legacy-owner',status:'APPROVED'})},
  vehicleOwner:{findUnique:async({where}:any)=>({id:where.id,name:'合成公司',status:'ACTIVE'})},
 });
 const value=await new BaasService().registrationContext(f.tx,actor,{vehicleId:'vehicle'});
 assert.deepEqual(value.payerRecommendations,[]);
});
test('archived workspace reports zero current bound vehicles after release while retaining archive access',async()=>{
 const version:any={id:'version',ownerId:'owner',agreementId:'agreement',executionMode:'ELECTRONIC',status:'ACTIVE',title:'合成协议',vehicleIds:['vehicle'],partnerRateBps:8000,electronicTerms:{schema:'NINDA_SIMPLE_COOPERATION_V1',kind:'COOPERATION',replacements:[],sourceFiles:[]},contentHash:'a'.repeat(64)};
 const task:any={id:'task',kind:'COOPERATION',cooperationVersionId:version.id,ownerId:'owner',businessHash:version.contentHash,status:'ARCHIVED',sourceFileId:'source',parties:[],archiveVersion:{sourceFileId:'source',businessSnapshotHash:version.contentHash,executionMode:'ELECTRONIC',archive:{ownerId:'owner',subjectId:'agreement',subjectType:'PARTNER_AGREEMENT',kind:'COOPERATION'}}};
 const tx:any={adminUser:{findUnique:async()=>({...actor,active:true})},vehicleOwner:{findUnique:async()=>({id:'owner',status:'ACTIVE'})},partnerAgreementVersion:{findUnique:async()=>version},partnerAgreement:{findUnique:async()=>({id:'agreement',ownerId:'owner',status:'ACTIVE',currentVersionId:'version',revision:2})},electronicSigningTask:{findUnique:async()=>task},auditLog:{findFirst:async()=>null},partnerAgreementVehicle:{count:async({where}:any)=>where.releasedAt===null?0:1}};
 const value=await readCooperationWorkspace(tx,{...actor,kind:'ADMIN'},'owner','version',{configured:true,signingEnabled:true},at,row=>({id:row.id,finalFileAvailable:true}));
 assert.equal(value.scope?.boundVehicleCount,0);assert.equal(value.task?.allowedActions.readArchive,true);
});
