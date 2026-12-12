import {missingDocuments} from './private-documents';
import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID,createHash} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {ContractPdfArtifactWriterService} from '../src/contract/contract-pdf-artifact-writer.service';
import {reconcileElectronicBatch} from '../src/electronic-documents/reconciliation';
import {activateLegalTemplate,legalContentHash} from '../src/operations/legal-template';
import {activateElectronicCooperation} from '../src/electronic-documents/cooperation';
import {SimpleAgreementService,readSimpleAgreementSnapshot} from '../src/partners/simple-agreements';
import {JourneyHarness} from './seven-module-journey-fixtures';
import {sha,signingParties,syntheticFinalVerification,syntheticSigningTime} from './electronic-fixtures';
import {ElectronicDocumentService} from '../src/electronic-documents/service';
import {prepareElectronicDocument} from '../src/electronic-documents/prepare';

const owner={kind:'OWNER' as const,id:'synthetic-legal',ownerId:'synthetic-owner'};
const input={revision:2,idempotencyKey:'synthetic-retry-key'};
const invalidAccess=(error:any)=>error?.getResponse?.()?.error?.code==='FORBIDDEN';

test('a cooperation signer cannot initiate the staff preparation and dispatch command',async()=>{
 const db=new Proxy({},{get(){throw Error('a disallowed actor must not reach the database');}});
 const provider=new Proxy({},{get(){throw Error('a disallowed actor must not contact the provider');}});
 const service=new ElectronicDocumentService(db as any,provider as any,{} as any);
 await assert.rejects(async()=>service.prepareAndStartCooperation(owner,'synthetic-version',input),invalidAccess);
});


