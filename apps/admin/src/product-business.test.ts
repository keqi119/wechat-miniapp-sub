import test from 'node:test';
import assert from 'node:assert/strict';
import {productBusiness,productWarehouseQuery,requireProductBusiness} from './product-business.ts';

const product=(...kinds:(string|null|undefined)[])=>({id:'source',versions:kinds.map(businessKind=>({businessKind}))});

test('warehouse business requires every version to have the same known classification',()=>{
 assert.equal(productBusiness(product('STANDARD_SUBSCRIPTION','STANDARD_SUBSCRIPTION')),'STANDARD_SUBSCRIPTION');
 assert.equal(productBusiness(product('LUXURY_MAINCAR','LUXURY_MAINCAR')),'LUXURY');
 assert.equal(productBusiness(product('LUXURY_LEGACY')),'LUXURY');
 for(const row of [product(),product(null),product(undefined),product('UNKNOWN'),product('LUXURY_MAINCAR','LUXURY_LEGACY'),product('LUXURY_MAINCAR','STANDARD_SUBSCRIPTION'),product('STANDARD_SUBSCRIPTION',null)]){
  assert.equal(productBusiness(row),'UNCLASSIFIED');
 }
});

test('the standard editor rejects a luxury v1 source before it can be re-versioned',()=>{
 const source={id:'source',versions:[{businessKind:'LUXURY_MAINCAR',configurationVersion:1}]};
 assert.throws(()=>requireProductBusiness(source,'STANDARD_SUBSCRIPTION'));
 assert.equal(requireProductBusiness(source,'LUXURY'),source);
 assert.throws(()=>requireProductBusiness(product('STANDARD_SUBSCRIPTION',null),'STANDARD_SUBSCRIPTION'));
});

test('the warehouse query keeps business, status and keyword across pages',()=>{
 assert.equal(productWarehouseQuery('LUXURY',{page:3,keyword:'主驾',status:'DRAFT'}),'/admin/products?businessKind=LUXURY&page=3&pageSize=20&keyword=%E4%B8%BB%E9%A9%BE&latestStatus=DRAFT');
});
