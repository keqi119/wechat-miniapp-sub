import test from 'node:test';
import assert from 'node:assert/strict';
import {cooperationContentHash} from '../src/electronic-documents/cooperation';
import {readCooperationWorkspace} from '../src/electronic-documents/cooperation-workspace';
import {hash} from '../src/common/data';
import {requireCurrentSimpleCooperationTemplate} from '../src/electronic-documents/simple-cooperation-files';

const actor={kind:'ADMIN' as const,id:'ops',role:'OPERATIONS',authVersion:2};
const owner={id:'owner',status:'ACTIVE'};
const version={
 id:'terms-2',ownerId:owner.id,agreementId:'agreement',executionMode:'ELECTRONIC',
 status:'DRAFT',title:'车辆合作协议',referenceNumber:'',vehicleIds:[],partnerRateBps:null,
 validFrom:null,validUntil:null,notes:'',
 electronicTerms:{schema:'NINDA_SIMPLE_COOPERATION_V1',kind:'COOPERATION',replacements:[],sourceFiles:[]},
 get contentHash(){return cooperationContentHash(this);},
};
const agreement={id:version.agreementId,ownerId:owner.id,status:'DRAFT',currentVersionId:version.id,revision:2};

function fixture(task:any=null,currentVersion=version){
 const methods={
  adminUser:{findUnique:async()=>({id:actor.id,role:actor.role,active:true,authVersion:actor.authVersion})},
  vehicleOwner:{findUnique:async()=>owner},
  partnerAgreementVersion:{findUnique:async()=>currentVersion,findFirst:async()=>currentVersion},
  partnerAgreement:{findUnique:async()=>agreement},
  electronicSigningTask:{findUnique:async({where}:any)=>{
   assert.equal(where.cooperationVersionId,version.id);
   return task;
  }},
  auditLog:{findFirst:async()=>null},
  partnerAgreementVehicle:{count:async()=>0},
 };
 return new Proxy(methods,{get(object,field:keyof typeof methods){
  assert.ok(Object.hasOwn(object,field),`Unexpected database action ${String(field)}`);
  return object[field];
 }});
}
function read(tx:any,versionId?:string,viewTask=(task:any)=>({id:task.id,finalFileAvailable:true})){
 return readCooperationWorkspace(tx,actor,owner.id,versionId,{configured:true,signingEnabled:true},new Date('2026-12-04T01:00:00Z'),viewTask);
}
const isCode=(code:string)=>(error:any)=>error?.getResponse?.().error?.code===code;

test('cooperation workspace requires the partner role and current staff session before reading records',async()=>{
 const tx={adminUser:{findUnique:async()=>({active:true,role:'FINANCE',authVersion:1})}};
 const view=()=>({finalFileAvailable:false});
 await assert.rejects(readCooperationWorkspace(tx,{...actor,role:'FINANCE',authVersion:1},owner.id,undefined,{configured:true,signingEnabled:true},new Date(),view),isCode('FORBIDDEN'));
 await assert.rejects(readCooperationWorkspace(tx,{...actor,role:'FINANCE',authVersion:0},owner.id,undefined,{configured:true,signingEnabled:true},new Date(),view),isCode('STAFF_SESSION_CHANGED'));
});

test('cooperation workspace reports each missing draft field without a write or signing request',async()=>{
 const result=await read(fixture(),version.id);
 assert.equal(result.versionId,version.id);
 assert.equal(result.scope?.agreementRevision,2);
 assert.equal(result.task,null);
 assert.equal(result.allowedActions.prepare,false);
 assert.ok(result.checks.blockers.some(check=>check.code==='COOPERATION_MISSING_AGREEMENT_FILE'));
 assert.ok(result.checks.blockers.some(check=>check.code==='COOPERATION_MISSING_VEHICLES'));
 assert.ok(result.checks.blockers.some(check=>check.code==='COOPERATION_MISSING_RATE'));
});

