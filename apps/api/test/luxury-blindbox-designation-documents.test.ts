import test from 'node:test';
import assert from 'node:assert/strict';
import type {requireElectronicOwnerActor} from '../src/electronic-documents/identities';
import {companySigningReference,electronicAccess} from '../src/electronic-documents/access';
import {requiredSignerRoles} from '../src/electronic-documents/policy';
import {designationKinds,designationKind} from '../src/luxury-blindbox/designation-document-kinds';
import {signingTerms,checkedFeeTerms} from '../src/luxury-blindbox/designation-terms';

test('only the authenticated corporate viewer receives its own designation role, never the customer or another lessor',async()=>{
 for(const kind of [...designationKinds(true),'BLIND_BOX_CROSS_ALLOCATION','BLIND_BOX_CROSS_LESSOR']){
  const parties=['OWNER','ACTUAL_OWNER','PLATFORM','CUSTOMER'].map(role=>({role,subjectId:'x'+role}));
  const task={kind,parties,ownerId:'xOWNER',platformSubjectId:'xPLATFORM',customerId:'xCUSTOMER'};
  const verified=async()=>({} as Awaited<ReturnType<typeof requireElectronicOwnerActor>>);
  const company=(id:string)=>({kind:'OWNER' as const,id:'operator',ownerId:id});
  for(const {role,subjectId} of parties.slice(0,3)){
   const actor=company(subjectId);
   assert.deepEqual(companySigningReference(task,actor),{[role]:{id:subjectId}});
   assert.equal((await electronicAccess({},actor,task,false,verified)).role,role);
  }
  for(const id of ['xCUSTOMER','stranger']){
   assert.deepEqual(companySigningReference(task,company(id)),{});
   await assert.rejects(electronicAccess({},company(id),task,false,verified));
  }
  assert.deepEqual(companySigningReference({...task,kind:'BLIND_BOX_DESIGNATED'},company('xACTUAL_OWNER')),{});
  assert.deepEqual(companySigningReference(task,{kind:'CUSTOMER',id:'xCUSTOMER'}),{});
  await assert.rejects(electronicAccess({},{kind:'CUSTOMER',id:'xCUSTOMER',appId:'other'},task));
 }
});
const key='k'.repeat(30),fingerprint='f'.repeat(64);
const simple={creditor:'OWNER',issuer:'OWNER',refundPayer:'OWNER',collectionAgent:'DIRECT',refundAgent:'DIRECT'};
const input={offerRevision:0,fingerprint,confirmed:true,idempotencyKey:key,
 fees:{rent:simple,service:simple,transport:simple},authorizationEndsAt:null};
const endsAt=new Date('2027-01-12T08:00:00Z');
const paid={requiresB03:true,transportFen:7500,endsAt:endsAt.toISOString()};

test('designation B04 uses three parties, cross lessor adds B03 and the actual owner to BOTH documents',()=>{
 assert.deepEqual(designationKinds(false),['BLIND_BOX_DESIGNATED']);
 assert.deepEqual(requiredSignerRoles(designationKinds(false)[0]),['CUSTOMER','OWNER','PLATFORM']);
 const kinds=designationKinds(true);
 assert.deepEqual(kinds,['BLIND_BOX_CROSS_DESIGNATED','BLIND_BOX_DESIGNATED_LESSOR']);
 for(const kind of kinds){
  assert.ok(designationKind(kind));assert.deepEqual(requiredSignerRoles(kind),['CUSTOMER','OWNER','ACTUAL_OWNER','PLATFORM']);
 }
 for(const kind of ['VEHICLE_SWAP','BLIND_BOX_CROSS_LESSOR','SUBSCRIPTION','__proto__'])assert.equal(designationKind(kind),false);
});
test('a committed return window adds a separate B05 for the original subscriber, lessor and platform',()=>{
 for(const cross of [true,false]){
  const kinds=designationKinds(cross,true);
  assert.deepEqual(kinds.slice(0,-1),designationKinds(cross));
  assert.equal(kinds.at(-1),'BLIND_BOX_DESIGNATED_RETURN');
  assert.equal(kinds.filter(k=>k==='BLIND_BOX_DESIGNATED_RETURN').length,1);
  assert.deepEqual(requiredSignerRoles(kinds.at(-1)!),['CUSTOMER','OWNER','PLATFORM']);
  assert.equal(designationKind(kinds.at(-1)),true);
  assert.deepEqual(companySigningReference({kind:kinds.at(-1),parties:[{role:'ACTUAL_OWNER',subjectId:'other'}]},
   {kind:'OWNER',id:'operator',ownerId:'other'}),{});
  assert.deepEqual(designationKinds(cross,false),designationKinds(cross));
 }
});
test('fee entitlement needs an explicit declaration for each charged item, no anonymous delegate, amount or free-leg authority',()=>{
 const parse=(v:unknown,scope=paid)=>checkedFeeTerms(signingTerms.parse(v),scope);
 const direct=parse(input);
 assert.deepEqual(direct.fees,input.fees);assert.equal(direct.authorizationEndsAt,null);
 const withRent=(rent:unknown)=>({...input,fees:{...input.fees,rent}});
 const outsourced=withRent({...simple,creditor:'ACTUAL_OWNER',collectionAgent:'PLATFORM'});
 const valid={...outsourced,authorizationEndsAt:'2027-03-15T00:00:00.000Z'};
 assert.equal(parse(valid).fees.rent.creditor,'ACTUAL_OWNER');
 assert.throws(()=>parse(valid,{...paid,requiresB03:false}));
 for(const bad of [{...input,confirmed:false},{...input,totalFen:10},{...input,fees:{rent:simple}},{...input,orderId:'foreign'},
  withRent({...simple,collectionAgent:'OTHER'}),withRent({...simple,issuer:'CUSTOMER'}),
  withRent({...simple,creditor:'PLATFORM',collectionAgent:'PLATFORM'}),outsourced,
  {...valid,authorizationEndsAt:endsAt.toISOString()},{...input,authorizationEndsAt:valid.authorizationEndsAt}]){
  assert.throws(()=>parse(bad));
 }
 const zero={...paid,transportFen:0};
 assert.throws(()=>parse(input,zero));assert.equal(parse({...input,fees:{...input.fees,transport:null}},zero).fees.transport,null);
});
