import {missingDocuments} from './private-documents';
import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {existsSync,readFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {projectRoot} from '../src/common/config';
import {JourneyHarness} from './seven-module-journey-fixtures';
import {segmentedTemplateDrafts,currentSegmentedTemplateDrafts} from '../src/luxury-maincar/template-drafts';

function reviewedInput(current:boolean){
 const folder=current?'luxury-maincar-v04-20261203':'luxury-maincar-segmented-20261203';
 const review=JSON.parse(readFileSync(resolve(projectRoot,'docs/legal/drafts',folder,'review-documents.json'),'utf8'));
 const expected=(current?currentSegmentedTemplateDrafts:segmentedTemplateDrafts)(review);
 const path=resolve(projectRoot,current?'.runtime/legal-v04-20261203/legal-template-import.json':'.runtime/segmented-20261203/legal-template-import.json');
 // Exercise the exact release payload when it is present; the committed reviewed
 // source keeps this HTTP regression reproducible outside the release workspace.
 if(!existsSync(path))return expected;
 const input=JSON.parse(readFileSync(path,'utf8'));assert.deepEqual(input,expected);return input as typeof expected;
}

test('V04 reviewed release templates can be created and activated over HTTP without changing the four V1 families',{skip:missingDocuments('v03','v04')||process.env.NODE_ENV!=='test'},async()=>{
 const h=new JourneyHarness();
 try{
  await h.start();
  const legacy=reviewedInput(false),current=reviewedInput(true),old:any[]=[];
  const nextVersion=async(type:string)=>{
   const list=await h.get('/admin/legal-documents?type='+encodeURIComponent(type)+'&page=1&pageSize=100',h.reviewer);
   assert.equal(list.items.length,list.total,'all existing local template versions must be visible');
   return Math.max(0,...list.items.map((d:any)=>d.version))+1;
  };
  const activation=(doc:any)=>({confirmed:true,expectedVersion:doc.version,expectedContentHash:doc.contentHash,idempotencyKey:randomUUID()});
  // These originals also pass through the real controller schema, not fixture inserts.
  for(const entry of legacy.documents){
   const draft=await h.post('/admin/legal-documents',{...entry,version:await nextVersion(entry.type)},h.reviewer);
   await h.post('/admin/legal-documents/'+draft.id+'/activate',activation(draft),h.reviewer);
   old.push(await h.get('/admin/legal-documents/'+draft.id,h.reviewer));
  }
  const created:any[]=[];
  for(const entry of current.documents){
   const result=await h.raw('/admin/legal-documents',{...entry,version:await nextVersion(entry.type)},h.reviewer);
   created.push({entry,result});
  }
  assert.ok(created.every(({result})=>result.status===201),JSON.stringify(created.map(({entry,result})=>({type:entry.type,status:result.status,error:result.data.error?.code,paths:result.data.error?.details?.map((d:any)=>d.path)}))));
  for(const {entry,result} of created){
   const draft=result.data;assert.equal(draft.status,'DRAFT');assert.equal(draft.content,entry.content);assert.equal(draft.type,entry.type);assert.equal(draft.productType,'LUXURY_SUBSCRIPTION');
   await h.reject('/admin/legal-documents/'+draft.id+'/activate',{...activation(draft),expectedContentHash:'0'.repeat(64)},h.reviewer,'REVISION_CONFLICT');
   const input=activation(draft),active=await h.post('/admin/legal-documents/'+draft.id+'/activate',input,h.reviewer);
   assert.equal(active.status,'PUBLISHED');assert.ok(active.confirmedAt);assert.equal(active.confirmedBy,h.reviewer.id);
   assert.deepEqual(await h.post('/admin/legal-documents/'+draft.id+'/activate',input,h.reviewer),active,'activation retry is idempotent');
   const read=await h.get('/admin/legal-documents/'+draft.id,h.reviewer);assert.equal(read.content,entry.content);assert.equal(read.contentHash,draft.contentHash);assert.equal(read.productType,'LUXURY_SUBSCRIPTION');
   await h.reject('/admin/legal-documents/'+draft.id,{title:'forbidden rewrite'},h.reviewer,'IMMUTABLE_DOCUMENT','PATCH');
  }
  for(const before of old)assert.deepEqual(await h.get('/admin/legal-documents/'+before.id,h.reviewer),before,'publishing V2 preserves V1 status and full body');
  const invalid={...current.documents[0],version:await nextVersion(current.documents[0].type)};
  await h.reject('/admin/legal-documents',invalid,h.finance,'FORBIDDEN');
  // A V3 label cannot turn an older approved schema into the new contract.
  const other='ELECTRONIC_LUXURY_MAINCAR_SEGMENTED_V3';
  const mislabeled={...invalid,type:other,version:await nextVersion(other)};
  await h.reject('/admin/legal-documents',mislabeled,h.reviewer,'VALIDATION');
  // Existing imported drafts must also fail the activation check, even when the
  // operator supplies the exact stored hash and no competing version exists.
  const {legalContentHash}=await import('../src/operations/legal-template');
  const legacyDraft=await h.db.legalDocument.create({data:{type:other,title:'历史错配草稿',status:'DRAFT',
   content:invalid.content,version:mislabeled.version}});
  const proof=activation({...legacyDraft,contentHash:legalContentHash(legacyDraft)});
  await h.reject('/admin/legal-documents/'+legacyDraft.id+'/activate',proof,h.reviewer,'VALIDATION');
  assert.equal((await h.db.legalDocument.findUniqueOrThrow({where:{id:legacyDraft.id}})).status,'DRAFT');
  const broken={...JSON.parse(invalid.content),requiredSigners:['CUSTOMER','PLATFORM']};
  await h.reject('/admin/legal-documents',{...invalid,content:JSON.stringify(broken)},h.reviewer);
  assert.equal(h.externalCalls,0);assert.equal(h.payment.providerCalls,0);assert.equal(h.esignCalls,0);assert.equal(h.identityCalls,0);
 }finally{await h.close();}
});
