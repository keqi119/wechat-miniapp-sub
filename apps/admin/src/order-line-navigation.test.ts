import {test} from 'node:test';
import assert from 'node:assert/strict';
import {navigationFor,routeAllowed} from './modules/navigation.ts';
import {presentationFor} from './navigation-group-model.ts';
import {listLocation,recordLocation,updateListLocation} from './process-navigation.ts';
const menu=(permissions=['*'],role='ADMIN')=>navigationFor(role).map(m=>({...m,views:m.views.filter(v=>routeAllowed(v.key,role,permissions))}));
const project=(href:string,permissions=['*'],role='ADMIN')=>presentationFor(menu(permissions,role),href);
const lines=(result:ReturnType<typeof project>)=>result.navigation.find(m=>m.key==='orders')?.views??[];
test('左侧按订阅线、右侧只按申请和正式订单。保留交接、服务与历史入口',()=>{
 const config=project('#orders?line=maincar');
 assert.deepEqual(lines(config).map(v=>v.label),['电车订阅','豪车主驾订阅','豪车抽卡订阅','车辆交接','客户服务']);
 for(const [i,application,order] of [[0,'applications?line=ev','orders?line=ev'],[1,'orders?line=maincar','orders?line=maincar&tab=orders'],[2,'luxury-applications?line=draw','orders?line=draw']] as const){
  for(const hash of [application,order]){
   const p=project('#'+hash);
   assert.equal(p.selectedRoute,lines(p)[i].key);
   assert.deepEqual(p.tabs.map(t=>t.label),['申请','正式订单']);
   assert.deepEqual(p.tabs.map(t=>t.key),[application,order]);
  }
 }
 assert.equal(project('#applications').selectedRoute,lines(config)[0].key);
 assert.equal(project('#luxury-maincar-requests?record=prior').selectedRoute,lines(config)[1].key);
 assert.deepEqual(project('#handover-tasks').tabs.map(p=>p.key),['handovers','handover-tasks']);
 assert.equal(project('#luxury-draw-workbench').label,'豪车抽卡订阅');
});
test('只授予订单读取时可查各产品线原有订单，不能进入申请受理或主驾审核',()=>{
 const reduced=project('#orders?line=draw',['orders.read']);
 assert.equal(lines(reduced).length,3);
 assert.deepEqual(reduced.tabs.map(t=>t.label),['正式订单']);
 assert.ok(lines(reduced).every(v=>v.key.startsWith('orders?')&&!v.key.endsWith('line=maincar')));
 assert.ok(!lines(project('#orders',['vehicles.read'])).length);
 assert.equal(project('#luxury-applications?line=draw',['luxury.read']).tabs[0].label,'申请');
});
test('商品线详情、筛选、分页及返回均保留原产品线，未知业务线不能伪造深链',()=>{
 for(const path of ['#orders?line=maincar&tab=orders','#orders?line=draw','#applications?line=ev']){
  const list=updateListLocation(path,{page:3,keyword:'488',status:'ACTIVE'});
  const record=recordLocation(list,'same-id','overview');
  assert.ok(record.includes('record=same-id'));assert.equal(listLocation(record),list);
  assert.ok(list.startsWith(path+'&keyword=488'));
 }
 for(const source of ['#orders?line=invalid','#orders?line=ev&line=draw','#customers?line=draw','#orders?line=draw&tab=orders'])
  assert.equal(recordLocation(source,'blocked'),source);
});

test('旧排期入口归属主驾，续期上下文保留原电车线索，历史入口不新增权限',()=>{
 const main=project('#luxury-scene-bookings?record=example');
 assert.equal(main.selectedRoute,lines(main)[1].key);
 const renewal=project('#order-renewals?record=example');
 assert.equal(renewal.selectedRoute,lines(renewal)[0].key);
 const limited=project('#orders?line=maincar&tab=orders',['orders.read']);
 assert.ok(limited.archives?.every(v=>v.key.startsWith('orders?')));
 const readOnly=project('#applications?line=ev',['applications.read']);
 assert.deepEqual(readOnly.tabs.map(t=>t.label),['申请']);
 assert.ok(!readOnly.archives?.some(v=>v.key.startsWith('orders')));
});
