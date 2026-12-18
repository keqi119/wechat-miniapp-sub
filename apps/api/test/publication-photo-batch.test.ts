import test from 'node:test';
import assert from 'node:assert/strict';
import {filePrivacyBoundary,hasNoPrivateBindings} from '../src/files/privacy-boundary';
import {fileReadStore} from './file-store-fixture';

const protectedId='other-source';
const ids=['photo-one',protectedId,'photo-three'];
const tables=[
 'electronicFileQuarantine','partnerSettlementFile','archiveFile','archiveVersion','insurancePolicyFile',
 'partnerIdentityBinding','partnerVerification','partnerVehicleBindingProposal','ownerVehicle',
 'partnerVehicleBindingHistory','partnerAgreementVersion','assetPrivateFile','orderRenewalCancellation',
 'vehicleDocumentFile','vehicleInspectionFile','renewalCancellationFact',
];

function queries(block?:string){
 const calls=new Map<string,any>();
 const tx:any=fileReadStore();
 for(const table of tables){
  const query=async({where}:any)=>{
   calls.set(table,where);
   return table===block?1:0;
  };
  tx[table]={count:query,findUnique:query,findFirst:query};
 }
 return {tx,calls};
}

test('a group of photos is clear only when every single-file privacy predicate is clear',async()=>{
 const group=queries();
 assert.equal(await hasNoPrivateBindings(group.tx,ids),true);
 assert.deepEqual([...group.calls.keys()].sort(),[...tables].sort());
 for(const id of ids){
  const single=queries();
  assert.equal(Object.values(await filePrivacyBoundary(single.tx,id)).some(Boolean),false);
  for(const table of tables){
   assert.ok(single.calls.has(table));
   assert.deepEqual(group.calls.get(table).OR[ids.indexOf(id)],single.calls.get(table),table);
  }
 }
 for(const table of tables){
  assert.equal(await hasNoPrivateBindings(queries(table).tx,ids),false,table);
 }
});

test('nested cooperation originals and quarantine never grant a group clearance',async()=>{
 for(const tx of [
  {...queries().tx,partnerCooperationDraft:{findMany:async()=>[{payload:{nested:[{authorizationEvidenceFileIds:[protectedId]}]}}]}},
  {...queries().tx,partnerCooperationSubmission:{findMany:async()=>[{domainVersions:[{evidenceFileIds:[protectedId]}]}]}},
  {...queries().tx,partnerCooperationSubmission:{findMany:async()=>[{subjectEvidenceFileIds:[protectedId]}]}},
 ]){
  assert.equal(await hasNoPrivateBindings(tx,ids),false);
  assert.equal((await filePrivacyBoundary(tx,protectedId)).cooperation,true);
  assert.equal((await filePrivacyBoundary(tx,ids[0])).cooperation,false);
 }
 const quarantined=queries('electronicFileQuarantine');
 assert.equal(await hasNoPrivateBindings(quarantined.tx,ids),false);
 assert.equal(quarantined.calls.size,1);
 await assert.rejects(()=>filePrivacyBoundary(quarantined.tx,protectedId),
  (error:any)=>error.response?.error?.code==='ELECTRONIC_QUARANTINE_PRIVATE');
 const failure=queries().tx;
 failure.archiveVersion.count=async()=>{throw Error('unavailable');};
 await assert.rejects(()=>hasNoPrivateBindings(failure,ids),/unavailable/);
});

test('larger galleries are split, deduplicated and fall back to individual checks only in a disputed batch',async()=>{
 const {PublicationReview}=await import('../src/vehicles/publish-readiness');
 const photos=Array.from({length:66},(_,i)=>'car-photo-'+i);
 const blocked=photos[42];
 const tx=queries().tx;
 tx.partnerAgreement={findMany:async()=>[]};
 tx.vehicle={findMany:async()=>[
  {id:'first',mediaFileIds:photos.slice(0,45),coverFileId:photos[0]},
  {id:'other',mediaFileIds:photos.slice(40),coverFileId:photos[65]},
 ]};
 const grouped:number[]=[],individual:string[]=[];
 tx.vehicleInspectionFile.count=async({where}:any)=>{
  if(where.OR){
   grouped.push(where.OR.length);
   return Number(where.OR.some((row:any)=>row.fileId===blocked));
  }
  individual.push(where.fileId);
  return Number(where.fileId===blocked);
 };
 const review=new PublicationReview(tx);
 await review.loadCandidates(['first','other']);
 assert.deepEqual(grouped,[32,32,2]);
 for(const id of [photos[0],photos[65],blocked,photos[44],blocked]){
  assert.equal(await review.privatePhoto(tx,id),id===blocked);
 }
 assert.deepEqual(individual,[blocked,photos[44]]);
 assert.equal(await hasNoPrivateBindings(tx,[]),false);
 assert.equal(await hasNoPrivateBindings(tx,photos),false);
});
