import test from 'node:test';
import assert from 'node:assert/strict';
import {navigationFor,routeAllowed,routeVisible,roleDetail} from './modules/navigation.ts';
import {presentationFor} from './navigation-group-model.ts';

const allowed=(role='ADMIN',grants=['*'])=>navigationFor(role).map(m=>({...m,views:m.views.filter(v=>routeVisible(v.key,role,grants))}));
test('产品中心只显示六个业务入口，三条订阅线分别保留产品和商品',()=>{
 const p=presentationFor(allowed(),'luxury-product-warehouse');
 const views=p.navigation.find(m=>m.key==='products')!.views;
 assert.ok(!p.navigation.some(m=>m.key==='goods'));
 assert.deepEqual(views.map(v=>v.label),['电车订阅','豪车主驾订阅','豪车抽卡订阅','豪车库存','附加产品','定价与文案']);
 const cases=[
  ['products','goods',['goods?record=g','products','product-warehouse?record=a','product-unclassified']],
  ['luxury-product-workbench','luxury-maincar-catalog',['luxury-product-workbench?record=v','luxury-product-warehouse','luxury-maincar-offers?record=o','luxury-maincar-catalog']],
  ['luxury-draw-workbench','luxury-draw-catalog',['luxury-draw-workbench','luxury-draw-catalog','luxury-product-workbench?line=blind-box','luxury-packages']],
 ] as const;
 for(const [entry,goods,links] of cases)for(const link of links){
  const view=presentationFor(allowed(),'#'+link);
  assert.equal(view.selectedRoute,entry,link);
  assert.deepEqual(view.tabs.map(x=>x.key),[entry,goods],link);
  assert.deepEqual(view.tabs.map(x=>x.label),['产品工作台','商品列表']);
 }
});
test('legacy favorites, only goods grants, inventory-only access and pricing grants never grant a sibling',()=>{
 const goods=allowed('OPERATIONS',['goods.read']);
 assert.equal(presentationFor(goods,'goods').selectedRoute,'goods');
 assert.equal(presentationFor(goods,'products').selectedRoute,'');
 assert.deepEqual(presentationFor(goods,'goods').tabs.map(t=>t.key),['goods']);
 assert.equal(presentationFor(goods,'luxury-product-workbench?line=blind-box').selectedRoute,'');
 for(const page of ['luxury-draw-catalog','luxury-maincar-catalog','luxury-draw-workbench']){
  assert.equal(routeAllowed(page,'OPERATIONS',['luxury.read']),true);
  assert.equal(routeAllowed(page,'FINANCE',['*']),false);
  assert.equal(routeAllowed(page,'OPERATIONS',['goods.read']),false);
 }
 const p=presentationFor(allowed('FINANCE',['pricing-reference.read']),'pricing-reference');
 assert.deepEqual(p.navigation.find(m=>m.key==='products')?.views.map(v=>v.label),['定价与文案']);
});
