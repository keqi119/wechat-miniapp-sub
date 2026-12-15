import assert from 'node:assert/strict';
import test from 'node:test';
import {command,JourneyHarness} from './seven-module-journey-fixtures';
import {mainCarCustomer,mainCarSources,appId} from './maincar-request-fixture';

test('主驾商品的人工展示操作按产品保存，重放、并发、变更版本和客户申请独立',{skip:process.env.NODE_ENV!=='test'},async()=>{
 const h=new JourneyHarness(),env={WECHAT_MINIPROGRAM_APP_ID:process.env.WECHAT_MINIPROGRAM_APP_ID,WECHAT_ADDITIONAL_MINIPROGRAMS_JSON:process.env.WECHAT_ADDITIONAL_MINIPROGRAMS_JSON};
 try{
  process.env.WECHAT_MINIPROGRAM_APP_ID='test-legacy';
  process.env.WECHAT_ADDITIONAL_MINIPROGRAMS_JSON=JSON.stringify([{appId,secret:'test-only'}]);
  await h.start();
  const settings='/admin/luxury/catalog-settings',admin='/admin/luxury/maincar-offers',offers='/public/luxury/maincar-offers';
  const {vehicle,offer}=await mainCarSources(h);
  const product=await h.db.productVersion.findUniqueOrThrow({where:{id:offer.productVersionId}});
  const subjectId=product.productId,line='MAINCAR';
  const customer=await mainCarCustomer(h,'catalog');
  const state=async()=> (await h.get(settings+'?line='+line)).items.find((row:any)=>row.subjectId===subjectId);
  const source={...offer,policyDraft:{...offer.policyDraft,sceneModelDefinitionIds:[]}};
  const draft=await h.post(admin,{...source,...command()});
  assert.equal(await state(),undefined);
  const live=await h.post(admin+'/'+draft.id+'/publish',command(draft.revision));
  const initial={line,subjectId,versionId:live.id,revision:0,visible:true,recommended:false,sortOrder:0};
  assert.deepEqual(await state(),initial);
  const input={...initial,...command(),visible:false,sortOrder:42,recommended:true};
  await h.reject(settings,{...input,sortOrder:-1},h.maker,'VALIDATION');
  await h.reject(settings,{...input,subjectId:'unknown'},h.maker,'CATALOG_SOURCE_CHANGED');
  const noAccess=h.finance;
  assert.equal((await h.raw(settings,input,noAccess,'POST')).status,403);
  const [a,b]=await Promise.all([h.post(settings,input),h.post(settings,input)]);
  assert.deepEqual(a,b);assert.equal(a.revision,1);assert.deepEqual(a,await state());
  await h.reject(settings,{...input,visible:true},h.maker,'IDEMPOTENCY_CONFLICT');
  await h.reject(settings,{...input,...command()},h.maker,'REVISION_CONFLICT');
  await h.reject(offers+'/'+live.id,undefined,customer,'NOT_FOUND');
  assert.equal((await h.get(admin+'/'+live.id)).catalogState,'HIDDEN');
  assert.equal((await h.get(admin)).items.find((row:any)=>row.id===live.id).canApply,false);
  const request={...command(),offerVersionId:live.id,requestedStartDate:new Date(Date.now()+10*86400000).toISOString().slice(0,10),
   consents:[{documentId:h.docs['luxury-application'].id,version:h.docs['luxury-application'].version}]};
  await h.reject('/customer/luxury/maincar-requests',request,customer,'MAINCAR_OFFER_UNAVAILABLE');
  const candidate=await h.post(admin,{...source,...command(live.revision),previousVersionId:live.id});
  const next=await h.post(admin+'/'+candidate.id+'/publish',command(candidate.revision));
  assert.deepEqual(await state(),{...a,versionId:next.id});
  const query=offers+'?modelDefinitionId='+offer.modelDefinitionIds[0];
  assert.equal((await h.get(query,customer)).total,0);
  await h.reject(settings,{...a,...command(1),visible:true},h.maker,'CATALOG_SOURCE_CHANGED');
  const restore={...a,...command(1),versionId:next.id,visible:true};
  const responses=await Promise.all([restore,{...restore,...command(1),sortOrder:9}].map(x=>h.raw(settings,x,h.maker,'POST')));
  assert.equal(responses.filter(r=>r.status===409).length,1);
  const current=await state();assert.equal(current.revision,2);assert.equal(current.visible,true);
  const actual=await h.get(query,customer);
  assert.deepEqual(actual.items.map((row:any)=>row.id),[next.id]);assert.equal(actual.total,1);
  assert.equal(actual.items[0].subjectId,undefined);
  await h.reject(offers+'/'+live.id,undefined,customer,'NOT_FOUND');
  assert.equal((await h.get(admin+'/'+live.id)).status,'PUBLISHED');
  assert.equal((await h.db.productVersion.findUniqueOrThrow({where:{id:product.id}})).status,'PUBLISHED');
  assert.equal((await h.db.vehicle.findUniqueOrThrow({where:{id:vehicle.id}})).catalogPublished,true);
  assert.equal(await h.db.auditLog.count({where:{resourceType:'luxury-catalog',resourceId:line+':'+subjectId}}),2);
  assert.equal(h.externalCalls+h.payment.providerCalls+h.esignCalls,0);
 }finally{await h.close();for(const [k,v] of Object.entries(env)){if(v===undefined)delete process.env[k];else process.env[k]=v;}}
});