function archivedTask(overrides:Record<string,unknown>={}){
 return {id:'task',kind:'COOPERATION',cooperationVersionId:version.id,ownerId:owner.id,businessHash:version.contentHash,
  status:'ARCHIVED',sourceFileId:'pdf',platformSubjectId:'platform',parties:[{role:'OWNER',subjectId:owner.id,mode:'MANUAL',status:'SIGNED'},{role:'PLATFORM',subjectId:'platform',mode:'AUTO',status:'SIGNED'}],
  archiveVersion:{sourceFileId:'pdf',businessSnapshotHash:version.contentHash,executionMode:'ELECTRONIC',
   archive:{ownerId:owner.id,subjectId:agreement.id,subjectType:'PARTNER_AGREEMENT',kind:'COOPERATION'}},
  ...overrides};
}
test('cooperation workspace cannot substitute a task from a different version or agreement',async()=>{
 for(const task of [archivedTask({cooperationVersionId:'terms-1'}),archivedTask({ownerId:'other-owner'}),archivedTask({archiveVersion:{...archivedTask().archiveVersion,archive:{...archivedTask().archiveVersion.archive,subjectId:'other-agreement'}}})]){
  await assert.rejects(read(fixture(task),version.id),isCode('ELECTRONIC_REFERENCE_MISMATCH'));
 }
});

test('archived cooperation remains readable without a new identity or supplier check',async()=>{
 const result=await read(fixture(archivedTask()),version.id);
 assert.equal(result.task?.id,'task');
 assert.deepEqual(result.checks,{blockers:[],platformMode:'AUTO'});
 assert.deepEqual(result.task?.allowedActions,{start:false,sync:false,readSource:true,readArchive:true,withdraw:false});
 assert.deepEqual(result.task?.history,[]);
});

test('cooperation signing timeline contains only persisted milestones for the exact task',async()=>{
 const at=(minute:string)=>new Date(`2026-12-04T00:${minute}:00.000Z`);
 const initial=archivedTask();
 const task=archivedTask({
  createdAt:at('00'),updatedAt:at('55'),uploadStatus:'UPLOADED',uploadedAt:at('02'),filingStatus:'CONFIRMED',filedAt:at('15'),
  archivedAt:at('16'),retiredAt:at('46'),withdrawnAt:null,
  parties:[
   {...initial.parties[0],providerSignedAt:at('11'),providerSignedAtRaw:'2026-12-04 08:11:00',providerSignedAtPrecisionMs:1000,queryEvidenceHash:hash('proof')},
   {...initial.parties[1],providerSignedAt:at('12'),providerSignedAtRaw:'',verifiedAt:at('14'),queryEvidenceHash:hash('legacy')},
  ],
 });
 const tx={...fixture(task),auditLog:{findFirst:async (query:any)=>{
  assert.deepEqual(query,{where:{action:'ELECTRONIC_START',resourceType:'electronic-documents',resourceId:task.id},orderBy:{createdAt:'asc'},select:{createdAt:true}});
  return {createdAt:at('01'),data:{private:true}};
 }}};
 const result=await readCooperationWorkspace(tx,actor,owner.id,version.id,{configured:true,signingEnabled:true},at('59'),
  row=>({id:row.id,finalFileAvailable:true}),async row=>{
   assert.equal(row.id,task.id);
   return [{role:'OWNER',state:'SENT',sentAt:at('03').toISOString()},{role:'PLATFORM',state:'UNKNOWN',sentAt:null}];
  });
 assert.deepEqual(result.task?.history,[
  {kind:'DOCUMENT_PREPARED',at:at('00').toISOString()},
  {kind:'SIGNING_STARTED',at:at('01').toISOString()},
  {kind:'DOCUMENT_UPLOADED',at:at('02').toISOString()},
  {kind:'SMS_SENT',at:at('03').toISOString(),role:'OWNER'},
  {kind:'PARTY_SIGNED',at:at('11').toISOString(),role:'OWNER'},
  {kind:'FILED',at:at('15').toISOString()},
  {kind:'ARCHIVED',at:at('16').toISOString()},
  {kind:'RETIRED',at:at('46').toISOString()},
 ]);
});

