import assert from 'node:assert/strict';
import {test} from 'node:test';
import {deskAction,deskLocation,deskStage,deskTarget,deskQuery,defaults,readPage,type DeskRow} from './order-desk-model.ts';

const id='MC20261217AABBCC0011223344';
const row:DeskRow={number:id,source:'direct',line:'maincar',status:'PENDING_REVIEW',stage:'review',createdAt:'2026-12-18T02:00:00Z',orderId:null,applicationId:null,months:3,monthlyFeeAmount:3899900};
const op={role:'OPERATIONS',permissions:['*']};
test('各线入口通过可信编号回读，别名互斥，业务侧栏和返回上下文保留',()=>{
 for(const [hash,key] of [['#applications?record=old','old'],['#luxury-maincar-requests?record=prior','prior'],['#orders?line=maincar&order='+id,id],['#luxury-applications?line=draw&boxRequest=box','box'],['#orders?record=same&line=draw','same']]){
  assert.equal(deskLocation(hash)?.lookup,key);
 }
 for(const p of ['#orders?record=x&record=y','#orders?record=a&order=b','#orders?line=invalid','#orders?line=ev&line=draw','#orders?record=..%2Fbbb','#orders?line=maincar&order=bad','#orders?record=']){
  assert.ok(deskLocation(p)?.invalid,p);
 }
 const old='#orders?record=final&view=services&businessPanel=bookings&businessChild=book&returnTo=%23vehicles';
 const next=deskTarget({...row,orderId:id},old);
 const p=new URLSearchParams(next.split('?')[1]);
 assert.equal(p.get('view'),'services');assert.equal(p.get('record'),id);assert.equal(p.get('line'),'maincar');assert.equal(p.get('businessChild'),'book');
 assert.equal(p.get('returnTo'),'#vehicles');assert.equal(p.has('tab'),false);
 assert.equal(deskTarget({ ...row,source:'application',number:'old',line:'ev',applicationId:'old',orderId:'new'},'#applications?record=old'),'#orders?line=ev&record=new');
});
test('统一状态、各线下一步和操作权限相互独立',()=>{
 assert.deepEqual(Object.values(deskStage),['全部订单','待审核','待签约','待支付','待交付','履约中','待结算','已结束']);
 assert.equal(deskAction(row,op).label,'审核订单');
 assert.equal(deskAction(row,{role:'SUPPORT',permissions:['orders.read']}).label,'查看详情');
 assert.equal(deskAction({...row,status:'REJECTED',stage:'closed'},op).label,'查看详情');
 assert.equal(deskAction({...row,orderId:id,stage:'delivery',status:'PENDING_ASSIGNMENT'},op).label,'指派交接');
 assert.notEqual(deskAction({...row,orderId:id,stage:'delivery',status:'PENDING_ASSIGNMENT'},{role:'OPERATIONS',permissions:['orders.read','orders.write','luxury.read','luxury.write']}).label,'指派交接');
 assert.equal(deskAction({...row,orderId:id,stage:'pay',status:'PART_PAID'},op).label,'查看账单');
 assert.equal(deskAction({...row,orderId:id,stage:'sign',status:'SIGN_OWNER'},op).label,'查看签署进度');
 assert.equal(deskAction({...row,source:'draw',line:'draw',orderId:id,stage:'delivery',status:'DRAW'},op).label,'查看抽卡配车');
 assert.equal(deskAction({...row,source:'application',line:'ev',number:'old',applicationId:'old',status:'IN_REVIEW'},op).label,'处理申请');
});
test('日期、搜索和更多筛选共用一个查询。解析阶段数量、别名及行归属失败时拒绝显示',()=>{
 const q=new URLSearchParams(deskQuery('maincar',{...defaults,stage:'review',page:2,from:'2026-12-01',to:'2026-12-31',months:'3',keyword:' 88%_沪 ',source:'direct'}));
 assert.equal(q.get('keyword'),'88%_沪');assert.equal(q.get('to'),'2026-12-31');assert.equal(q.get('months'),'3');assert.equal(q.get('page'),'2');assert.equal(q.get('source'),'direct');
 const counts={all:1,review:1,sign:0,pay:0,delivery:0,active:0,settle:0,closed:0};
 const page={items:[row],page:1,pageSize:20,total:1,counts};
 assert.equal(readPage(page,{line:'maincar',stage:'review'}).items[0].number,id);
 assert.throws(()=>readPage(page,{lookup:'other'}));
 assert.throws(()=>readPage(page,{line:'draw'}));
 assert.throws(()=>readPage({...page,counts:{...counts,sign:1}},{line:'maincar'}));
 assert.throws(()=>readPage({...page,items:[row,row],total:2,counts:{...counts,all:2,review:2}},{line:'maincar'}));
});

test('抽卡、原主驾和历史套餐进入本单关联报价，保留信用与方案审核定位',()=>{
 for(const source of ['maincar','draw','legacy'] as const){
  const line=source;
  const quoted:DeskRow={...row,line,source,applicationId:'linked',number:'original'};
  for(const view of ['credit','risk','customer-profile','details','overview']){
   assert.equal(deskTarget(quoted,'#applications?record=linked&view='+view),'#orders?line='+line+'&record=original&view='+view);
  }
  assert.equal(deskTarget(quoted,'#applications?record=linked'),'#orders?line='+line+'&record=original&view=quote');
  assert.equal(deskTarget({...quoted,orderId:'order'},'#applications?record=linked&view=risk'),'#orders?line='+line+'&record=order');
 }
});
