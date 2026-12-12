import {missingDocuments} from './private-documents';
import assert from 'node:assert/strict';
import {existsSync} from 'node:fs';
import {test} from 'node:test';
import {blindBoxR4Texts} from '../src/luxury-blindbox/r4-documents';
import {assertBlindBoxSubscriptionArchive,blindBoxSubscriptionDocumentBody,blindBoxSubscriptionSections,currentBlindBoxSigningSource,frozenBlindBoxSigningSource} from '../src/luxury-blindbox/initial-signing-source';
import {blindBoxLaunchPackage,buildBlindBoxPackagePublication,defaultBlindBoxPackageConfiguration,blindBoxDocumentTypes} from '../src/luxury-blindbox/package-policy';
import {buildElectronicPrintModel} from '../src/electronic-documents/print';
import {NINDA_PLATFORM_LEGAL_ENTITY} from '../src/common/platform-legal-entity';
import {luxuryAppId} from '../src/business-scope/policy';
import {hash} from '../src/common/data';
import {canonicalHash} from '../src/customers/types';
import {lessorIdentityHash} from '../src/owner-signing/lessor';
import {blindBoxKind,blindBoxReservationOrderSource,type BlindBoxReservation} from '../src/luxury-blindbox/reservations';
import {electronicAccess} from '../src/electronic-documents/access';
import {buildBlindBoxInitialQuote} from '../src/luxury-blindbox/initial-policy';
import {prepareElectronicDocument} from '../src/electronic-documents/prepare';
import {signingParties} from './electronic-fixtures';

