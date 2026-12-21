import test from 'node:test';
import assert from 'node:assert/strict';
import {missingDocuments} from './private-documents';
import {sample} from './direct-order-cases';
import {startDirect} from './direct-field-cases';
import {command} from './seven-module-journey-fixtures';

const opts={skip:process.env.NODE_ENV!=='test'||missingDocuments('maincar','maincarR7','maincarR8','orderNotice')};

test('直订交接 · 现场任务不再指向已确认单时，不能按旧单起租或重复计时',opts,async t=>sample(t,async(h,c,input)=>{
 await startDirect(t.mock.timers,h,c,input,{
  async beforeStart({id,root,customer,task,facts,completeUrl,actualAt}){
   const where={orderId:id};
   const setCurrent=(currentHandoverId:string|null)=>h.db.fieldHandoverTask.update({where:{id:task.id},data:{currentHandoverId}});
   const issued=command(facts.revision);
   await setCurrent(null);
   const result=await h.raw(completeUrl,issued);
   assert.equal(result.status,409,'脱离现场任务的交接单仍可起租');
   assert.equal(result.data.error.code,'MAINCAR_HANDOVER_CHANGED');
   assert.equal(await h.db.usageAccount.count({where}),0);
   assert.equal(await h.db.vehicleAssignment.count({where}),0);
   assert.equal((await h.db.mainCarCheckout.findUniqueOrThrow({where:{id}})).activatedAt,null);
   await setCurrent('unlinked');
   const blocked=await h.get(root);
   assert.equal(blocked.phase,'EXCEPTION');
   assert.match(blocked.issue,/交接单|现场任务/);
   assert.doesNotMatch(JSON.stringify(await h.get(customer,c)),/unlinked|taskId|assigneeId/);
   await setCurrent(facts.id);
   const raw=await h.db.handover.findUniqueOrThrow({where:{id:facts.id}});
   const online=raw.onlineConfirmation as any;
   await h.db.handover.update({where:{id:facts.id},data:{confirmedAt:new Date(+actualAt-1000)}});
   const backwards=await h.get(root);
   assert.equal(backwards.phase,'EXCEPTION');assert.match(backwards.issue,/确认时间/);
   await h.reject(completeUrl,command(facts.revision),h.maker,'MAINCAR_CONFIRMATION_TIME');
   await h.db.handover.update({where:{id:facts.id},data:{confirmedAt:raw.confirmedAt}});
   await h.db.handover.update({where:{id:facts.id},data:{onlineConfirmation:{...online,revision:raw.revision+1}}});
   const mismatch=await h.get(root);
   assert.equal(mismatch.phase,'EXCEPTION');assert.match(mismatch.issue,/确认|凭据/);
   assert.ok(!mismatch.delivery?.canStart);
   await h.reject(completeUrl,command(facts.revision),h.maker);
   await h.db.handover.update({where:{id:facts.id},data:{onlineConfirmation:online}});
   const ready=await h.get(root);
   assert.equal(ready.phase,'CONFIRM_START');
   assert.equal((await h.get('/admin/orders/desk/records?lookup='+id)).items[0].status,'CONFIRM_START');
   assert.equal(ready.delivery.canStart,true);
   assert.equal(ready.delivery.actualAt,actualAt.toISOString());
   const check=await h.db.handover.findUniqueOrThrow({where:{id:facts.id}});
   assert.equal(ready.delivery.customerConfirmedAt,check.confirmedAt!.toISOString());
   assert.notEqual(ready.delivery.customerConfirmedAt,ready.delivery.actualAt);
   assert.ok(!ready.confirmedAt);
   assert.ok(!(await h.get(customer,c)).delivery.canStart);
  }
 });
}));

