import {missingDocuments} from './private-documents';
import assert from 'node:assert/strict';
import {test} from 'node:test';
import {blindBoxR4Texts} from '../src/luxury-blindbox/r4-documents';
import {buildBlindBoxInitialQuote, assertBlindBoxCandidatePricing, blindBoxInitialBills} from '../src/luxury-blindbox/initial-policy';
import {canonicalHash} from '../src/customers/types';
import {blindBoxDocumentTypes, blindBoxLaunchPackage, buildBlindBoxPackagePublication, defaultBlindBoxPackageConfiguration} from '../src/luxury-blindbox/package-policy';
import type {BlindBoxReservation} from '../src/luxury-blindbox/reservations';

const missing=missingDocuments('blindbox','launch');
if(missing)test('R4 initial-policy suite (3 cases)',{skip:missing},()=>{});
else{
const now=new Date('2026-12-10T02:00:00Z');
const source=blindBoxLaunchPackage('BUSINESS');
const docs=Object.fromEntries(Object.keys(blindBoxDocumentTypes).map(role=>[role,role]));
const config={
 ...defaultBlindBoxPackageConfiguration('BUSINESS'),
 poolMappings:source.models.map(row=>({reference:row.reference,modelId:'model-'+row.reference})),
 documents:docs,
};
const {snapshot}=buildBlindBoxPackagePublication('BUSINESS',1,config,{
 models:source.models.map(row=>({id:'model-'+row.reference,brand:row.brand,name:row.label,modelYear:row.year})),
 vehicles:[],
 documents:Object.entries(blindBoxDocumentTypes).map(([id,type])=>({
  ...blindBoxR4Texts[id as keyof typeof blindBoxR4Texts],id,type,version:1,status:'PUBLISHED',
  confirmedBy:'staff',confirmedAt:now,publishedAt:now,
 })),
},now);
assert.ok(snapshot);
const owner={customerId:'c-1',appId:'luxury-1'};
const row:BlindBoxReservation={
 ...owner,id:'res-1',poolVersionId:'pool-1',packageHash:snapshot.snapshotHash,
 packageSnapshot:snapshot,ruleVersionId:snapshot.ruleVersionId,segmentMonths:2,
 startsAt:new Date('2026-12-31T16:00:00Z'),endsAt:new Date('2027-02-28T16:00:00Z'),
 expiresAt:new Date('2026-12-30T16:00:00Z'),idempotencyKey:'reservation-command',
 vehicleId:'fallback-secret',holdId:'hold-secret',requestHash:'request-secret',status:'HELD',
 revision:4,orderId:null,allocationId:null,
 supplySnapshot:{id:'fallback-secret',modelId:'supply-secret',agreementVersionId:'agreement-secret',agreementHash:'a'.repeat(64),lessorId:'owner-secret',lessorName:'lessor-secret'},
};
const disclosure={orderTerms:{customerAddress:'隔离地址',handoverLocation:'隔离交接点',platformContact:'隔离联系方式',payee:'隔离签约主体',collectionAgent:'无',refundPayer:'隔离签约主体',refundAgent:'无',channel:'合成渠道',authorityReference:'合成授权文件',totalMonths:4},lessorHash:'c'.repeat(64),partiesHash:'b'.repeat(64),lessorName:'Approved Lessor',platformName:'Approved Platform',sharingNotice:{id:'legal-notice',version:1,title:'Notice',content:'Approved information sharing notice.',contentHash:'a'.repeat(64)}};
const request={...owner,id:'req-1',poolVersionId:row.poolVersionId,packageHash:row.packageHash,segmentMonths:2};

test('quote freezes full window, package pricing and rules without exposing fallback supply',()=>{
 const quote=buildBlindBoxInitialQuote(request,row,now,disclosure);
 assert.equal(quote.startsAt,row.startsAt.toISOString());
 assert.equal(quote.endsAt,row.endsAt.toISOString());
 assert.equal(quote.expiresAt,row.expiresAt.toISOString());
 assert.equal(quote.minimumRentFen,source.monthlyFen*3);
 assert.equal(quote.segmentRentFen,source.monthlyFen*2);
 assert.equal(quote.totalFen,source.monthlyFen*4);
 assert.equal(quote.documents.subscription.id,'subscription');
 assert.equal(JSON.stringify(quote).includes('secret'),false);
 assert.deepEqual(blindBoxInitialBills(quote).map(bill=>[bill.type,bill.sequence,bill.amount,bill.status]),[
  ['DEPOSIT',0,source.monthlyFen*2,'DRAFT'],['SUBSCRIPTION',1,source.monthlyFen,'DRAFT'],['SUBSCRIPTION',2,source.monthlyFen,'DRAFT'],
 ]);
});

test('quote rejects a foreign, expired, changed, or already bound held window',()=>{
 for(const change of [
  {customerId:'other'},{appId:'other'},{poolVersionId:'other'},{packageHash:'a'.repeat(64)},
  {segmentMonths:3},{expiresAt:now},{orderId:'existing'},{status:'CANCELLED' as const},
 ]){
  assert.throws(()=>buildBlindBoxInitialQuote(request,{...row,...change},now,disclosure));
 }
});

test('risk candidate pricing rejects a changed package price or changed quote terms',()=>{
 const quote=buildBlindBoxInitialQuote(request,row,now,disclosure);
 const app={blindBoxPackageSnapshot:snapshot};
 const candidate={
  monthlyFeeAmount:quote.monthlyFen,depositAmount:quote.depositFen,months:quote.segmentMonths,
  mileagePerMonthKm:quote.kilometersPerMonth,excessMileagePriceAmount:quote.excessMileageFen,
  startDate:new Date('2027-01-01'),firstDueDate:new Date('2026-12-31'),
  commercialTerms:{blindBoxQuote:quote},commercialHash:canonicalHash(quote),
  contractMode:'ELECTRONIC',
 };
 assert.doesNotThrow(()=>assertBlindBoxCandidatePricing(app,candidate));
 assert.throws(()=>assertBlindBoxCandidatePricing(app,{...candidate,depositAmount:0}));
 const repriced={...quote,minimumRentFen:1};
 assert.throws(()=>assertBlindBoxCandidatePricing(app,{...candidate,commercialTerms:{blindBoxQuote:repriced},commercialHash:canonicalHash(repriced)}));
 assert.throws(()=>assertBlindBoxCandidatePricing(app,{
  ...candidate,commercialTerms:{blindBoxQuote:{...quote,totalFen:1}},
 }));
 assert.throws(()=>assertBlindBoxCandidatePricing(app,{
  ...candidate,firstDueDate:new Date('2026-12-26'),
 }));
});
}
