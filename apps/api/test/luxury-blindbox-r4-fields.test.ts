import {missingDocuments} from './private-documents';
import assert from 'node:assert/strict';
import {test} from 'node:test';
import {blindBoxR4Texts} from '../src/luxury-blindbox/r4-documents';
import {fillBlindBoxSubscription,parseBlindBoxR4Terms} from '../src/luxury-blindbox/r4-order-terms';

export const demoTerms={customerAddress:'验收联系地址',handoverLocation:'验收交付点',platformContact:'验收服务电话',payee:'验收出租方',collectionAgent:'无',refundPayer:'验收出租方',refundAgent:'无',channel:'验收渠道',authorityReference:'验收授权第1版',totalMonths:5};
const facts={terms:demoTerms,orderId:'O-1',ruleVersionId:'BLIND_BOX_R4',poolVersionId:'pool-4',packageName:'性能超跑',packageVersion:2,depositFen:7046800,segmentRentFen:3523400,segmentMonths:1,kilometersPerMonth:1500,startsAt:'2027-01-02T00:00:00.000Z',expiresAt:'2027-01-01T00:00:00.000Z',ownerAddress:'隔离地址',ownerContact:'隔离电话'};
const parties=[{role:'CUSTOMER',partyId:'c',subjectType:'INDIVIDUAL',name:'测试承租人',identityNumber:'synthetic-id',phone:'synthetic-phone'},{role:'OWNER',partyId:'o',subjectType:'ENTERPRISE',name:'测试出租方',creditCode:'synthetic-credit'}];
test('R4 execution schedule fills all nine approved rows from frozen terms, without claiming future events',{skip:missingDocuments('blindbox')},()=>{
 const body=fillBlindBoxSubscription(blindBoxR4Texts.subscription.content,facts,'C-1',parties);
 for(const required of ['O-1','C-1','验收交付点','验收渠道','synthetic-id','70468.00','35234.00','总可用5个月','三方','2027-01-02 08:00'])assert.ok(body.includes(required),required);
 assert.doesNotMatch(body,/【[^】]*】/);
});
test('R4 rejects missing transaction evidence and invalid duration',()=>{
 for(const terms of [{...demoTerms,payee:''},{...demoTerms,totalMonths:2},{...demoTerms,authorityReference:''}])assert.throws(()=>parseBlindBoxR4Terms(terms,1));
 assert.throws(()=>parseBlindBoxR4Terms(demoTerms,6));
});
test('R4 rejects substitution into unknown template rows',{skip:missingDocuments('blindbox')},()=>{
 const body=blindBoxR4Texts.subscription.content;
 assert.throws(()=>fillBlindBoxSubscription(body+'\n新增字段【】',facts,'C-1',parties));
});
