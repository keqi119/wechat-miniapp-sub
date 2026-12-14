import test from 'node:test';
import {missingDocuments} from './private-documents';
import assert from 'node:assert/strict';
import {blindBoxR5Texts} from '../src/luxury-blindbox/draw-release';
import {flexRule} from '../src/luxury-blindbox/flex-policy';
import {drawNotice,requireDrawNotice} from '../src/luxury-blindbox/draw-notice';
import {blindBoxCatalogView} from '../src/luxury-blindbox/catalog';

test('new subscription requires exactly its own latest confirmed notice and the same customer',{skip:missingDocuments('drawFlex')},async()=>{
 const type=drawNotice(flexRule);
 assert.equal(type,'luxury-draw-application');
 assert.equal(drawNotice('BLIND_BOX_R4'),'luxury-application');
 const stored=[{documentId:'draw5',version:5}];
 let latest='draw5';
 const tx:any={
  legalDocument:{findFirst:async({where}:{where:{type:string}})=>({
   ...blindBoxR5Texts.notice,confirmedBy:'test',confirmedAt:new Date(1),publishedAt:new Date(2),
   id:where.type===type?latest:where.type,version:5,type:where.type,
  })},
  customerConsent:{count:async({where}:{where:{customerId:string}})=>where.customerId==='u'?1:0},
 };
 await requireDrawNotice(tx,'u',stored,flexRule);
 await assert.rejects(requireDrawNotice(tx,'other',stored,flexRule));
 await assert.rejects(requireDrawNotice(tx,'u',[{documentId:'luxury-application',version:5}],flexRule));
 latest='draw6';
 await assert.rejects(requireDrawNotice(tx,'u',stored,flexRule));
});
test('draw catalogue exposes all three effective terms only for the new package',()=>{
 const base={name:'demo',scope:[],poolMappings:[],designatedScope:[{year:2018,label:'车型',modelId:'internal-id'}],validityMonths:12,minimumMonths:3,minimumSegmentMonths:1};
 const view=blindBoxCatalogView('v5',{...base,ruleVersionId:flexRule} as any);
 assert.deepEqual(view.designatedModels,[{year:2018,label:'车型'}]);
 assert.equal(view.randomYearCount,0);
 assert.deepEqual(view.tiers?.map(t=>[t.subscriptionMonths,t.entitlementDays,t.validityMonths]),[[3,90,12],[6,180,12],[12,360,15]]);
 assert.equal('tiers' in blindBoxCatalogView('v4',{...base,ruleVersionId:'BLIND_BOX_R4'} as any),false);
});
