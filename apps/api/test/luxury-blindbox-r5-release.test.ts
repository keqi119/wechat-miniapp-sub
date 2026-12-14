import assert from 'node:assert/strict';
import {test} from 'node:test';
import {flexRule} from '../src/luxury-blindbox/flex-policy';
import {blindBoxR5Texts,drawRelease} from '../src/luxury-blindbox/draw-release';
import {blindBoxR4Texts} from '../src/luxury-blindbox/r4-documents';
import {fillBlindBoxSubscription} from '../src/luxury-blindbox/r4-order-terms';
import {blindBoxSubscriptionSections} from '../src/luxury-blindbox/initial-signing-source';
import {canonicalHash} from '../src/customers/types';
import {buildBlindBoxLaunchReview} from '../src/luxury-blindbox/launch';
import {buildBlindBoxPackagePublication,defaultBlindBoxPackageConfiguration,parseBlindBoxPackageSnapshot} from '../src/luxury-blindbox/package-policy';
import {hash} from '../src/common/data';
import {NINDA_PLATFORM_LEGAL_ENTITY} from '../src/common/platform-legal-entity';
import {buildElectronicPrintModel,type ElectronicPrintInput} from '../src/electronic-documents/print';

import {missingDocuments} from './private-documents';
const skip=missingDocuments('launch','blindbox','drawFlex');
const now=new Date('2027-02-01T10:00Z');
const pkg=skip?null:buildBlindBoxLaunchReview([])[0];
const models=[...(pkg?.models??[]).map(row=>({id:'m'+row.reference,brand:row.brand,name:row.label,modelYear:row.year})),
 {id:'other',brand:'宾利',name:'欧陆GT W12',modelYear:2018}];
