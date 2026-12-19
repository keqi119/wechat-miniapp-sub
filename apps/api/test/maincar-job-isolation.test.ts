import test from 'node:test';
import assert from 'node:assert/strict';
import {runMainCarJobs} from '../src/maincar-orders/jobs';
import {readOrder,listOrders} from '../src/maincar-orders/views';
import {expireOne,releasePending} from '../src/maincar-orders/reservations';

const scope={customerId:'buyer-a',appId:'luxury'};
const past=new Date('2026-01-01T00:00:00.000Z');
function checkout(id:string,expiresAt=past){
 return {id,customerId:'buyer-'+id,originAppId:'luxury',vehicleId:'vehicle-'+id,phase:'PENDING_REVIEW',expiresAt,
  applicationId:null,orderId:null,revision:1,monthlyFen:10000,depositFen:5000,vehicleSnapshot:{photos:[]},credit:{}};
}
function lab(opts:{bad?:'time'|'otherHold'|'db';assignments?:boolean}={}){
 const rows=[checkout('a'),checkout('b')];
 const attempts:string[]=[],released:string[]=[],expired:string[]=[],audited:string[]=[],stages:string[]=[];
 const matches=(r:any,w:any)=> (!w.phase||w.phase.in?.includes(r.phase)||r.phase===w.phase)&&(!w.customerId||w.customerId===r.customerId)&&
  (!w.originAppId||w.originAppId===r.originAppId)&&(!w.id||r.id===w.id||w.id.contains&&r.id.includes(w.id.contains));
 const tx:any={
  $queryRaw:async(_sql:unknown,id:string)=>{
   if(id.startsWith('dispatch-')){
    attempts.push(id);
    if(id==='dispatch-1')throw Error('synthetic transaction failure');
   }
  },
  mainCarCheckout:{
   findMany:async({where}:any)=>rows.filter(r=>matches(r,where)),
   count:async({where}:any)=>rows.filter(r=>matches(r,where)).length,
   findFirst:async({where}:any)=>rows.find(r=>matches(r,where)),
   update:async({where,data}:any)=>{
    const r=rows.find(v=>v.id===where.id)!;
    assert.equal(r.revision,where.revision);expired.push(r.id);
    return Object.assign(r,{...data,revision:r.revision+data.revision.increment});
   }
  },
  vehicleHold:{
   findUnique:async({where:{checkoutId:id}}:any)=>({id:'hold-'+id,vehicleId:'vehicle-'+id,status:'HELD',
    kind:'MAINCAR_CHECKOUT',expiresAt:id==='a'&&opts.bad==='time'?new Date(+past+1):past}),
   update:async({where}:any)=>{released.push(where.id);}
  },
  vehicle:{updateMany:async({where}:any)=>{
   if(where.id==='vehicle-a'&&opts.bad==='db')throw Error('synthetic database failure');
   assert.equal(where.reservedOrderId,null);assert.equal(where.holdId,'hold-'+where.id.slice(-1));
   return {count:where.id==='vehicle-a'&&opts.bad==='otherHold'?0:1};
  }},
  auditLog:{create:async({data}:any)=>{if(data.action==='EXPIRE')audited.push(data.resourceId);}},
  mainCarOrderJob:{
   findMany:async({where}:any)=>{
    stages.push(where.action);
    return opts.assignments&&where.action==='ARRANGE_DELIVERY'?[1,2].map(n=>({id:'task-'+n,checkoutId:'dispatch-'+n})):[];
   },
   findFirst:async()=>null
  },
  customer:{findUniqueOrThrow:async({where}:any)=>({id:where.id})}
 };
 const db={...tx,serial:async(fn:any)=>fn(tx)};
 return {rows,attempts,released,expired,audited,stages,db,tx};
}
async function drain(db:any){
 const flag=process.env.LUXURY_MAINCAR_TRANSACTIONS_ENABLED;
 try{
  process.env.LUXURY_MAINCAR_TRANSACTIONS_ENABLED='true';
  const signing={prepare:async()=>assert.fail('unexpected signing'),start:async()=>assert.fail('unexpected signing')};
  try{await runMainCarJobs(db,signing);}catch(e){return e;}
 }finally{
  if(flag===undefined)delete process.env.LUXURY_MAINCAR_TRANSACTIONS_ENABLED;
  else process.env.LUXURY_MAINCAR_TRANSACTIONS_ENABLED=flag;
 }
}
for(const bad of ['time','otherHold'] as const){
 test('主驾预留 · 单车预留不符只提示核对，不释放他单，其他客户可继续 '+bad,async()=>{
  const h=lab({bad});
  const detail=await readOrder(h.tx,'a',scope);
  assert.equal(detail.phase,'EXCEPTION');assert.match(detail.issue,/预留.*核对/);
  assert.doesNotMatch(detail.issue,/已释放|hold-a|vehicle-a/);
  await assert.rejects(readOrder(h.tx,'a',{...scope,customerId:'buyer-b'}),(e:any)=>e.getStatus()===404);
  const own=await listOrders(h.tx,{},scope);
  assert.equal(own.total,1);assert.equal(own.items[0].phase,'EXCEPTION');
  assert.equal(h.rows[1].phase,'PENDING_REVIEW');
  const staff=await listOrders(h.tx,{});
  assert.equal(staff.items[0].phase,'EXCEPTION');
  assert.match(staff.items[0].issue,/核对/);
  assert.equal(staff.items[1].phase,'EXPIRED');
  assert.deepEqual(h.released,['hold-b']);assert.deepEqual(h.expired,['b']);assert.deepEqual(h.audited,['b']);
  assert.equal(h.rows[0].phase,'PENDING_REVIEW');
  const strict=(e:any)=>e.getResponse().error.code==='MAINCAR_HOLD_MISMATCH';
  await assert.rejects(releasePending(h.tx,h.rows[0],new Date()),strict);
  await assert.rejects(expireOne(h.tx,h.rows[0]),strict);
 });
}
test('主驾任务 · 一笔过期预留事务失败时，其他预留和交付、签约检查照常进行并报告失败',async()=>{
 const h=lab({bad:'db'});
 const error=await drain(h.db);
 assert.ok(error);
 assert.deepEqual(h.expired,['b']);assert.deepEqual(h.audited,['b']);
 assert.deepEqual(h.stages,['ARRANGE_DELIVERY','START_SIGNATURE']);
 await assert.rejects(readOrder(h.tx,'a',scope),/synthetic database failure/);
});
test('主驾任务 · 一笔交付重试中断不影响下一笔和签约任务',async()=>{
 const h=lab({assignments:true});
 const error=await drain(h.db);
 assert.ok(error);
 assert.deepEqual(h.attempts,['dispatch-1','dispatch-2']);
 assert.deepEqual(h.stages,['ARRANGE_DELIVERY','START_SIGNATURE']);
});
test('主驾任务 · 单号核验不扩大至其他预留，不吞掉原有冲突',async()=>{
 const h=lab({bad:'time'});
 await assert.rejects(runMainCarJobs(h.db,undefined,{only:'a'}),(e:any)=>e.getResponse().error.code==='MAINCAR_HOLD_MISMATCH');
 assert.deepEqual(h.expired,[]);assert.deepEqual(h.released,[]);
});
test('主驾任务 · 全页异常不能长期挤占后面的预留单，游标仅用于定时轮询',async()=>{
 const h=lab({});
 const full=Array.from({length:30},(_,i)=>checkout('blocked-'+i));
 const actual=h.db.mainCarCheckout.findMany;
 const cursors={};
 h.db.mainCarCheckout.findMany=async(q:any)=>{
  if(!q.where.phase?.in)return actual(q);
  if(q.cursor){
   assert.equal(q.cursor.id,full.at(-1)!.id);assert.equal(q.skip,1);
   return [h.rows[1]];
  }
  return full;
 };
 const run=()=>runMainCarJobs(h.db,undefined,{cursors});
 await assert.rejects(run());
 assert.deepEqual(h.expired,[]);
 await run();
 assert.deepEqual(h.expired,['b']);
 assert.deepEqual(cursors,{});
});
test('主驾任务 · 任一队列查询异常仍核对其他独立业务，交易关闭时不尝试签署',async()=>{
 const h=lab({});
 const select=h.db.mainCarCheckout.findMany;
 h.db.mainCarCheckout.findMany=async(q:any)=>{
  if(q.where.phase?.in)throw Error('synthetic select failure');
  return select(q);
 };
 const flag=process.env.LUXURY_MAINCAR_TRANSACTIONS_ENABLED;
 try{
  process.env.LUXURY_MAINCAR_TRANSACTIONS_ENABLED='false';
  await assert.rejects(runMainCarJobs(h.db,{} as any));
  assert.deepEqual(h.stages,['ARRANGE_DELIVERY']);
 }finally{
  if(flag===undefined)delete process.env.LUXURY_MAINCAR_TRANSACTIONS_ENABLED;
  else process.env.LUXURY_MAINCAR_TRANSACTIONS_ENABLED=flag;
 }
});
test('主驾预留 · 详情按证据区分期限与实车占用，读取只核对请求范围',async()=>{
 const h=lab({bad:'time'});
 const search=await listOrders(h.tx,{q:'a'});
 assert.equal(search.total,1);
 assert.match(search.items[0].issue,/截止时间/);
 assert.deepEqual(h.released,[]);
 const another=lab({bad:'otherHold'});
 const detail=await readOrder(another.tx,'a');
 assert.match(detail.issue,/实车占用.*核对/);
 assert.doesNotMatch(detail.issue,/其他订单/);
 assert.deepEqual(another.released,[]);
});
test('主驾预留 · 已开始释放后的写入或审计失败须传出事务，不能伪装成展示提醒',async()=>{
 for(const step of ['vehicleHold','auditLog']){
  const {tx}=lab({});
  const fn=step==='auditLog'?'create':'update';
  tx[step][fn]=async()=>{throw Error('synthetic write');};
  await assert.rejects(readOrder(tx,'a',scope),/synthetic write/);
 }
});
test('主驾任务 · 一笔签约领取异常后仍进入下一笔，明细不写入公共错误',async()=>{
 const h=lab({});
 const claims:string[]=[];
 const read=h.db.mainCarOrderJob.findMany;
 h.db.mainCarOrderJob.findMany=async(q:any)=>q.where.action==='START_SIGNATURE'?
   ['first','second'].map(id=>({id,checkoutId:'lease-'+id})):read(q);
 const lock=h.tx.$queryRaw;
 h.tx.$queryRaw=async(sql:unknown,id:string)=>{
  if(id.startsWith('lease-')){claims.push(id);throw Error('private-source-error');}
  return lock(sql,id);
 };
 const error=await drain(h.db);
 assert.ok(error);assert.doesNotMatch(String(error),/private-source-error/);
 assert.deepEqual(claims,['lease-first','lease-second']);
});
