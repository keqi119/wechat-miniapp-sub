import {test, before, after} from 'node:test';
import assert from 'node:assert/strict';
import {ElectronicDocumentService} from '../src/electronic-documents/service';
import {ElectronicAdminController, ElectronicCustomerController, ElectronicOwnerController} from '../src/electronic-documents/controller';
import {canonicalHash} from '../src/customers/types';
import {frozenParty} from '../src/electronic-documents/repository';
import {ownerMobileHash} from '../src/owner-h5/legal-representative';

const previousSecret=process.env.SESSION_SECRET;
before(()=>{process.env.SESSION_SECRET='synthetic-owner-document-group-test-secret';});
after(()=>{if(previousSecret===undefined)delete process.env.SESSION_SECRET;else process.env.SESSION_SECRET=previousSecret;});
const actor={kind:'OWNER' as const,id:'legal',ownerId:'company'};
const at=new Date('2026-12-07T02:00:00.000Z');
const code=(value:string)=>(error:any)=>error?.getResponse?.().error?.code===value;

function task(id:string,changes:Record<string,any>={}){
 const row:any={id,ownerId:'company',platformSubjectId:'platform',kind:'COOPERATION',status:'SIGNING',
  orderId:null,contractId:null,cooperationVersionId:null,sealGrantId:null,sealGrant:null,
  archiveVersionId:`archive-${id}`,sourceFileId:`source-${id}`,sourceSha256:'a'.repeat(64),businessHash:'b'.repeat(64),
  approvedBy:'operator',approvedAt:at,uploadStatus:'UPLOADED',filingStatus:'NOT_STARTED',
  retiredAt:null,withdrawnAt:null,stopStatus:null,archivedAt:null,revision:0,
  archiveVersion:{invalidatedAt:null},...changes};
 row.parties=(changes.partyStatuses??['PENDING','PENDING']).map((status:string,index:number)=>({
  role:index?'PLATFORM':'OWNER',subjectId:index?row.platformSubjectId:row.ownerId,subjectType:'ENTERPRISE',
  mode:'MANUAL',status,providerCustomerId:`provider-${index}`,identityVersion:1,identityHash:'c'.repeat(64),
  certSerialNo:`cert-${index}`,signatureId:`seal-${index}`,transactionId:`transaction-${id}-${index}`,
  identitySnapshot:{certificate:{}},
 }));
 row.snapshot={schema:'NINDA_ELECTRONIC_V1',archiveVersionId:row.archiveVersionId,contractId:null,cooperationVersionId:null,...(row.sealGrantId?{sealGrantId:row.sealGrantId}:{}),
  context:{kind:row.kind,platformSubjectId:row.platformSubjectId,cooperationVersionId:null,vehicleIds:[]},
  businessHash:row.businessHash,sourceFileId:row.sourceFileId,sourceSha256:row.sourceSha256,parties:row.parties.map(frozenParty)};
 row.snapshotHash=canonicalHash(row.snapshot);
 return row;
}

// A deliberately small read-only data adapter exercises Prisma's where semantics
// against mixed companies/states before skip/take, without connecting to a database.
function matches(value:any,where:any):boolean{
 if(where===null||typeof where!=='object'||where instanceof Date)return value===where;
 return Object.entries(where).every(([key,condition]:[string,any])=>{
  if(key==='AND')return (Array.isArray(condition)?condition:[condition]).every((v:any)=>matches(value,v));
  if(key==='OR')return condition.some((v:any)=>matches(value,v));
  if(key==='NOT')return !(Array.isArray(condition)?condition:[condition]).some((v:any)=>matches(value,v));
  if(key==='in')return condition.includes(value);
  if(key==='not')return !matches(value,condition);
  if(key==='some')return value.some((v:any)=>matches(v,condition));
  if(key==='none')return !value.some((v:any)=>matches(v,condition));
  if(key==='is')return matches(value,condition);
  if(key==='isNot')return !matches(value,condition);
  return matches(value?.[key],condition);
 });
}
function readOnly<T extends object>(object:T):T{
 return new Proxy(object,{get(target,key){assert.ok(Object.hasOwn(target,key),`Unexpected action: ${String(key)}`);return Reflect.get(target,key);}});
}
function fixture(rows:any[]){
 const reads:any[]=[];
 const member:any={status:'VERIFIED',customer:{id:actor.id,mobile:'13800000000'},
  owner:{id:actor.ownerId,status:'VERIFIED',legalRepresentative:{mobileHash:ownerMobileHash('13800000000')}}};
 const db:any=readOnly({
  ownerMember:readOnly({findUnique:async({where}:any)=>where.ownerId_customerId.ownerId===actor.ownerId&&where.ownerId_customerId.customerId===actor.id?member:null}),
  electronicSigningTask:readOnly({
   findMany:async(query:any)=>{reads.push({method:'findMany',...query});return rows.filter(row=>matches(row,query.where)).slice(query.skip,query.skip+query.take);},
   count:async(query:any)=>{reads.push({method:'count',...query});return rows.filter(row=>matches(row,query.where)).length;},
  }),
 });
 const service=new ElectronicDocumentService(db,readOnly({}) as any,readOnly({}) as any,{clock:()=>at});
 return{service,reads,member};
}
const list=(f:ReturnType<typeof fixture>,group?:string,page=1,pageSize=20,orderId?:string)=>
 (f.service.list as any)(actor,orderId,{page,pageSize},undefined,group);