test('a V3.1 archive displays only its own frozen template version and never fetches template text',async()=>{
 const v31={...version,electronicTerms:{...version.electronicTerms,schema:'NINDA_COOPERATION_V1'},get contentHash(){return cooperationContentHash(this);}};
 const task=archivedTask({businessHash:v31.contentHash});
 const frozen={...task,archiveVersion:{...task.archiveVersion,businessSnapshotHash:task.businessHash,templateId:'frozen-template',templateVersion:3}};
 for(const templateVersion of [3,4]){
  const tx={...fixture(frozen,v31),legalDocument:{findUnique:async({where,select}:any)=>{
   assert.deepEqual(where,{id:'frozen-template'});
   assert.equal(select.content,undefined);
   return {id:'frozen-template',type:'ELECTRONIC_V31_COOPERATION',version:templateVersion,title:'车辆合作协议主文 V3.1'};
  }}};
  const result=await read(tx,version.id);
  assert.equal(result.scope?.mode,'V31');
  assert.deepEqual(result.task?.template,templateVersion===3?{id:'frozen-template',version:3,title:'车辆合作协议主文 V3.1'}:null);
 }
});

test('simplified cooperation archive displays its frozen template without looking up the current catalogue',async()=>{
 const template={id:'simple-template',version:5,hash:'a'.repeat(64)};
 const active={...version,status:'ACTIVE',electronicTerms:{...version.electronicTerms,template},get contentHash(){return cooperationContentHash(this);}};
 const task=archivedTask({businessHash:active.contentHash});
 const title='已签车辆合作协议模板';
 const frozen={...task,archiveVersion:{...task.archiveVersion,businessSnapshotHash:active.contentHash,templateId:template.id,templateVersion:template.version,
  scopeSnapshot:{sourceKind:'TEMPLATED_COOPERATION',templateHash:template.hash,cooperationTemplate:{...template,title}}}};
 const result=await read(fixture(frozen,active),version.id);
 assert.equal(result.scope?.mode,'TEMPLATE');
 assert.deepEqual(result.scope?.template,{id:template.id,version:5,title});
 assert.deepEqual(result.task?.template,{id:template.id,version:5,title});
 assert.equal(result.task?.allowedActions.readArchive,true);
});

test('template retirement blocks new preparation and preserves exactly frozen preparations',async()=>{
 const now=new Date('2026-12-04T01:00:00Z');
 const approved={id:'simple-template',version:5,type:'ELECTRONIC_SIMPLE_COOPERATION',status:'RETIRED',
  title:'车辆合作协议',content:'合作商统一授权平台在本协议的车辆和有效期内办理产品设计及交易。',confirmedBy:'reviewer',confirmedAt:now};
 const template={id:approved.id,version:approved.version,hash:hash(approved.content)};
 const terms={...version,validFrom:'2026-12-01',validUntil:'2027-01-01',electronicTerms:{...version.electronicTerms,template},get contentHash(){return cooperationContentHash(this);}};
 const frozen={executionMode:'ELECTRONIC',sourceFileId:'existing-source-file',businessSnapshotHash:terms.contentHash,
  templateId:template.id,templateVersion:template.version,scopeSnapshot:{sourceKind:'TEMPLATED_COOPERATION',templateHash:template.hash,
   cooperationTemplate:{...template,title:approved.title},simpleCooperation:{versionId:terms.id}}};
 const tx={legalDocument:{findUnique:async()=>approved}};
 await assert.rejects(requireCurrentSimpleCooperationTemplate(tx,terms,now),isCode('SIMPLE_COOPERATION_TEMPLATE_NOT_APPROVED'));
 const existing=await requireCurrentSimpleCooperationTemplate(tx,terms,now,frozen);
 assert.deepEqual(existing.ref,template);
 await assert.rejects(requireCurrentSimpleCooperationTemplate(tx,terms,now,{...frozen,sourceFileId:null}),isCode('SIMPLE_COOPERATION_TEMPLATE_CHANGED'));
 approved.content+=' 正文改动。';
 await assert.rejects(requireCurrentSimpleCooperationTemplate(tx,terms,now,frozen),isCode('SIMPLE_COOPERATION_TEMPLATE_CHANGED'));
});