test('直订交接 · 原单异议、现场修订、客户重新查阅并确认、运营起租均只认本版',opts,async t=>sample(t,async(h,c,input)=>{
 const {id}=await startDirect(t.mock.timers,h,c,input,{
  async revise({id,root,customer,task,field,fieldUrl,draft,publishedUrl,first}){
   const path='/customer/handovers/'+first.id;
   const object={...command(first.revision),manifestHash:first.manifestHash,readFileIds:[],fileIds:[],reason:'合成记录，请核对钥匙数量'};
   await h.db.fieldHandoverTask.update({where:{id:task.id},data:{currentHandoverId:null}});
   await h.reject(path+'/object',object,c,'MAINCAR_HANDOVER_CHANGED');
   await h.db.fieldHandoverTask.update({where:{id:task.id},data:{currentHandoverId:first.id}});
   const rejected=await h.post(path+'/object',object,c);
   assert.equal(rejected.status,'OBJECTION_SUBMITTED');
   assert.deepEqual(await h.post(path+'/object',object,c),rejected);
   await h.reject('/admin/handovers/'+first.id+'/complete',command(first.revision),h.maker);
   const original=await h.get(fieldUrl,field);
   assert.equal(original.canEdit,true);
   assert.equal(original.handover.responseReason,object.reason);
   for(const view of [await h.get(root),await h.get(customer,c)]){
    assert.equal(view.id,id);assert.equal(view.phase,'HANDOVER');
    assert.match(view.label,/异议/,'异议处理中不应显示普通待交车');
    assert.match(view.next,/修订|重新核对/);
    assert.ok(!view.delivery.canStart);assert.equal(view.delivery.revision,first.revision);
    assert.doesNotMatch(JSON.stringify(view),/合成记录，请核对钥匙数量/);
   }
   const fixed={...draft,accessories:'钥匙两把',resolutionNote:'现场与客户核对为两把'};
   const patch=await h.post(fieldUrl+'/draft',{version:original.version,draft:fixed},field);
   const pub={version:patch.version,checked:true,idempotencyKey:command().idempotencyKey};
   const fresh=(await h.post(publishedUrl,pub,field)).handover;
   assert.equal((await h.post(publishedUrl,pub,field)).handover.id,fresh.id);
   assert.equal(fresh.revision,first.revision+1);assert.notEqual(fresh.id,first.id);
   assert.equal((await h.get(path,c)).status,'SUPERSEDED');
   await h.reject('/admin/handovers/'+first.id+'/complete',command(first.revision),h.maker);
   await h.reject(path+'/confirm',{...object,...command(first.revision)},c);
   const current=await h.get(customer,c);
   assert.equal(current.phase,'CONFIRM_HANDOVER');assert.equal(current.delivery.handoverId,fresh.id);
   assert.equal((await h.get('/admin/orders/desk/records?lookup='+id)).items[0].status,'CONFIRM_HANDOVER');
   assert.equal(current.delivery.revision,fresh.revision);
   assert.match(current.next,/重新|修订/);
   assert.equal((await h.get(root)).delivery.taskId,task.id);
   assert.equal(await h.db.usageAccount.count({where:{orderId:id}}),0);
   return fresh;
  }
 });
 const versions=await h.db.handover.findMany({where:{orderId:id,type:'DELIVERY'},orderBy:{revision:'asc'}});
 assert.deepEqual(versions.map((r:any)=>r.status),['SUPERSEDED','COMPLETED']);
 assert.equal(versions[1].previousHandoverId,versions[0].id);
 const done=await h.get('/customer/luxury/maincar-orders/'+id,c);
 assert.equal(done.delivery.status,'COMPLETED');
 assert.equal(done.delivery.revision,versions[1].revision);
 assert.equal(done.delivery.customerConfirmedAt,versions[1].confirmedAt!.toISOString());
 assert.equal(done.activeSince,versions[1].actualAt!.toISOString());
 assert.equal(done.confirmedAt,versions[1].completedAt!.toISOString());
 assert.ok(!done.delivery.taskId&&!done.delivery.assignee);
 assert.ok(!done.delivery.canStart);
 assert.equal(await h.db.usageAccount.count({where:{orderId:id}}),1);
}));