test('owner pending group filters stopped and post-signature records before count and pagination, retaining both company roles',async()=>{
 const f=fixture([
  task('foreign',{ownerId:'other',platformSubjectId:'unrelated'}),
  task('signed',{partyStatuses:['SIGNED','SIGNED']}),
  task('withdrawn-date',{withdrawnAt:at}),task('retired-date',{retiredAt:at}),
  ...['WITHDRAWN','RETIRED','DECLINED','EXPIRED','SIGNED','FILING','ARCHIVING','ARCHIVED'].map(status=>task(status,{status})),
  ...['NEEDS_REVIEW','PROVIDER_CLOSED','STOPPED_LOCAL_ONLY'].map(stopStatus=>task(stopStatus,{stopStatus})),
  task('declined-party',{partyStatuses:['DECLINED','PENDING']}),task('expired-party',{partyStatuses:['EXPIRED','PENDING']}),
  task('filing-started',{filingStatus:'REQUESTED'}),task('archive-date',{archivedAt:at}),
  task('invalidated-source',{archiveVersion:{invalidatedAt:at}}),
  task('revoked-grant',{sealGrantId:'grant',sealGrant:{revokedAt:at}}),
  task('pending-owner',{status:'PREPARED'}),
  task('pending-platform',{ownerId:'another-owner',platformSubjectId:'company',partyStatuses:['SIGNED','ISSUED'],sealGrantId:'live-grant',sealGrant:{revokedAt:null}}),
  task('pending-query',{partyStatuses:['UNKNOWN','PENDING']}),
 ]);
 const result=await list(f,'pending',2,1);
 assert.equal(result.total,3);assert.equal(result.page,2);assert.equal(result.pageSize,1);
 assert.deepEqual(result.items.map((row:any)=>row.id),['pending-platform']);
 assert.deepEqual(f.reads[0].where,f.reads[1].where);
 const first=await list(f,'pending',1,1);assert.equal(first.items[0].id,'pending-owner');
});

test('archived group requires canonical task status and date, not stopped signature evidence or a downloaded final file',async()=>{
 const archived={status:'ARCHIVED',archivedAt:at,partyStatuses:['SIGNED','SIGNED'],filingStatus:'CONFIRMED'};
 const f=fixture([
  task('stopped-proof',{status:'WITHDRAWN',withdrawnAt:at,legalCompletedAt:at,stoppedEvidenceId:'proof',finalFileId:'signed',partyStatuses:['SIGNED','SIGNED']}),
  task('in-progress',{status:'ARCHIVING',finalFileId:'signed',partyStatuses:['SIGNED','SIGNED']}),
  task('missing-date',{...archived,archivedAt:null}),task('date-only',{archivedAt:at}),
  task('foreign-archive',{...archived,ownerId:'other',platformSubjectId:'unrelated'}),
  task('owner-archive',archived),task('platform-archive',{...archived,ownerId:'other',platformSubjectId:'company'}),
 ]);
 const result=await list(f,'archived',2,1);
 assert.equal(result.total,2);assert.deepEqual(result.items.map((row:any)=>row.id),['platform-archive']);
 assert.deepEqual(f.reads[0].where,f.reads[1].where);
});

test('omitted group keeps stopped and archiving documents retrievable and order filtering still intersects owner scope',async()=>{
 const f=fixture([task('withdrawn',{status:'WITHDRAWN',orderId:'order-a'}),
  task('archiving',{status:'ARCHIVING',partyStatuses:['SIGNED','SIGNED'],orderId:'order-a'}),
  task('another-order',{orderId:'order-b'}),task('foreign',{ownerId:'other',platformSubjectId:'unrelated',orderId:'order-a'})]);
 const result=await list(f,undefined,1,20,'order-a');
 assert.deepEqual(result.items.map((row:any)=>row.id),['withdrawn','archiving']);assert.equal(result.total,2);
 assert.deepEqual(f.reads[0].where,{orderId:'order-a',OR:[{ownerId:'company'},{platformSubjectId:'company'},
  {kind:{in:['BLIND_BOX_CROSS_ALLOCATION','BLIND_BOX_CROSS_LESSOR']},parties:{some:{role:'ACTUAL_OWNER',subjectId:'company'}}}]});
});

test('group queries retain current legal representative checks before reading any documents',async()=>{
 const f=fixture([task('pending')]);f.member.status='SUSPENDED';
 await assert.rejects(list(f,'pending'),code('OWNER_LEGAL_REQUIRED'));assert.equal(f.reads.length,0);
 f.member.status='VERIFIED';f.member.owner.legalRepresentative.mobileHash=ownerMobileHash('13900000000');
 await assert.rejects(list(f,'archived'),code('OWNER_LEGAL_REQUIRED'));assert.equal(f.reads.length,0);
});

test('only owner list accepts the optional group and leaves paging separate; other query contracts remain strict',async()=>{
 const calls:any[]=[];const stub:any={list:(...args:any[])=>{calls.push(args);return{items:[],total:0};}};
 const owner=new ElectronicOwnerController(stub),admin=new ElectronicAdminController(stub),customer=new ElectronicCustomerController(stub,readOnly({}) as any);
 const request={ownerH5Customer:{id:actor.id},admin:{id:'ops',role:'OPERATIONS',authVersion:1},customer:{id:'customer'}};
 owner.list(request,'company',{group:'pending',page:'2',pageSize:'10',orderId:'order-a'});
 assert.deepEqual(calls[0],[actor,'order-a',{page:2,pageSize:10},undefined,'pending']);
 owner.list(request,'company',{});assert.equal(calls[1][4],undefined);
 assert.throws(()=>owner.list(request,'company',{group:'all'}));
 assert.throws(()=>owner.list(request,'company',{group:['pending','archived']}));
 assert.throws(()=>owner.list(request,'company',{group:'pending',ownerId:'other'}));
 assert.throws(()=>owner.list({} as any,'company',{group:'pending'}),code('PARTNER_READ_ONLY'));
 assert.throws(()=>admin.list(request,{group:'pending'}));
 await assert.rejects(customer.list(request,{group:'archived'}));
});
