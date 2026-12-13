import test,{type TestContext} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {mainCarJourney} from './maincar-lifecycle-journey';
import {sceneSources} from './luxury-scenario-fixture';
import {mainCarCustomer} from './maincar-request-fixture';
import {command,JourneyHarness,Login} from './seven-module-journey-fixtures';

const DAY=86400000;
test('unsupported cross-owner signing cannot turn temporary holds into irrevocable confirmation',{skip:process.env.NODE_ENV!=='test'},()=>mainCarJourney(async(h:any,order:any,customer:any,main:any)=>{
 const old=process.env.LUXURY_SCENE_TRANSACTIONS_ENABLED;
 try{
  process.env.LUXURY_SCENE_TRANSACTIONS_ENABLED='true';
  const {draft,vehicle}=await sceneSources(h),start=Date.now()+10*DAY;
  const b=await h.post('/customer/luxury/scenarios',{...command(order.revision),orderId:order.id,sceneOfferVersionId:draft.id,address:'合成跨出租方',startAt:new Date(start).toISOString(),endAt:new Date(start+3*DAY).toISOString()},customer);
  const proof=await h.proof(h.maker),quoted=await h.post('/admin/luxury/scenarios/'+b.id+'/quote',{...command(b.revision),sceneVehicleId:vehicle.id,returnVehicleId:main.id,region:'INSIDE_OUTER_RING',distanceMeters:0,distanceEvidenceId:proof.id,expiresAt:new Date(Date.now()+DAY).toISOString()});
  assert.equal(quoted.quote.signingScopeSupported,false);
  await h.reject('/customer/luxury/scenarios/'+b.id+'/confirm',{...command(quoted.revision),quoteId:quoted.quote.id,commercialHash:quoted.quote.commercialHash},customer,'SCENE_PARTY_SCOPE_REQUIRED');
  const current=await h.db.luxuryScenarioBooking.findUniqueOrThrow({where:{id:b.id}});
  assert.equal(current.confirmedOutboundQuoteId,null);assert.equal(current.revision,quoted.revision);
  const holds=await h.db.vehicleHold.findMany({where:{scenarioId:b.id,status:'HELD'}});assert.equal(holds.length,2);assert.ok(holds.every((v:any)=>v.expiresAt));
  await h.post('/customer/luxury/scenarios/'+b.id+'/cancel',command(current.revision),customer);
  assert.equal(await h.db.vehicleHold.count({where:{scenarioId:b.id,status:'HELD'}}),0);
 }finally{if(old===undefined)delete process.env.LUXURY_SCENE_TRANSACTIONS_ENABLED;else process.env.LUXURY_SCENE_TRANSACTIONS_ENABLED=old;}
}));
async function sceneJourney(h:JourneyHarness,order:any,customer:Login,main:any,provider=false,context?:TestContext){
 const db:any=h.db,old=process.env.LUXURY_SCENE_TRANSACTIONS_ENABLED;
 try{
 const {draft,vehicle,plan}=await sceneSources(h,order.finalPlanSnapshot.mainCarContractSource.ownerId);
 const start=Date.now()+10*DAY,end=start+3*DAY,request={...command(order.revision),orderId:order.id,sceneOfferVersionId:draft.id,address:'上海合成交接地',startAt:new Date(start).toISOString(),endAt:new Date(end).toISOString()};
 const create='/customer/luxury/scenarios';
 delete process.env.LUXURY_SCENE_TRANSACTIONS_ENABLED;
 await h.reject(create,request,customer,'SCENE_TRANSACTIONS_DISABLED');
 process.env.LUXURY_SCENE_TRANSACTIONS_ENABLED='true';
 await h.reject(create,{...request,reason:'PROVIDER_REPLACEMENT'},customer,'VALIDATION');
 await h.reject(create,{...request,endAt:new Date(start+2*DAY).toISOString()},customer,'SCENE_DURATION');
 await h.reject(create,{...request,endAt:new Date(start+150*DAY).toISOString()},customer,'SCENE_WINDOW_INVALID');
 if(provider){
  const now=Date.now(),sameDay={...request,startAt:new Date(now+3600000).toISOString(),endAt:new Date(now+7200000).toISOString()};
  await h.reject(create,sameDay,customer,'SCENE_DURATION');
  const work=await db.assetWorkOrder.create({data:{vehicleId:main.id,workOrderNo:'SYN-'+randomUUID(),kind:'REPAIR',occurredAt:new Date(),title:'本地合成故障',description:'本次主驾故障',costConfirmationRequired:false,noCostReason:'合成',createdBy:h.maker.id,updatedBy:h.maker.id}});
  const replacement=await h.post('/admin/luxury/scenarios/replacements',{...sameDay,workOrderId:work.id});
  const proof=await h.proof(h.maker);
  const quoted=await h.post('/admin/luxury/scenarios/'+replacement.id+'/quote',{...command(replacement.revision),sceneVehicleId:vehicle.id,returnVehicleId:main.id,region:'OUTSIDE_OUTER_RING',distanceMeters:100000,distanceEvidenceId:proof.id,expiresAt:new Date(now+300000).toISOString()});
  assert.equal(quoted.quote.price.totalFen,0);assert.equal(quoted.quote.price.serviceFeeFen,0);
  const accepted=await h.post(create+'/'+replacement.id+'/confirm',{...command(quoted.revision),quoteId:quoted.quote.id,commercialHash:quoted.quote.commercialHash},customer);
  assert.equal(accepted.reason,'PROVIDER_REPLACEMENT');assert.equal(accepted.quote.status,'CONFIRMED');
  return;
 }
 const booking=await h.post(create,request,customer);
 assert.equal(booking.returnDisposition,'RESTORE_MAINCAR');
 assert.deepEqual(await h.post(create,request,customer),booking);
 const third=await mainCarCustomer(h,'另一客户');
 await h.reject(create+'/'+booking.id,undefined,third,'NOT_FOUND');
 const stage=await db.orderServiceStage.findFirstOrThrow({where:{orderId:order.id,status:'ACTIVE'}});
 const serviceEnd=new Date(stage.endDate.toISOString().slice(0,10)+'T00:00:00+08:00').getTime();
 const current=()=>db.luxuryScenarioBooking.findUniqueOrThrow({where:{id:booking.id}});
 const quoteUrl='/admin/luxury/scenarios/'+booking.id+'/quote',confirmUrl=create+'/'+booking.id+'/confirm';
 const proof=await h.proof(h.maker);
 const base={sceneVehicleId:vehicle.id,returnVehicleId:main.id,region:'INSIDE_OUTER_RING',distanceMeters:0,distanceEvidenceId:proof.id,expiresAt:new Date(Date.now()+DAY).toISOString()};
 await h.reject(create,{...request,...command((await db.order.findUniqueOrThrow({where:{id:order.id}})).revision)},customer,'SCENE_OVERLAP');
 await h.reject(quoteUrl,{...command(booking.revision),...base,returnVehicleId:'missing-return'},h.maker,'MAINCAR_VEHICLE_MISMATCH');
 assert.equal(await db.vehicleHold.count({where:{scenarioId:booking.id,status:'HELD'}}),0);
 const staleExpiry=Date.now()+3000;
 const stale=await h.post(quoteUrl,{...command(booking.revision),...base,expiresAt:new Date(staleExpiry).toISOString()});
 await new Promise(resolve=>setTimeout(resolve,Math.max(0,staleExpiry-Date.now())+20));
 const staleConfirm={...command(stale.revision),quoteId:stale.quote.id,commercialHash:stale.quote.commercialHash};
 const expireUrl='/admin/luxury/scenarios/'+booking.id+'/expire';
 const [expired,late]=await Promise.allSettled([h.post(expireUrl,{...command(stale.revision),quoteId:stale.quote.id}),h.post(confirmUrl,staleConfirm,customer)]);
 assert.equal(expired.status,'fulfilled');assert.equal(late.status,'rejected');
 assert.equal(await db.vehicleHold.count({where:{scenarioId:booking.id,status:'HELD'}}),0);
 assert.equal(await db.vehicleHold.count({where:{scenarioId:booking.id,status:'RELEASED'}}),2);
 const competing=await h.post('/customer/luxury/maincar-requests',{...command(),offerVersionId:draft.id,requestedStartDate:request.startAt.slice(0,10),consents:[{documentId:h.docs['luxury-application'].id,version:h.docs['luxury-application'].version}]},third);
 const reviewed=await h.post('/admin/luxury/maincar-requests/'+competing.id+'/review',{...command(),decision:'IN_REVIEW',note:'本地合成竞争预留'});
 const revision=(await current()).revision,vehicleRevision=(await db.vehicle.findUniqueOrThrow({where:{id:vehicle.id}})).revision;
 const [scenarioWinner,firstWinner]=await Promise.all([
  h.raw(quoteUrl,{...command(revision),...base}),
  h.raw('/admin/luxury/maincar-requests/'+competing.id+'/confirm-first-vehicle',{...command(reviewed.revision),vehicleId:vehicle.id,vehicleRevision,subscriptionPlanId:plan.id})
 ]);
 assert.deepEqual([scenarioWinner.status,firstWinner.status].sort(),[201,409]);
 let quote=scenarioWinner.data;
 if(firstWinner.status===201){
  assert.equal(await db.vehicleHold.count({where:{scenarioId:booking.id,status:'HELD'}}),0);
  await h.post('/customer/applications/'+firstWinner.data.applicationId+'/cancel',{reason:'释放测试首车'},third);
  quote=await h.post(quoteUrl,{...command(revision),...base});
 }
 const held=()=>db.vehicleHold.findMany({where:{scenarioId:booking.id,status:'HELD'},orderBy:{capacityRole:'asc'}});
 assert.deepEqual((await held()).map((r:any)=>r.capacityRole),['OUTBOUND','RETURN']);
 assert.equal(await db.orderChange.count({where:{scenarioId:booking.id,leg:'RETURN'}}),0);
 const confirm={...command(quote.revision),quoteId:quote.quote.id,commercialHash:quote.quote.commercialHash};
 delete process.env.LUXURY_SCENE_TRANSACTIONS_ENABLED;
 const [acceptAttempt,expireAttempt]=await Promise.allSettled([h.post(confirmUrl,confirm,customer),h.post('/admin/luxury/scenarios/'+booking.id+'/expire',{...command(quote.revision),quoteId:quote.quote.id})]);
 assert.equal(acceptAttempt.status,'fulfilled');assert.equal(expireAttempt.status,'rejected');
 const accepted=await h.post(confirmUrl,confirm,customer);assert.deepEqual(accepted,acceptAttempt.status==='fulfilled'&&acceptAttempt.value);
 assert.equal(accepted.confirmedOutboundQuoteId,quote.quote.id);
 assert.ok((await held()).every((r:any)=>r.expiresAt===null));
 assert.ok(context);
 const revisedStart=serviceEnd-4*DAY,revisedEnd=revisedStart+3*DAY;
 const moved=await h.post(quoteUrl,{...command(accepted.revision),...base,startAt:new Date(revisedStart).toISOString(),endAt:new Date(revisedEnd).toISOString()});
 const scheduled=await h.post(confirmUrl,{...command(moved.revision),quoteId:moved.quote.id,commercialHash:moved.quote.commercialHash},customer);
 const lead=(await db.delayQuote.findUniqueOrThrow({where:{id:moved.quote.id}})).snapshot.leadRequestedAt;
 const deadline=new Date(revisedStart+DAY);
 // Only extend this fixture's two sessions. Date alone is mocked, leaving HTTP timers and Prisma running normally.
 await db.adminSession.updateMany({where:{adminId:h.maker.id},data:{expiresAt:deadline}});
 await db.customerSession.updateMany({where:{customerId:customer.id},data:{expiresAt:deadline}});
 context.mock.timers.enable({apis:['Date'],now:revisedStart-DAY});
 try{
  const quoteFields={...base,expiresAt:new Date(Date.now()+3600000).toISOString()};
  await h.reject(quoteUrl,{...command(scheduled.revision),...quoteFields,startAt:new Date(revisedStart+3600000).toISOString(),endAt:new Date(revisedEnd+3600000).toISOString()},h.maker,'SCENE_LEAD_TIME');
  const {returnVehicleId,...withoutReturn}=quoteFields;
  const changed=await h.post(quoteUrl,{...command(scheduled.revision),...withoutReturn,startAt:new Date(revisedStart).toISOString(),endAt:new Date(serviceEnd).toISOString()});
  assert.equal((await db.delayQuote.findUniqueOrThrow({where:{id:changed.quote.id}})).snapshot.leadRequestedAt,lead);
  assert.equal((await held()).length,2);
  assert.equal((await current()).returnDisposition,'RESTORE_MAINCAR');
  const amended=await h.post(confirmUrl,{...command(changed.revision),quoteId:changed.quote.id,commercialHash:changed.quote.commercialHash},customer);
  assert.equal(amended.returnDisposition,'END_SUBSCRIPTION');assert.equal(amended.confirmedOutboundQuoteId,quote.quote.id);
  assert.equal((await held()).length,1);assert.equal(amended.quote.price.serviceFeeFen,80000);
  await h.reject(quoteUrl,{...command(amended.revision),...quoteFields,returnVehicleId:'no-spare',startAt:new Date(revisedStart).toISOString(),endAt:new Date(revisedEnd).toISOString()},h.maker,'MAINCAR_VEHICLE_MISMATCH');
  assert.equal((await current()).returnDisposition,'END_SUBSCRIPTION');assert.equal((await held())[0].quoteId,changed.quote.id);
 }finally{context.mock.timers.reset();}
 assert.equal(await db.orderChange.count({where:{scenarioId:booking.id}}),1);
 }finally{if(old===undefined)delete process.env.LUXURY_SCENE_TRANSACTIONS_ENABLED;else process.env.LUXURY_SCENE_TRANSACTIONS_ENABLED=old;}
}
test('实际起租主驾按终局排他预留、确认、改期并保留原商业来源',{skip:process.env.NODE_ENV!=='test'},ctx=>mainCarJourney((h:JourneyHarness,o:any,c:Login,v:any)=>sceneJourney(h,o,c,v,false,ctx)));
test('已核定供应方工单当日短时代用免收服务费及附加费',{skip:process.env.NODE_ENV!=='test'},()=>mainCarJourney((h:JourneyHarness,order:any,customer:Login,vehicle:any)=>sceneJourney(h,order,customer,vehicle,true)));