for(const platformManual of [false,true])test(`one confirmation reuses the frozen cooperative PDF and archives after ${platformManual?'both manual signers':'the manual signer and platform auto seal'}`,{skip:missingDocuments('cooperation')},async t=>{
 const fixture=new JourneyHarness(),{db}=fixture;
 const originalEnvironment={OWNER_AUTHORIZATION_SCOPE_VERSION:process.env.OWNER_AUTHORIZATION_SCOPE_VERSION,OWNER_AUTO_SIGNING_ENABLED:process.env.OWNER_AUTO_SIGNING_ENABLED};
 try{
  await fixture.start();
  const id=randomUUID(),providerId='SYN'+id.replaceAll('-','').slice(0,18);
  Object.assign(process.env,{NEW_ORDER_CONTRACT_MODE:'ELECTRONIC',FADADA_PLATFORM_CUSTOMER_ID:providerId,OWNER_AUTHORIZATION_SCOPE_VERSION:'3',OWNER_AUTO_SIGNING_ENABLED:'true'});
  const staff=await db.adminUser.findUniqueOrThrow({where:{id:fixture.maker.id}});
  const actor={kind:'ADMIN' as const,id:staff.id,role:staff.role,authVersion:staff.authVersion};
  const owner=await db.vehicleOwner.create({data:{name:'合成合作商',address:'合成地址',creditCode:'SYN'+id.replaceAll('-','').slice(0,15).toUpperCase(),createdBy:actor.id}});
  const platform=await db.vehicleOwner.create({data:{name:'上海宁达信息科技有限公司',address:'合成平台地址',creditCode:'SYN'+id.replaceAll('-','').slice(8,23).toUpperCase(),createdBy:actor.id}});
  await db.ownerESignAccount.create({data:{ownerId:platform.id,providerCustomerId:providerId}});
  const vehicle=await db.vehicle.create({data:{vin:'SYN'+id.replaceAll('-','').slice(0,14).toUpperCase(),brand:'合成品牌',model:'合成车型',title:'合成车辆',year:2026,city:'上海',mileageKm:0,
   assetProfile:{create:{registeredOwnerName:owner.name,createdBy:actor.id,updatedBy:actor.id}}}});
  const unrelated=await db.vehicle.create({data:{brand:'合成品牌',model:'未选择车型',title:'未选择车辆',year:2026,city:'上海',mileageKm:0}});
  const type='ELECTRONIC_SIMPLE_COOPERATION',content=await readFile(new URL('../../../docs/legal/drafts/ninda/simple-vehicle-cooperation-v1.txt',import.meta.url),'utf8');
  const max=await db.legalDocument.aggregate({where:{type},_max:{version:true}});
  const template=await db.legalDocument.create({data:{type,version:(max._max.version||0)+1,title:'车辆合作协议（统一授权）',content,status:'PUBLISHED',confirmedBy:fixture.reviewer.id,confirmedAt:new Date(),publishedAt:new Date()}});
  const save={cooperationMode:'SIMPLE',status:'DRAFT',revision:0,idempotencyKey:randomUUID(),templateId:template.id,vehicleIds:[vehicle.id],partnerRateBps:8000,validFrom:'2025-01-01',validUntil:'2099-01-01'};
  const draft=await db.serial(tx=>new SimpleAgreementService().save(tx,actor,owner.id,save));
  const versionId=draft.latestVersion.id;
  const legal=await fixture.customer('合作签署法人'),platformLegal=await fixture.customer('平台签署法人');
  const ownerSigner={kind:'OWNER' as const,id:legal.id,ownerId:owner.id};
  const platformSigner={kind:'OWNER' as const,id:platformLegal.id,ownerId:platform.id};
  const ownerProviderId=`${providerId}OWNER`;
  await db.ownerESignAccount.create({data:{ownerId:owner.id,managerCustomerId:legal.id,providerCustomerId:ownerProviderId}});
  await db.ownerESignAccount.update({where:{ownerId:platform.id},data:{managerCustomerId:platformLegal.id}});
  const calls:string[]=[],signed=new Set<string>();
  const sms:string[]=[];
  let signingEnabled=true;
  const provider={
   capability:()=>({configured:true,signingEnabled}),
   upload:async(_document:unknown,bytes:Buffer)=>{calls.push('UPLOAD');assert.equal(bytes.subarray(0,5).toString(),'%PDF-');return{evidenceHash:sha('b')};},
   manualUrl:async(_document:unknown,party:{role:string})=>{calls.push('MANUAL:'+party.role);return{url:'https://isolated.example.test/sign',expiresAt:new Date(Date.now()+60000).toISOString()};},
   autoSign:async(_document:unknown,party:{role:string})=>{calls.push('AUTO:'+party.role);signed.add(party.role);return{evidenceHash:sha('c')};},
   querySigner:async(_document:unknown,party:{role:string})=>({...syntheticSigningTime(new Date()),status:signed.has(party.role)?'SIGNED':'ABSENT',evidenceHash:sha('d')}),
   fileContract:async()=>({evidenceHash:sha('e')}),
   downloadFinal:async()=>({bytes:Buffer.from('%PDF-1.7\nSYNTHETIC signed archive\n'+sha('a')+'\n%%EOF')}),
   verifyFinalFile:async(task:any,bytes:Buffer)=>syntheticFinalVerification(task,createHash('sha256').update(bytes).digest('hex')),
  };
  const resolveParties=async(_tx:any,_archive:string,now=new Date())=>signingParties().filter(p=>p.role!=='CUSTOMER').map(p=>{
   const subjectId=p.role==='OWNER'?owner.id:platform.id,validFrom=new Date(now.getTime()-86400000).toISOString(),validUntil=new Date(now.getTime()+86400000).toISOString();
   return {...p,subjectId,providerCustomerId:p.role==='OWNER'?ownerProviderId:providerId,certificate:{...p.certificate,validFrom,validUntil,checkedAt:now.toISOString()},
    autoAuthority:p.role==='OWNER'||platformManual?null:{...p.autoAuthority!,providerCustomerId:providerId,policyVersion:3 as const,subjectId,platformSubjectId:platform.id,delegateSubjectId:'XIAOLANG_NETWORK_TECHNOLOGY',applicationBinding:sha('f'),documentKinds:['COOPERATION' as const],cooperationVersionIds:null,vehicleIds:null,validFrom,validUntil,checkedAt:now.toISOString()}};
  });
  const writer=new ContractPdfArtifactWriterService(db);
  const service=new ElectronicDocumentService(db,provider as any,writer,{
   resolveParties,afterArchive:activateElectronicCooperation,
   cooperationSms:{configured:()=>true,send:async mobile=>{sms.push(mobile);return mobile==='13800000002'?'UNKNOWN':'SENT';}},
   requireOwnerActor:async(_tx,personId,ownerId)=>{
    if(ownerId===platform.id){assert.equal(personId,platformSigner.id);return {customer:{id:platformLegal.id,mobile:'13800000002'}} as any;}
    assert.equal(personId,ownerSigner.id);assert.equal(ownerId,owner.id);return {customer:{id:legal.id,mobile:'13800000001'}} as any;
   },
  });
  const preparedEarlier=platformManual?await db.serial(async tx=>{
   const prepared=await prepareElectronicDocument(tx,{kind:'COOPERATION',resourceId:versionId,revision:draft.revision,idempotencyKey:randomUUID()},actor.id,writer,{resolveParties});
   return tx.electronicSigningTask.findUniqueOrThrow({where:{id:prepared.taskId}});
  }):null;
  const command={revision:preparedEarlier?.revision??draft.revision,idempotencyKey:randomUUID()};
  const initiate=(input:typeof command)=>preparedEarlier?service.start(actor,preparedEarlier.id,input):service.prepareAndStartCooperation(actor,versionId,input);
  const interrupted=t.mock.method(service,'advance',async()=>{throw Error('synthetic handoff interrupted');});
  const concurrent=await Promise.allSettled([
   initiate(command),
   initiate(command),
  ]);
  for(const attempt of concurrent){
   assert.equal(attempt.status,'rejected');
   assert.match(String(attempt.reason),/synthetic handoff interrupted/);
  }
  assert.equal(await db.archiveCommand.count({where:{actorId:actor.id,resourceId:preparedEarlier?.id??versionId,action:preparedEarlier?'ELECTRONIC_START':'COOPERATION_PREPARE_AND_START'}}),1);
  interrupted.mock.restore();
  const prepared=await db.electronicSigningTask.findUniqueOrThrow({where:{cooperationVersionId:versionId}});
  assert.equal(prepared.uploadStatus,'NOT_STARTED');
  assert.deepEqual(calls,[]);
  await assert.rejects(initiate({...command,revision:command.revision+1}),e=>(e as any)?.getResponse?.()?.error?.code==='IDEMPOTENCY_CONFLICT');

  const scopedTaskReader={electronicSigningTask:{findMany:(query:any)=>db.electronicSigningTask.findMany({
   ...query,where:{...query.where,id:prepared.id},
  })}};
  signingEnabled=false;
  await reconcileElectronicBatch(scopedTaskReader,service);
  assert.deepEqual(calls,[],'A confirmed dispatch waits while the provider is disabled');
  assert.equal(await db.electronicSigningOperation.count({where:{taskId:prepared.id,kind:'UPLOAD'}}),0);
  signingEnabled=true;
  const recovered=await reconcileElectronicBatch(scopedTaskReader,service);
  assert.equal(recovered.reconciled,1,'The background reconciler resumes a committed dispatch after process interruption');
  const dispatched=await service.detail(actor,prepared.id);
  assert.equal(dispatched.id,prepared.id);
  assert.equal(dispatched.status,'SIGNING');
  assert.deepEqual(calls,['UPLOAD']);
  assert.deepEqual(sms,['13800000001']);
  const startedWorkspace=await service.cooperationWorkspace(actor,owner.id,versionId);
  assert.deepEqual(startedWorkspace.task?.signingNotices?.map(({role,state})=>({role,state})),[{role:'OWNER',state:'SENT'},...(platformManual?[{role:'PLATFORM',state:'NOT_SENT'}]:[])]);
  assert.deepEqual(startedWorkspace.task?.history.map(({kind})=>kind),['DOCUMENT_PREPARED','SIGNING_STARTED','DOCUMENT_UPLOADED','SMS_SENT']);
  const replay=await initiate(command);
  assert.equal(replay.sourceSha256,dispatched.sourceSha256);
  assert.equal(await db.electronicSigningOperation.count({where:{taskId:prepared.id,kind:'UPLOAD'}}),1);
  assert.deepEqual(calls,['UPLOAD']);
  assert.deepEqual(sms,['13800000001'],'Dispatch replay must not send duplicate SMS');
  assert.equal(await readSimpleAgreementSnapshot(db,vehicle.id),null);

  const next=await db.legalDocument.create({data:{type,version:template.version+1,title:template.title,content:template.content,status:'DRAFT'}});
  const reviewer=await db.adminUser.findUniqueOrThrow({where:{id:fixture.reviewer.id}});
  await db.serial(tx=>activateLegalTemplate(tx,next.id,{confirmed:true,expectedVersion:next.version,expectedContentHash:legalContentHash(next),idempotencyKey:randomUUID()},{id:reviewer.id,role:reviewer.role,authVersion:reviewer.authVersion}));
  assert.equal((await db.legalDocument.findUniqueOrThrow({where:{id:template.id}})).status,'RETIRED');

  await service.sign(ownerSigner,dispatched.id,{revision:dispatched.revision,idempotencyKey:randomUUID(),sourceSha256:dispatched.sourceSha256,accepted:true});
  signed.add('OWNER');
  await reconcileElectronicBatch(scopedTaskReader,service);
  if(platformManual){
   assert.deepEqual(sms,['13800000001','13800000002']);
   await reconcileElectronicBatch(scopedTaskReader,service);
   assert.equal(sms.length,2,'Reconciliation does not retry an ambiguous submission');
   const workspace=await service.cooperationWorkspace(actor,owner.id,versionId);
   assert.equal(workspace.task?.signingNotices?.find(notice=>notice.role==='PLATFORM')?.state,'UNKNOWN');
   const pending=await service.detail(platformSigner,dispatched.id);
   await service.sign(platformSigner,dispatched.id,{revision:pending.revision,idempotencyKey:randomUUID(),sourceSha256:pending.sourceSha256,accepted:true});
   signed.add('PLATFORM');
   await reconcileElectronicBatch(scopedTaskReader,service);
  }
  const archived=await service.detail(ownerSigner,dispatched.id);
  assert.equal(archived.status,'ARCHIVED');
  assert.equal(archived.archive?.templateId,template.id);
  const history=(await service.cooperationWorkspace(actor,owner.id,versionId)).task?.history??[];
  assert.equal(history.at(-1)?.kind,'ARCHIVED');
  assert.ok(history.some(event=>event.kind==='FILED'));
  assert.deepEqual(new Set(history.filter(event=>event.kind==='PARTY_SIGNED').map(event=>event.role)),new Set(['OWNER','PLATFORM']));
  assert.deepEqual(calls,['UPLOAD','MANUAL:OWNER',platformManual?'MANUAL:PLATFORM':'AUTO:PLATFORM']);
  assert.equal((await readSimpleAgreementSnapshot(db,vehicle.id))?.agreementVersionId,versionId);
  assert.equal(await readSimpleAgreementSnapshot(db,unrelated.id),null);
 }finally{
  for(const [key,value] of Object.entries(originalEnvironment)){if(value===undefined)delete process.env[key];else process.env[key]=value;}
  await fixture.close();
 }
});
