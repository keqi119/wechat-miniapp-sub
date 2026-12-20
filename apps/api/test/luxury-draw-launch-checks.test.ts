import {test} from 'node:test';
import assert from 'node:assert/strict';
import {drawEntryGates,drawDraftSelection} from '../src/luxury-blindbox/package-readiness';

const config={name:'合成抽卡包',monthlyFen:100000,kilometersPerMonth:1200,poolMappings:[],designatedModelIds:[],
 documents:{return:'synthetic-picked'},ruleVersionId:'BLIND_BOX_FLEX_30D_V1' as const};
const models=Array.from({length:14},(_,i)=>({reference:i+1}));
test('saved pool and document selections reflect the current draft, not eligibility or document approval',()=>{
 const empty=drawDraftSelection({...config,documents:{}},models);
 assert.deepEqual(empty,{selectedYears:0,totalYears:14,selectedDocuments:0,requiredDocuments:8});
 const poolRows=[1,2,3,4].map(n=>({modelId:'model-'+n,year:2020+n,random:n!==3,designated:n===3}));
 const manual=drawDraftSelection({...config,poolRows},models);
 assert.deepEqual(manual,{selectedYears:4,totalYears:4,selectedDocuments:1,requiredDocuments:8});
 assert.deepEqual(drawDraftSelection({...config,poolRows:[...poolRows,{reference:3,year:2018,modelId:null,random:true,designated:false}]},models),
  {...manual,totalYears:5});
 assert.deepEqual(drawDraftSelection({...config,poolRows:[]},models),{...manual,selectedYears:0,totalYears:0});
 assert.deepEqual(drawDraftSelection({...config,poolMappings:[{reference:1,modelId:'model-1'},{reference:23,modelId:'other-pack'}]},models),
  {...manual,selectedYears:1,totalYears:14});
 assert.deepEqual(drawDraftSelection({...config,poolMappings:[{reference:1,modelId:'a'}],designatedModelIds:['a','b']},models),
  {...manual,selectedYears:2,totalYears:15});
});
test('catalog and transaction gates are separate, strictly boolean projections, with no defaults to open',()=>{
 assert.deepEqual(drawEntryGates({}),{catalog:false,transactions:false});
 assert.deepEqual(drawEntryGates({LUXURY_BLIND_BOX_CATALOG_ENABLED:'true',LUXURY_BLIND_BOX_TRANSACTIONS_ENABLED:'1'}),
  {catalog:true,transactions:false});
 assert.deepEqual(drawEntryGates({LUXURY_BLIND_BOX_CATALOG_ENABLED:'TRUE',LUXURY_BLIND_BOX_TRANSACTIONS_ENABLED:'true'}),
  {catalog:false,transactions:true});
});
