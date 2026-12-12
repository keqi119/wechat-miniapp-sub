import test from 'node:test';
import assert from 'node:assert/strict';
import {offerReviewGaps,type Offer,type Product,type Document} from './luxury/models.ts';
const product:Product={id:'p-v1',productId:'p',version:1,name:'合成产品',businessKind:'LUXURY_MAINCAR',status:'PUBLISHED',publishedBy:'staff-a',publishedAt:'2026-11-26',monthlyFeeAmount:2450000,excessMileagePriceAmount:725,modelDefinitionIds:['m1'],vehicleIds:['c1']};
const offer:Offer={id:'o1',revision:1,version:1,title:'合成商品',description:'合成',status:'DRAFT',category:'BUSINESS',yearMin:2026,yearMax:2026,conditionStandard:'合成车况',productVersionId:product.id,canApply:false,modelDefinitionIds:['m1'],vehicleIds:['c1'],policyDraft:{quarterPolicyDocumentId:'quarter',scenePolicyDocumentId:'scene',specialRestrictions:'无',conditionLimits:{allowFireDamage:false,allowFloodDamage:false,allowStructuralDamage:false}}};
const docs:Document[]=[{id:'quarter',type:'usage-policy-luxury-maincar-quarter-v1',title:'季度里程',version:1,status:'PUBLISHED',confirmedBy:'reviewer',confirmedAt:'2026-11-26'},{id:'scene',type:'luxury-scene-policy-v1',title:'场景服务',version:1,status:'PUBLISHED',confirmedBy:'reviewer',confirmedAt:'2026-11-26'}];
test('complete published sources allow review while draft, missing and unconfirmed policy sources stay blocked',()=>{
 assert.deepEqual(offerReviewGaps(offer,product,docs),[]);
 for(const patch of [{status:'DRAFT'},{confirmedBy:null},{confirmedAt:null},{type:'usage-policy'}])assert.equal(offerReviewGaps(offer,product,[{...docs[0],...patch},docs[1]]).length,1);
 const missing=offerReviewGaps({...offer,policyDraft:{...offer.policyDraft,quarterPolicyDocumentId:undefined,scenePolicyDocumentId:undefined}},product,[]);
 assert.deepEqual(missing.map(row=>row.message),['季度里程政策尚未关联已批准并启用的版本','场景服务政策尚未关联已批准并启用的版本']);
 assert.ok(missing.every(row=>row.href==='#legal-documents'));
 assert.match(offerReviewGaps(offer,product,[])[0].message,/版本未找到/);
});
test('policy readiness never bypasses unpublished source product or missing fulfillment facts',()=>{
 assert.equal(offerReviewGaps(offer,{...product,status:'DRAFT'},docs).length,1);
 assert.equal(offerReviewGaps(offer,{...product,publishedBy:undefined},docs).length,1);
 assert.equal(offerReviewGaps({...offer,vehicleIds:[],policyDraft:{...offer.policyDraft,conditionLimits:undefined,specialRestrictions:''}},product,docs).length,3);
});
