import {missingDocuments} from './private-documents';
import test from 'node:test';
import assert from 'node:assert/strict';
import {requiredSignerRoles} from '../src/electronic-documents/policy';
import {electronicAccess} from '../src/electronic-documents/access';
import {allocationDocumentKinds,allocationDocumentLabels} from '../src/luxury-blindbox/allocation-document-kinds';
import {singleVehicleDisclosureFiles} from '../src/insurance/delivery-coverage';
import {fillAllocationDocument} from '../src/luxury-blindbox/allocation-sheets';
import {blindBoxR4Texts} from '../src/luxury-blindbox/r4-documents';
import {acknowledgeDisclosure,allocationDisclosure} from '../src/luxury-blindbox/allocation-disclosure';
import {assertFrozenAllocationDocument} from '../src/luxury-blindbox/allocation-signing';
import {canonicalHash} from '../src/customers/types';
import {approvedBlindBoxDocument,blindBoxDocumentTypes} from '../src/luxury-blindbox/package-policy';
import {hash} from '../src/common/data';

test('retiring B02/B03 blocks new preparation but preserves the exact signed version, parties, VIN, disclosure and document hash',{skip:missingDocuments('blindbox')},()=>{
 for(const kind of ['BLIND_BOX_ALLOCATION','BLIND_BOX_CROSS_LESSOR'] as const){
  const role=allocationDocumentLabels[kind].role;
  const doc={id:'template',...blindBoxR4Texts[role],type:blindBoxDocumentTypes[role],version:4,status:'PUBLISHED',confirmedBy:'admin',
   confirmedAt:new Date('2026-01-01'),publishedAt:new Date('2026-01-02')};
  const ref=approvedBlindBoxDocument(doc,role,new Date('2026-02-01'))!;
  assert.ok(ref);assert.equal(approvedBlindBoxDocument({...doc,status:'RETIRED'},role,new Date()),undefined);
  const identity={allocationId:'alloc',allocationRevision:2,mainContractId:'contract',customerId:'customer',orderId:'order',vehicleId:'vehicle',vin:'VIN',
   originalLessorId:'original',actualLessorId:'actual',agreementVersionId:'agreement',agreementHash:'terms',disclosureHash:'insurance-hash',packageHash:'package'};
  const facts={...identity,depositAvailable:45000},parties=[{role:'CUSTOMER',partyId:'customer'}];
  const businessHash=canonicalHash({kind,ref,facts,parties});
  const v={templateId:ref.id,templateVersion:4,scopeSnapshot:{templateHash:hash(doc.content),allocationDocument:{kind,allocationId:'alloc',template:ref,facts}},
   partiesSnapshot:parties,businessSnapshotHash:businessHash};
  assert.doesNotThrow(()=>assertFrozenAllocationDocument(kind,ref,v,identity));
  assert.throws(()=>assertFrozenAllocationDocument(kind,ref,{...v,templateVersion:5},identity));
  assert.throws(()=>assertFrozenAllocationDocument(kind,ref,{...v,partiesSnapshot:[]},identity));
  assert.throws(()=>assertFrozenAllocationDocument(kind,ref,{...v,scopeSnapshot:{...v.scopeSnapshot,templateHash:'changed'}},identity));
  assert.throws(()=>assertFrozenAllocationDocument(kind,ref,v,{...identity,disclosureHash:'changed'}));
  assert.throws(()=>assertFrozenAllocationDocument(kind,ref,v,{...identity,vin:'another-vin'}));
  assert.throws(()=>assertFrozenAllocationDocument(kind,ref,{...v,businessSnapshotHash:'changed'},identity));
 }
});

test('a multi-vehicle policy can only disclose the original attachment exclusive to this VIN',()=>{
 const files=[{fileId:'ours',vehicleIds:['A']},{fileId:'others',vehicleIds:['B']},{fileId:'fleet',vehicleIds:['A','B']}];
 assert.deepEqual(singleVehicleDisclosureFiles(files,'A'),['ours']);
});

test('disclosures reject another customer, app, unconfirmed rule or another vehicle without reading its insurance',async()=>{
 const tx={luxuryBlindBoxAllocation:{findFirst:async({where}:any)=>{
  assert.equal(where.customerId,'guest');assert.equal(where.appId,'other-app');
  assert(!('businessKinds' in where));return null;
 }}};
 const scope={customerId:'guest',appId:'other-app',businessKinds:[]};
 await assert.rejects(allocationDisclosure(tx as never,'foreign',scope),e=>(e as any).getStatus()===404);
 await assert.rejects(acknowledgeDisclosure(tx as never,'foreign',scope,'a'.repeat(64)),e=>(e as any).getStatus()===404);
});

