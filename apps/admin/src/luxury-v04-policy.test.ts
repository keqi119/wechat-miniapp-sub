import test from 'node:test';
import assert from 'node:assert/strict';
import {approvedPolicy,modelSceneDailyRent,draftPolicyPair} from './luxury/models.ts';

test('new and upgraded daily pricing always require approved v3 mileage without overwriting existing terms',()=>{
 const doc=(id:string,type:string)=>({id,type,title:id,status:'PUBLISHED',version:1,confirmedBy:'reviewer',confirmedAt:'2026-12-12'});
 const scene=doc('new','luxury-scene-policy-v3'),mileage=doc('newMileage','usage-policy-luxury-maincar-monthly-v3');
 const legacy=[doc('old','luxury-scene-policy-v2'),doc('oldMileage','usage-policy-luxury-maincar-monthly-v2')];
 const docs=[...legacy,scene,mileage];
 assert.deepEqual(draftPolicyPair(docs),{scene:'new',monthly:'newMileage'});
 assert.deepEqual(draftPolicyPair(docs,{scenePolicyDocumentId:'old',monthlyPolicyDocumentId:'oldMileage'}),{scene:'old',monthly:'oldMileage'});
 assert.deepEqual(draftPolicyPair([...legacy,scene,{...mileage,status:'DRAFT'}]),{scene:'new',monthly:''});
 assert.deepEqual(draftPolicyPair(legacy,undefined,true),{scene:'',monthly:''});
 assert.deepEqual(draftPolicyPair(legacy),{scene:'old',monthly:'oldMileage'});
 assert.deepEqual(draftPolicyPair(docs,{scenePolicyDocumentId:'old',monthlyPolicyDocumentId:'oldMileage'},true),{scene:'new',monthly:'newMileage'});
});

test('new main-car drafts select only current monthly and scene policies; earlier sources remain distinct',()=>{
 const base={status:'PUBLISHED',version:1,confirmedBy:'reviewer',confirmedAt:'2026-12-03'};
 assert.equal(approvedPolicy({...base,type:'usage-policy-luxury-maincar-monthly-v2'},'monthly',true),true);
 assert.equal(approvedPolicy({...base,type:'luxury-scene-policy-v2'},'scene',true),true);
 assert.equal(approvedPolicy({...base,type:'luxury-scene-policy-v1'},'scene',true),false);
 assert.equal(approvedPolicy({...base,type:'usage-policy-luxury-maincar-monthly-v1'},'monthly',true),false);
 assert.equal(approvedPolicy({...base,type:'luxury-scene-policy-v1'},'scene'),true);
 assert.equal(approvedPolicy({...base,type:'luxury-scene-policy-v2'},'scene'),false);
});

test('daily-rent policy appears only for current main-car products and must be approved',()=>{
 const policy={type:'luxury-scene-policy-v3',status:'PUBLISHED',version:1,confirmedBy:'reviewer',confirmedAt:'2026-12-10'};
 assert.equal(approvedPolicy(policy,'scene',true),true);
 assert.equal(approvedPolicy(policy,'scene'),false);
 assert.equal(approvedPolicy(policy,'monthly',true),false);
 assert.equal(approvedPolicy({...policy,status:'DRAFT'},'scene',true),false);
});

test('model day price moves to the next hundred yuan at one fen over a boundary',()=>{
 assert.equal(modelSceneDailyRent(4000000),200000);
 assert.equal(modelSceneDailyRent(4000001),210000);
 assert.equal(modelSceneDailyRent(6000000),300000);
 assert.equal(modelSceneDailyRent(0),undefined);
});