const missing=missingDocuments('blindbox','launch');
if(missing)test('R4 initial-signing suite (7 cases)',{skip:missing},()=>{});
else{
const now=new Date('2026-12-10T10:00:00Z');
const documents=Object.entries(blindBoxDocumentTypes).map(([role,type])=>({
 ...blindBoxR4Texts[role as keyof typeof blindBoxR4Texts],id:role,type,version:1,status:'PUBLISHED',
 confirmedBy:'synthetic-operator',confirmedAt:new Date('2026-12-09T09:00:00Z'),publishedAt:new Date('2026-12-09T10:00:00Z'),
}));
const [document]=documents;
const models=blindBoxLaunchPackage('PERFORMANCE').models.map(row=>({
 id:'model-'+row.reference,brand:row.brand,name:row.label,modelYear:row.year,
}));
const {snapshot}=buildBlindBoxPackagePublication('PERFORMANCE',1,{
 ...defaultBlindBoxPackageConfiguration('PERFORMANCE'),
 poolMappings:models.map((model,index)=>({modelId:model.id,reference:blindBoxLaunchPackage('PERFORMANCE').models[index].reference})),
 documents:Object.fromEntries(documents.map(row=>[row.id,row.id])),
},{models,documents,vehicles:[]},now);
assert.ok(snapshot);
const template=snapshot.documents.subscription;
const window={startsAt:'2026-12-15T02:30:00.000Z',endsAt:'2027-02-15T02:30:00.000Z',segmentMonths:2};
const {segmentMonths,startsAt,endsAt}=window;
const expiresAt='2026-12-14T02:30:00.000Z';
const supplier={id:'internal-fallback',modelId:'model-7',agreementVersionId:'agreement-1',agreementHash:'a'.repeat(64),lessorId:'lessor-a',lessorName:'隔离签约主体'};
const reservation:BlindBoxReservation={
 id:'reservation-a',revision:2,orderId:'order-a',allocationId:null,holdId:'hold-a',status:'HELD',customerId:'customer-a',appId:luxuryAppId,
 packageHash:snapshot.snapshotHash,packageSnapshot:snapshot,poolVersionId:'pool-a',ruleVersionId:snapshot.ruleVersionId,supplySnapshot:supplier,
 vehicleId:supplier.id,idempotencyKey:'reserve-order-a',requestHash:'b'.repeat(64),segmentMonths,
 startsAt:new Date(startsAt),endsAt:new Date(endsAt),expiresAt:new Date(expiresAt),
};
const parties=[
 {role:'CUSTOMER',partyId:'customer-a',subjectType:'INDIVIDUAL',name:'隔离客户'},
 {role:'OWNER',partyId:supplier.lessorId,subjectType:'ENTERPRISE',name:supplier.lessorName},
 {role:'PLATFORM',partyId:'platform-a',subjectType:'ENTERPRISE',name:NINDA_PLATFORM_LEGAL_ENTITY},
];
const lessor={
 mode:'SIMPLE_AGREEMENT',executionMode:'ELECTRONIC',vehicleId:supplier.id,agreementVersionId:supplier.agreementVersionId,agreementHash:supplier.agreementHash,
 ownerId:supplier.lessorId,name:supplier.lessorName,subjectType:'ENTERPRISE',templateId:template.id,templateVersion:template.version,
 address:'隔离地址',phone:'隔离电话',templateHash:hash(document.content),sharingNotice:{id:'notice-a',version:1,title:'资料告知',content:'隔离测试告知',contentHash:hash('隔离测试告知')},
};
const quote=buildBlindBoxInitialQuote({...reservation,id:'request-a'},{...reservation,orderId:null,revision:1},now,{
 lessorName:supplier.lessorName,platformName:NINDA_PLATFORM_LEGAL_ENTITY,lessorHash:canonicalHash(lessor),partiesHash:canonicalHash(parties),
 sharingNotice:lessor.sharingNotice,orderTerms:{customerAddress:'隔离地址',handoverLocation:'隔离交接点',platformContact:'隔离联系方式',payee:'隔离签约主体',collectionAgent:'无',refundPayer:'隔离签约主体',refundAgent:'无',channel:'合成渠道',authorityReference:'合成授权文件',totalMonths:4},
});
const plan={
 commercialHash:canonicalHash(quote),blindBoxQuote:quote,blindBoxReservation:blindBoxReservationOrderSource(reservation),blindBoxPackageSnapshot:snapshot,
 partiesSnapshot:parties,lessorSnapshot:lessor,monthlyFeeAmount:snapshot.monthlyFen,depositAmount:snapshot.depositFen,months:segmentMonths,
 mileagePerMonthKm:snapshot.kilometersPerMonth,excessMileagePriceAmount:snapshot.excessMileageFen,
 ownerDataConsent:{ownerId:supplier.lessorId,customerId:reservation.customerId,acceptedAt:now.toISOString(),lessorHash:lessorIdentityHash(lessor),notice:lessor.sharingNotice},
};
const order={
 id:'order-a',applicationId:'application-a',customerId:reservation.customerId,originAppId:luxuryAppId,contractMode:'ELECTRONIC',businessKind:blindBoxKind,vehicleId:supplier.id,finalPlanSnapshot:plan,
};

test('same-app bound reservation and complete frozen parties and consent are required to resolve a signing source',()=>{
 const source=frozenBlindBoxSigningSource(order,reservation);
 assert.equal(source.template.id,template.id);
 assert.equal(source.lessorHash,quote.lessorHash);
 assert.throws(()=>frozenBlindBoxSigningSource({...order,originAppId:'other-app'},reservation));
 assert.throws(()=>frozenBlindBoxSigningSource(order,{...reservation,orderId:'other-order'}));
 assert.throws(()=>frozenBlindBoxSigningSource({...order,finalPlanSnapshot:{...plan,monthlyFeeAmount:100}},reservation));
 assert.throws(()=>frozenBlindBoxSigningSource({...order,finalPlanSnapshot:{...plan,ownerDataConsent:null}},reservation));
 const changed=parties.map(p=>p.role==='OWNER'?{...p,partyId:'another-lessor'}:p);
 assert.throws(()=>frozenBlindBoxSigningSource({...order,finalPlanSnapshot:{...plan,partiesSnapshot:changed}},reservation));
});

test('live sign preparation rejects expiry, reservation revision change and an invalid hold before reading a template',async()=>{
 const requested={...order,status:'AWAITING_SIGNATURE'};
 for(const [revision,at] of [[2,new Date(expiresAt)],[3,now]] as const){
  const tx={
   $queryRaw:async()=>{},
   luxuryBlindBoxReservation:{findFirst:async({where}:any)=>{
    assert.deepEqual(where,{id:reservation.id,customerId:reservation.customerId,appId:luxuryAppId});
    return {...reservation,revision};
   }},
  };
  await assert.rejects(currentBlindBoxSigningSource(tx,requested,at),(error:any)=>error.getResponse().error.code==='BLIND_BOX_RESERVATION_CLOSED');
 }
 const tx={
  $queryRaw:async()=>{},
  luxuryBlindBoxReservation:{findFirst:async()=>reservation},
  order:{findFirst:async()=>order},
  vehicleHold:{findFirst:async()=>null},
 };
 await assert.rejects(currentBlindBoxSigningSource(tx,requested,now),(error:any)=>error.getResponse().error.code==='BLIND_BOX_HOLD_CHANGED');
});

test('customer electronic document access is limited to the same-app customer',async()=>{
 const actor={kind:'CUSTOMER' as const,id:reservation.customerId,appId:luxuryAppId};
 const task={customerId:reservation.customerId,snapshot:{context:{blindBoxSubscription:true}},parties:[{role:'CUSTOMER',subjectId:reservation.customerId}]};
 assert.deepEqual(await electronicAccess(null,actor,task),{role:'CUSTOMER'});
 await assert.rejects(electronicAccess(null,{...actor,appId:'other-app'},task),(error:any)=>error.getStatus()===404);
 await assert.rejects(electronicAccess(null,{...actor,id:'other-customer'},task),(error:any)=>error.getStatus()===404);
});

test('an archive can only match the dedicated exact template, source scope and parties',()=>{
 const source=frozenBlindBoxSigningSource(order,reservation);
 const context={signaturePolicy:'MANUAL_ONLY',kind:'SUBSCRIPTION',orderId:order.id,platformSubjectId:'platform-a',cooperationVersionId:supplier.agreementVersionId,vehicleIds:[]};
 const version={templateId:template.id,templateVersion:template.version,businessSnapshotHash:plan.commercialHash,partiesSnapshot:parties,scopeSnapshot:{
  sourceKind:'BLIND_BOX_SUBSCRIPTION',blindBoxSubscription:source,lessorHash:source.lessorHash,templateHash:lessor.templateHash,electronicContext:{...context,blindBoxSubscription:true},
 }};
 const contract={orderId:order.id,customerId:order.customerId,executionMode:'ELECTRONIC',kind:'SUBSCRIPTION',documentId:template.id,templateVersion:template.version,documentHash:plan.commercialHash};
 assert.doesNotThrow(()=>assertBlindBoxSubscriptionArchive(order,source,version,contract));
 assert.throws(()=>assertBlindBoxSubscriptionArchive(order,source,{...version,templateId:'substituted-template'},contract));
 assert.throws(()=>assertBlindBoxSubscriptionArchive(order,source,{...version,partiesSnapshot:parties.slice(1)},contract));
 assert.throws(()=>assertBlindBoxSubscriptionArchive(order,source,{...version,scopeSnapshot:{...version.scopeSnapshot,vehicleFacts:[{vin:'private VIN'}]}},contract));
 assert.throws(()=>assertBlindBoxSubscriptionArchive(order,source,version,{...contract,customerId:'other-customer'}));
});

test('dedicated subscription正文 requires exact approved type, version, title, content, and activation times',()=>{
 assert.equal(blindBoxSubscriptionDocumentBody(document,template,now),document.content);
 assert.equal(blindBoxSubscriptionDocumentBody({...document,status:'RETIRED'},template,now),document.content);
 const changed=(error:any)=>error.getResponse().error.code==='BLIND_BOX_SUBSCRIPTION_TEMPLATE_CHANGED';
 assert.throws(()=>blindBoxSubscriptionDocumentBody({...document,title:'不同文书'},template,now),changed);
 assert.throws(()=>blindBoxSubscriptionDocumentBody({...document,status:'DRAFT'},template,now),changed);
 assert.throws(()=>blindBoxSubscriptionDocumentBody({...document,content:'内容被改写'},template,now),changed);
 assert.throws(()=>blindBoxSubscriptionDocumentBody(documents[1],template,now),changed);
 assert.throws(()=>blindBoxSubscriptionDocumentBody({...document,publishedAt:new Date('2026-12-11')},template,now),changed);
});

test('subscription disclosure renders frozen prices, the grouped pool and handover window without fallback data',()=>{
 const sections=blindBoxSubscriptionSections(snapshot,window);
 const source=frozenBlindBoxSigningSource(order,reservation);
 const model=buildElectronicPrintModel({
  kind:'SUBSCRIPTION',number:'ND-S-synthetic',version:1,businessHash:snapshot.snapshotHash,
  template:document,blindBoxTemplate:template,blindBoxPrintFacts:source.printFacts,blindBoxBaseAttachments:source.baseAttachments,sections,variables:{},
  parties:[
   {role:'CUSTOMER',partyId:'customer-a',name:'隔离客户',subjectType:'INDIVIDUAL',identityNumber:'11010519491231002X',phone:'13000000000'},
   {role:'OWNER',partyId:'subscription-principal',name:'隔离签约主体',subjectType:'ENTERPRISE',creditCode:'91310000123456789X'},
   {role:'PLATFORM',partyId:'platform',name:NINDA_PLATFORM_LEGAL_ENTITY,subjectType:'ENTERPRISE',creditCode:'91310000123456789X'},
  ],
 });
 const disclosure=JSON.stringify(model.sections);
 for(const text of [(blindBoxLaunchPackage('PERFORMANCE').monthlyFen*1/100).toFixed(2),(blindBoxLaunchPackage('PERFORMANCE').monthlyFen*2/100).toFixed(2),(blindBoxLaunchPackage('PERFORMANCE').monthlyFen*3/100).toFixed(2),(blindBoxLaunchPackage('PERFORMANCE').monthlyFen*2/100).toFixed(2),'1500 公里','兰博基尼 Urus','2018、2021、2022','稀缺','2026-12-15 10:30','实际出租方','开盒'])assert.ok(disclosure.includes(text),text);
 assert.doesNotMatch(disclosure,/车牌|VIN|model-7|订车保底方/);
 assert.equal(model.signers.find(party=>party.role==='OWNER')?.label,'订阅出租方');
});

const font=process.env.CONTRACT_CJK_FONT_PATH??'C:/Windows/Fonts/simhei.ttf';
test('dedicated preparation creates a protected PDF and a manual three-party signing task',{skip:!existsSync(font)},async()=>{
 const source=frozenBlindBoxSigningSource(order,reservation);
 const context={signaturePolicy:'MANUAL_ONLY' as const,kind:'SUBSCRIPTION' as const,orderId:order.id,platformSubjectId:'platform-a',
  cooperationVersionId:supplier.agreementVersionId,vehicleIds:[],blindBoxSubscription:true as const};
 const bound={id:'contract-a',orderId:order.id,customerId:order.customerId,executionMode:'ELECTRONIC',kind:'SUBSCRIPTION',documentHash:plan.commercialHash};
 const sourceFile={id:'source-pdf',customerId:order.customerId,mimeType:'application/pdf',sha256:'6'.repeat(64),size:2048};
 let archive:any,version:any,task:any,contract:any;
 const tx={
  $executeRaw:async()=>{},$queryRaw:async()=>{},
  adminUser:{findUnique:async()=>({id:'operator-a',role:'ADMIN',active:true})},
  archiveCommand:{findUnique:async()=>null,create:async()=>{}},
  auditLog:{create:async()=>{}},
  documentArchive:{findUnique:async()=>null,create:async({data}:any)=>archive={...data,id:'archive-a'}},
  archiveVersion:{
   findFirst:async()=>null,findUnique:async()=>({...version,archive}),
   create:async({data}:any)=>version={...data,id:'version-a',status:'DRAFT'},
   update:async({data}:any)=>version={...version,...data},
  },
  legalDocument:{findUnique:async({where}:any)=>{assert.equal(where.id,template.id);return document;}},
  storedFile:{findUnique:async()=>sourceFile},
  electronicSigningTask:{findFirst:async()=>null,findUnique:async()=>null,create:async({data}:any)=>task={...data,id:'task-a'}},
  contract:{update:async({data}:any)=>contract={...bound,...data},findUnique:async()=>({...contract,order})},
 };
 const writer={persistPdf:async(bytes:Buffer,metadata:any)=>{
  assert.equal(bytes.subarray(0,5).toString(),'%PDF-');
  assert.equal(metadata.customerId,order.customerId);
  return sourceFile;
 }};
 const result=await prepareElectronicDocument(tx,{kind:'SUBSCRIPTION',resourceId:order.id,revision:0,idempotencyKey:'prepare-blindbox-synthetic'},'operator-a',writer as any,{
  fontPath:font,
  resolveContext:async()=>({
   kind:'SUBSCRIPTION',archiveKind:'RENTAL',subjectType:'ORDER',subjectId:order.id,orderId:order.id,customerId:order.customerId,
   ownerId:lessor.ownerId,revision:0,contract:bound,businessHash:plan.commercialHash,parties,context,
   scope:{sourceKind:'BLIND_BOX_SUBSCRIPTION',blindBoxSubscription:source,lessorHash:source.lessorHash},
   sections:blindBoxSubscriptionSections(snapshot,source),variables:{},templateId:template.id,templateHash:source.templateHash,
  }),
  resolveParties:async()=>signingParties().map(p=>({
   ...p,subjectId:parties.find(party=>party.role===p.role)!.partyId,
   certificate:{...p.certificate,validFrom:new Date(Date.now()-60_000).toISOString(),validUntil:new Date(Date.now()+60_000).toISOString(),checkedAt:new Date().toISOString()},
  })),
  printParties:async(_tx,frozen)=>frozen.map(party=>({
   ...party,...(party.role==='CUSTOMER'?{identityNumber:'11010519491231002X',phone:'13000000000'}:{creditCode:'91310000123456789X'}),
  })),
 });
 assert.deepEqual(result,{archiveVersionId:'version-a',taskId:'task-a'});
 assert.equal(contract.documentId,template.id);
 assert.equal(archive.ownerId,lessor.ownerId);
 assert.deepEqual(task.parties.create.map((party:any)=>[party.role,party.mode]),[['CUSTOMER','MANUAL'],['OWNER','MANUAL'],['PLATFORM','MANUAL']]);
 assert.deepEqual(Object.keys(version.scopeSnapshot.electronicDocument.positions),['CUSTOMER','OWNER','PLATFORM']);
 assert.doesNotMatch(JSON.stringify(version.scopeSnapshot),/internal-fallback|vehicleFacts|v31Sources/);
});
}
