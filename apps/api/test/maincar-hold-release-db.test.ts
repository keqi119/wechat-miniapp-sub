import test from 'node:test';
import assert from 'node:assert/strict';
import {JourneyHarness,command} from './seven-module-journey-fixtures';
import {mainCarCustomer,mainCarSources,appId} from './maincar-request-fixture';

test('审核拒绝已分配首车的主驾申请时释放准确预留，保留审计历史',{skip:process.env.NODE_ENV!=='test'},async()=>{
 const h=new JourneyHarness(),prior=process.env.WECHAT_ADDITIONAL_MINIPROGRAMS_JSON,priorApp=process.env.WECHAT_MINIPROGRAM_APP_ID;
 try{
  process.env.WECHAT_MINIPROGRAM_APP_ID='test-legacy';process.env.WECHAT_ADDITIONAL_MINIPROGRAMS_JSON=JSON.stringify([{appId,secret:'test-only'}]);await h.start();
  const {vehicle,plan,offer}=await mainCarSources(h),customer=await mainCarCustomer(h,'release');
  const draft=await h.post('/admin/luxury/maincar-offers',{...command(),...offer});
  const live=await h.post('/admin/luxury/maincar-offers/'+draft.id+'/publish',command(),h.reviewer);
  const request=await h.post('/customer/luxury/maincar-requests',{...command(),offerVersionId:live.id,requestedStartDate:new Date(Date.now()+864000000).toISOString().slice(0,10),consents:[{documentId:h.docs['luxury-application'].id,version:h.docs['luxury-application'].version}]},customer);
  await h.post('/admin/luxury/maincar-requests/'+request.id+'/review',{...command(),decision:'IN_REVIEW',note:'核验'});
  const allocated=await h.post('/admin/luxury/maincar-requests/'+request.id+'/confirm-first-vehicle',{...command(1),vehicleId:vehicle.id,vehicleRevision:vehicle.revision,subscriptionPlanId:plan.id});
  const hold=await h.db.vehicleHold.findUniqueOrThrow({where:{applicationId:allocated.applicationId}});
  await h.post('/admin/applications/'+allocated.applicationId+'/review',{decision:'REJECTED',note:'客户资格未通过'});
  assert.equal((await h.db.vehicle.findUniqueOrThrow({where:{id:vehicle.id}})).holdId,null);
  assert.equal((await h.db.vehicleHold.findUniqueOrThrow({where:{id:hold.id}})).status,'RELEASED');
  assert.equal(await h.db.order.count({where:{applicationId:allocated.applicationId}}),0);
 }finally{await h.close();if(prior===undefined)delete process.env.WECHAT_ADDITIONAL_MINIPROGRAMS_JSON;else process.env.WECHAT_ADDITIONAL_MINIPROGRAMS_JSON=prior;if(priorApp===undefined)delete process.env.WECHAT_MINIPROGRAM_APP_ID;else process.env.WECHAT_MINIPROGRAM_APP_ID=priorApp;}
});
