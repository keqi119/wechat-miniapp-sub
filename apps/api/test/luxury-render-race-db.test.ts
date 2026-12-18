import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {segmentedJourney} from './segmented-lifecycle-journey';
import {command} from './seven-module-journey-fixtures';
import {missingDocuments} from './private-documents';
import {ContractPdfArtifactWriterService} from '../src/contract/contract-pdf-artifact-writer.service';
import {prepareForSigning,resolveElectronicPreparation} from '../src/electronic-documents/prepare';

test('主驾签约排版在事务外进行，内容变化不落档，并发准备只归档一次',{
 skip:missingDocuments('maincar')||process.env.NODE_ENV!=='test'
},async t=>{
 t.mock.timers.enable({apis:['Date'],now:new Date('2026-12-16T10:00:00+08:00')});
 const path='/admin/electronic-documents/prepare';
 const deposits={3:9740123,6:6400123,12:3100123};
 let saved='';
 await segmentedJourney(t.mock.timers,undefined,async(h,order)=>{
  const archived=await h.db.electronicSigningTask.findUniqueOrThrow({where:{id:saved},include:{archiveVersion:true}});
  assert.equal(archived.status,'ARCHIVED');
  assert.equal(archived.archiveVersion.businessSnapshotHash,order.finalPlanSnapshot.commercialHash);
  assert.equal(h.externalCalls,0);
 },{
  dailyRent:true,prepaidMonths:3,matchedStock:{deposits},
  async beforeActivation(h,order){
   const db=h.db,writer=new ContractPdfArtifactWriterService(db);
   const input={kind:'SUBSCRIPTION',resourceId:order.id,...command()};
   const where={subjectType:'ORDER',subjectId:order.id,kind:'RENTAL'};
   assert.equal(await db.documentArchive.count({where}),0);
   const attempted=await h.raw(path,input,h.finance);
   assert.equal(attempted.status,403);
   let reads=0;
   await assert.rejects(prepareForSigning(db,input,h.reviewer.id,writer,{
    resolveContext:async(tx,kind,id)=>{
     const source=await resolveElectronicPreparation(tx,kind,id);
     if(++reads===2)source.sections=[...source.sections,{title:'并发改动',rows:[]}];
     return source;
    },
   }),(e:any)=>e.getResponse?.().error?.code==='ELECTRONIC_RENDER_SOURCE_CHANGED');
   assert.equal(reads,2);
   assert.equal(await db.documentArchive.count({where}),0);
   assert.equal(await db.archiveCommand.count({where:{resourceId:order.id,action:'ELECTRONIC_PREPARE'}}),0);
   const send=()=>h.raw(path,input,h.reviewer);
   const [first,second]=await Promise.all([send(),send()]);
   assert.deepEqual([first.status,second.status],[201,201]);
   assert.ok(first.data.id);saved=first.data.id;
   assert.equal(second.data.id,saved);assert.equal(second.data.archive.versionId,first.data.archive.versionId);
   const retry=await send();assert.equal(retry.data.id,saved);
   const collision=await h.raw(path,{...input,templateId:randomUUID()},h.reviewer);
   assert.equal(collision.status,409);
   const archive=await db.documentArchive.findFirstOrThrow({where});
   assert.equal(await db.archiveVersion.count({where:{archiveId:archive.id}}),1);
   assert.equal(await db.archiveCommand.count({where:{resourceId:order.id,action:'ELECTRONIC_PREPARE'}}),1);
   assert.equal(await db.electronicSigningTask.count({where:{archiveVersionId:first.data.archive.versionId}}),1);
   assert.equal(await db.storedFile.count({where:{id:(await db.archiveVersion.findUniqueOrThrow({where:{id:first.data.archive.versionId}})).sourceFileId}}),1);
   assert.equal(h.externalCalls,0);
  }
 });
});
