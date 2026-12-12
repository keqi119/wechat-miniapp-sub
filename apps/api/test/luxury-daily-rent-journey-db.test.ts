import {missingDocuments} from './private-documents';
import test from 'node:test';
import assert from 'node:assert/strict';
import {runScenarioJourney} from './luxury-scenario-fulfillment-fixture';

test('the V3 scene quote, signing archive and paid bill share the frozen daily-rent calculation',{skip:missingDocuments('maincar')||process.env.NODE_ENV!=='test'},async t=>{
 await runScenarioJourney(t,'END_SEGMENT',async({db,h,customer,booking,order,out,task})=>{
  const q=await db.delayQuote.findUniqueOrThrow({where:{id:out.activeQuoteId}});
  const b=await db.bill.findUniqueOrThrow({where:{scenarioQuoteId:q.id}});
  const version=await db.archiveVersion.findUniqueOrThrow({where:{id:task.archiveVersionId}});
  const target=await db.mainCarOfferVersion.findUniqueOrThrow({where:{id:q.snapshot.sceneOfferVersionId}});
  const expected={pricingRule:'SCENE_DAILY_RENT_V1',sceneDailyRentFen:230000,mainDailyCreditFen:149997,dailyUpgradeFen:80003,chargeDays:3,upgradeFen:240009,totalFen:320009};
  const view=await h.get('/customer/luxury/scenarios/'+booking.id,customer);
  assert.equal(view.documentRelease,'R4');
  assert.equal(version.scopeSnapshot.mainCarR4Form.kind,'SCENE');
  assert.equal(version.scopeSnapshot.mainCarR4Form.fields['每日补差P与正常补差'][0],'800.03');
  assert.equal(version.scopeSnapshot.mainCarR4Form.fields['合计与支付'][0],'3200.09');
  assert.equal(version.scopeSnapshot.mainCarR4Form.fields['场景车辆与保险'][4],'保险凭证-S');
  assert.equal(view.acceptedQuote.r4Disclosure.insuranceReference,'保险凭证-S');
  assert.equal(order.finalPlanSnapshot.commercialTerms.mainCarR4.insuranceReference,'保险凭证-M');
  assert.equal(version.scopeSnapshot.sceneAgreement.r4Disclosure.insuranceReference,'保险凭证-S');
  assert.equal(order.finalPlanSnapshot.mainCarSnapshot.documentRelease,'R4');
  assert.equal(Object.keys(order.finalPlanSnapshot.mainCarContractSource.documents).length,6);
  assert.equal(order.finalPlanSnapshot.mainCarContractSource.documents.M02.id,q.snapshot.template.documentId);
  assert.equal(order.finalPlanSnapshot.mainCarSnapshot.scenePolicy.pricingRule,expected.pricingRule);
  assert.equal(q.snapshot.sceneProductVersionId,target.productVersionId);
  assert.equal(q.snapshot.template.schema,'ELECTRONIC_LUXURY_SEGMENTED_SCENE_V3');
  assert.equal(version.scopeSnapshot.sceneAgreement.pricingSources.sceneProductVersionId,target.productVersionId);
  for(const [name,value] of Object.entries(expected)){
   assert.equal(q.snapshot.price[name],value,name);
   assert.equal(view.acceptedQuote.price[name],value,name);
   assert.equal(version.scopeSnapshot.sceneAgreement.price[name],value,name);
  }
  assert.equal(b.status,'PAID');
  assert.equal(b.amount,expected.totalFen);
 },'CUSTOMER_SCENE',false,3,true,false,{dailyRent:true});
});
