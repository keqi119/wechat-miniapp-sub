import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {JourneyHarness} from './seven-module-journey-fixtures';

test('订单管理按产品线隔离申请、订单、搜索、总数和分页，不按车辆名称猜测归属',{skip:process.env.NODE_ENV!=='test'},async()=>{
 const h=new JourneyHarness();
 try{
  await h.start();
  const key='Lines'+h.prefix;
  const customer=await h.db.customer.create({data:{name:key,mobile:randomUUID(),profile:{}}});
  const vehicle=await h.db.vehicle.create({data:{title:key,brand:'合成',model:'同款车',year:2026,city:'上海',mileageKm:1}});
  const plan=await h.db.subscriptionPlan.create({data:{vehicleId:vehicle.id,name:'同名',months:3,monthlyFeeAmount:100,
   mileagePerMonthKm:2000,excessMileagePriceAmount:100,energyDescription:'自付',benefits:[],conditions:''}});
  const cases=[['ev','STANDARD_SUBSCRIPTION'],['maincar','LUXURY_MAINCAR'],['draw','LUXURY_BLIND_BOX'],
   ['legacy','LUXURY_LEGACY'],['unclassified',null],['ev','STANDARD_SUBSCRIPTION']] as const;
  for(const [i,[line,businessKind]] of cases.entries()){
   const id=key+'-'+line+'-'+i;
   const common={customerId:customer.id,vehicleId:vehicle.id,businessKind};
   const app=await h.db.application.create({data:{...common,id:'A'+id,...(line==='draw'?{originAppId:'synthetic',blindBoxPackageSnapshot:{name:'合成'}}:{subscriptionPlanId:plan.id}),profile:{},consents:[],
    idempotencyKey:randomUUID(),requestHash:'synthetic'}});
   await h.db.order.create({data:{...common,id:'O'+id,applicationId:app.id,confirmedMileageKm:1,
    status:'ACTIVE',finalPlanSnapshot:{productSnapshot:{name:'合成'},months:3,monthlyFeeAmount:100}}});
  }
  for(const resource of ['applications','orders']){
   const base='/admin/'+resource+'?keyword='+key+'&pageSize=1';
   for(const line of new Set(cases.map(([name])=>name))){
    const url=base+'&line='+line,total=cases.filter(([l])=>l===line).length;
    const seen=new Set();
    for(let n=1;n<=total+1;n++){
     const list=await h.get(url+'&page='+n);
     assert.equal(list.total,total);
     assert.equal(list.items.length,n<=total?1:0);
     if(n<=total){
      assert.ok(list.items[0].id.includes('-'+line+'-'));
      seen.add(list.items[0].id);
     }
    }
    assert.equal(seen.size,total);
   }
   await h.reject(base+'&line=other',undefined,h.maker);
   await h.reject(base+'&line=ev&line=maincar',undefined,h.maker);
   assert.equal((await h.get(base)).total,cases.length,'旧接口仍可按统一条件核对');
  }
  const ev=await h.db.application.create({data:{customerId:customer.id,vehicleId:vehicle.id,subscriptionPlanId:plan.id,
   businessKind:'STANDARD_SUBSCRIPTION',profile:{},consents:[],idempotencyKey:randomUUID(),requestHash:'synthetic',status:'SUBMITTED'}});
  const base='/admin/applications?line=ev&keyword='+key+'&pageSize=1';
  const waiting=await h.get(base+'&queue=open');
  assert.equal(waiting.total,1,'待办不重复展示已建单申请');assert.equal(waiting.items[0].id,ev.id);
  await h.db.application.update({where:{id:ev.id},data:{status:'REJECTED'}});
  assert.equal((await h.get(base+'&queue=open')).total,0);
  assert.equal((await h.get(base+'&status=REJECTED')).total,1);
  await h.reject(base+'&status=REJECTED&queue=open',undefined,h.maker);
  assert.equal((await h.get('/admin/applications/A'+key+'-maincar-1')).businessKind,'LUXURY_MAINCAR','旧申请详情按真实业务线回显');
 }finally{await h.close();}
});

test('抽卡申请的待办范围在查询和总数统计时一致，已建单、拒绝与取消可在全部状态查看',async()=>{
 const {listInitialBlindBoxRequests}=await import('../src/luxury-blindbox/initial-service');
 const calls:any[]=[];const tx:any={luxuryBlindBoxRequest:{
   findMany:async(o:any)=>{calls.push(o.where);return [];},count:async(o:any)=>{calls.push(o.where);return 0;}}};
 await listInitialBlindBoxRequests(tx,{queue:'open'});
 assert.deepEqual(calls[0],calls[1]);assert.deepEqual(calls[0].status.in,['SUBMITTED','IN_REVIEW','NEEDS_INFO','QUOTED']);
 await assert.rejects(listInitialBlindBoxRequests(tx,{queue:'open',status:'CONFIRMED'}));
 await listInitialBlindBoxRequests(tx,{status:'CONFIRMED'});assert.equal(calls[2].status,'CONFIRMED');
 await listInitialBlindBoxRequests(tx,{});assert.ok(!calls[4].status);
});