test('R4 formal sheets fill every approved placeholder from the transaction and distinguish actual receipt from future handover',{skip:missingDocuments('blindbox')},()=>{
 const snapshot={fingerprint:'candidate-sha',checkedAt:'stock-time',items:[{key:'GT',label:'欧陆 GT',years:[2020],probability:{denominator:1}}]};
 const facts={draws:[{id:'draw1',modelKey:'GT',modelYear:2020,createdAt:'customer-draw-time',snapshot}],drawPresentedAt:'customer-shown-time',
  orderId:'order1',mainNumber:'contract1',segmentId:'segment1',allocationId:'allocation1',packageName:'性能超跑',poolVersionId:'pool1',packageVersion:1,
  ruleVersionId:'BLIND_BOX_R4',packageHash:'pkg-hash',startsAt:'start',endsAt:'end',segmentEndAt:'segment-end',location:'上海',
  originalLessorId:'A',actualLessorId:'B',actualLessorName:'乙出租公司',actualLessorCode:'org2',actualLessorAddress:'地址',actualLessorPhone:'phone',
  agreementVersionId:'agreementV2',agreementHash:'agreement-sha',model:'欧陆 GT',year:2020,vin:'VIN-B',plateNumber:'沪TEST01',condition:'已检查',
  policies:[{insurer:'保险公司',number:'policy1',start:'start',end:'end'}],disclosureReceivedAt:'insured-receipt-time',disclosureHash:'insured-sha',
  kilometersPerMonth:1500,qualificationId:'driver1',confirmedAt:'confirm-time',depositPaid:500000,depositAvailable:400000,
  terms:{platformContact:'联系人',authorityReference:'authority1',payee:'债权人',refundPayer:'退款义务人',channel:'原支付途径'}};
 const parties=[{role:'OWNER',name:'甲出租公司',partyId:'A',subjectType:'ENTERPRISE',creditCode:'original-code'},
  {role:'CUSTOMER',name:'承租人',partyId:'client',subjectType:'INDIVIDUAL',identityNumber:'ID',phone:'phone'}];
 const b02=fillAllocationDocument('BLIND_BOX_CROSS_ALLOCATION',blindBoxR4Texts.allocation.content,facts as never,'B02-number',parties);
 const b03=fillAllocationDocument('BLIND_BOX_CROSS_LESSOR',blindBoxR4Texts.crossLessor.content,facts as never,'B03-number',parties);
 for(const body of [b02,b03]){
  assert.doesNotMatch(body,/[【】]/);assert.match(body,/VIN-B/);assert.match(body,/乙出租公司/);
 }
 assert.match(b02,/customer-shown-time/);assert.match(b02,/insured-receipt-time/);assert.match(b02,/待实际办理/);
 assert.match(b03,/实收5000\.00元；可用余额4000\.00元/);
});

test('B02 signs with three parties for a single lessor. Cross-lessor B02 and B03 each require four',()=>{
 assert.deepEqual(allocationDocumentKinds('a','a'),['BLIND_BOX_ALLOCATION']);
 assert.deepEqual(allocationDocumentKinds('a','b'),['BLIND_BOX_CROSS_ALLOCATION','BLIND_BOX_CROSS_LESSOR']);
 for(const kind of allocationDocumentKinds('a','b')){
  assert.deepEqual(requiredSignerRoles(kind),['CUSTOMER','OWNER','ACTUAL_OWNER','PLATFORM']);
  assert.equal(allocationDocumentLabels[kind].role,kind==='BLIND_BOX_CROSS_LESSOR'?'crossLessor':'allocation');
 }
 assert.deepEqual(requiredSignerRoles('BLIND_BOX_ALLOCATION'),['CUSTOMER','OWNER','PLATFORM']);
 assert.deepEqual(requiredSignerRoles('VEHICLE_SWAP'),['CUSTOMER','OWNER','PLATFORM']);
});

test('cross-lessor owner must be an explicit signer, using their own verified representative; other owners have no access',async()=>{
 const seen:string[]=[];
 const ownerCheck=async (_tx:unknown,id:string,owner:string)=>{seen.push(id+'/'+owner);return {} as never;};
 const task={kind:'BLIND_BOX_CROSS_LESSOR',ownerId:'A',platformSubjectId:'P',parties:[{role:'ACTUAL_OWNER',subjectId:'B'}]};
 assert.equal((await electronicAccess({}, {kind:'OWNER',id:'rep',ownerId:'B'},task,false,ownerCheck)).role,'ACTUAL_OWNER');
 assert.deepEqual(seen,['rep/B']);
 await assert.rejects(electronicAccess({}, {kind:'OWNER',id:'rep',ownerId:'X'},task,false,ownerCheck));
 await assert.rejects(electronicAccess({}, {kind:'OWNER',id:'rep',ownerId:'B'},{...task,kind:'SUBSCRIPTION'},false,ownerCheck));
});