const vehicles=[{id:'test-car',modelDefinitionId:'m4',status:'PUBLISHED',catalogPublished:true}];
function sample(){
 const release=drawRelease(flexRule);
 const documents=Object.entries(release.types).map(([role,type])=>({
  ...release.texts[role as keyof typeof release.types],id:role,type,version:1,status:'PUBLISHED',
  confirmedBy:'test',confirmedAt:now,publishedAt:now,
 }));
 const config={...defaultBlindBoxPackageConfiguration('PERFORMANCE'),ruleVersionId:flexRule,
  poolMappings:pkg!.models.map(m=>({reference:m.reference,modelId:'m'+m.reference})),
  designatedModelIds:['other'],documents:Object.fromEntries(documents.map(d=>[d.id,d.id]))};
 const publish=()=>buildBlindBoxPackagePublication('PERFORMANCE',2,config,{documents,vehicles,models},now);
 return {release,documents,config,publish};
}
test('R5 requires its own complete eight-document release and rejects a mixed freeze even with a new digest',{skip},()=>{
 const {release,documents,publish}=sample();
 const {snapshot,blockers}=publish();
 assert.deepEqual(blockers,[]);assert.ok(snapshot);
 assert.equal(snapshot.ruleVersionId,flexRule);
 assert.equal(blindBoxR5Texts.notice.code,'N01');
 assert.equal(release.texts.handoverRules.code,'B08');
 const {snapshotHash,...changed}=structuredClone(snapshot);
 const ref=changed.documents.handoverRules!;
 const {content,title}=blindBoxR4Texts.handoverRules;
 ref.contentHash=hash({type:ref.type,version:ref.version,title,content});
 assert.throws(()=>parseBlindBoxPackageSnapshot({...changed,snapshotHash:canonicalHash(changed)}));
 documents[0].content=blindBoxR4Texts.subscription.content;
 assert.equal(publish().snapshot,null);
 assert.throws(()=>drawRelease('FAKE'));
});
test('R5 B01 fills 38 fields without fabricating payment or physical handover and appends only R5 sections',{skip},()=>{
 const {snapshot}=sample().publish();
 assert.ok(snapshot);
 const {monthlyFen,depositFen}=snapshot;
 const t={customerAddress:'测试地址',handoverLocation:'交付地点',platformContact:'平台客服',payee:'收款人',collectionAgent:'无',refundPayer:'收款人',refundAgent:'无',channel:'测试渠道',authorityReference:'授权版本',totalMonths:12};
 const fields={terms:t,orderId:'syntheticID',ruleVersionId:flexRule,poolVersionId:'pool',packageName:snapshot.name,packageVersion:2,
  depositFen,segmentRentFen:monthlyFen,segmentMonths:12,kilometersPerMonth:1500,startsAt:'2027-02-02T00:00:00Z',expiresAt:now.toISOString(),ownerAddress:'地址',ownerContact:'电话'};
 const parties=[{role:'CUSTOMER',partyId:'c',subjectType:'INDIVIDUAL',name:'客户',identityNumber:'test-id',phone:'phone'},{role:'OWNER',partyId:'o',subjectType:'ENTERPRISE',name:'企业',creditCode:'test-credit'}];
 const body=blindBoxR5Texts.subscription.content;
 assert.equal(body.match(/【/g)?.length,38);
 const filled=fillBlindBoxSubscription(body,fields,'DOC',parties);
 assert.doesNotMatch(filled,/【|】|首段租金|生效后12个月/);
 for(const value of ['12个月档','360日','15个日历月','测试渠道','待收',((depositFen+monthlyFen)/100).toFixed(2)])assert.ok(filled.includes(value),value);
 for(const change of [{segmentMonths:6},{ruleVersionId:'BLIND_BOX_R4'},{segmentRentFen:monthlyFen*12}]){
  assert.throws(()=>fillBlindBoxSubscription(body,{...fields,...change},'DOC',parties));
 }
 assert.throws(()=>fillBlindBoxSubscription(blindBoxR4Texts.subscription.content,fields,'DOC',parties));
 const sections=JSON.stringify(blindBoxSubscriptionSections(snapshot,{...fields,endsAt:'2027-03-04T00:00:00Z'}));
 assert.doesNotMatch(sections,/首段月租|完整服务月|生效后 12 个月/);
 for(const value of ['15 个月','360 天','720 小时','已付'])assert.ok(sections.includes(value));
 const template={...sample().documents[0],confirmedAt:new Date(1),publishedAt:new Date(2)};
 const args:ElectronicPrintInput={
  kind:'SUBSCRIPTION',number:'DOC',version:1,businessHash:snapshot.snapshotHash,template,
  blindBoxTemplate:snapshot.documents.subscription,blindBoxPrintFacts:fields,variables:{},
  blindBoxBaseAttachments:{drawRules:snapshot.documents.drawRules!,handoverRules:snapshot.documents.handoverRules!},
  sections:JSON.parse(sections),
  parties:[
   {role:'CUSTOMER',partyId:'c',name:'隔离客户',subjectType:'INDIVIDUAL',identityNumber:'0'.repeat(18),phone:'000000'},
   {role:'OWNER',partyId:'o',name:'隔离企业',subjectType:'ENTERPRISE',creditCode:'X'.repeat(18)},
   {role:'PLATFORM',partyId:'p',name:NINDA_PLATFORM_LEGAL_ENTITY,subjectType:'ENTERPRISE',creditCode:'X'.repeat(18)},
  ],
 };
 const printed=buildElectronicPrintModel(args);
 assert.match(printed.body,/360日/);
 assert.throws(()=>buildElectronicPrintModel({...args,blindBoxPrintFacts:{...fields,ruleVersionId:'BLIND_BOX_R4'}}));
 assert.throws(()=>buildElectronicPrintModel({...args,blindBoxBaseAttachments:undefined}));
 assert.throws(()=>buildElectronicPrintModel({...args,blindBoxBaseAttachments:{...args.blindBoxBaseAttachments!,drawRules:snapshot.documents.designated}}));
});
