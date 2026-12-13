import {luxuryAppId} from '../src/business-scope/policy';
import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {JourneyHarness,command} from './seven-module-journey-fixtures';
import {seedTrustedCustomerProfile} from './customer-profile-fixture';
import {versionSnapshot} from '../src/products/snapshot';
import {canonicalHash} from '../src/customers/types';
import {LuxuryController} from '../src/luxury/controller';
void LuxuryController;
test('luxury real HTTP package, ownership, concurrent idempotency, staff permissions and first vehicle stock gate',{skip:process.env.NODE_ENV!=='test'},async()=>{
 const h=new JourneyHarness();
 async function luxuryCustomer(label:string){
  const login=await h.customer(label);
  await h.db.customerSession.updateMany({where:{customerId:login.id},data:{appId:luxuryAppId}});
  login.headers['X-Miniapp-Appid']=luxuryAppId;return login;
 }
 try{
  await h.db.$connect();await h.start();process.env.NEW_ORDER_CONTRACT_MODE='ESIGN';
  process.env.WECHAT_MINIPROGRAM_APP_ID||='wx-scope-test';
  process.env.WECHAT_ADDITIONAL_MINIPROGRAMS_JSON=JSON.stringify([{appId:luxuryAppId,secret:'synthetic-test'}]);
  const customer=await luxuryCustomer('luxury'),other=await luxuryCustomer('luxury-other');await seedTrustedCustomerProfile(h.db,customer.id);await seedTrustedCustomerProfile(h.db,other.id);
  const vehicle=await h.db.vehicle.create({data:{brand:'合成',model:'豪华',title:'合成豪华车型',year:2026,city:'上海',mileageKm:100,status:'PUBLISHED',catalogPublished:true,vin:`SYNTHETIC-${h.prefix}`}});
  const product=await h.db.product.create({data:{name:'合成豪华套餐',createdBy:h.maker.id}});
  const v=await h.db.productVersion.create({data:{productId:product.id,businessKind:'STANDARD_SUBSCRIPTION',version:1,status:'PUBLISHED',name:'合成豪华套餐',months:3,minimumTermMonths:3,monthlyFeeAmount:2999900,mileagePerMonthKm:1500,excessMileagePriceAmount:150,energyDescription:'自付',conditions:'合成本地测试',vehicleIds:[vehicle.id],modelDefinitionIds:[],createdBy:h.maker.id,items:{create:{position:0,kind:'BASE_SUBSCRIPTION'}}},include:{items:{include:{benefitVersion:true}}}});
  const plan=await h.db.subscriptionPlan.create({data:{active:true,vehicleId:vehicle.id,productVersionId:v.id,name:v.name,months:3,monthlyFeeAmount:2999900,mileagePerMonthKm:1500,excessMileagePriceAmount:150,energyDescription:'自付',conditions:v.conditions,benefits:[]}});
  const productSnapshot=versionSnapshot(v);await h.db.vehicleListing.create({data:{vehicleId:vehicle.id,subscriptionPlanId:plan.id,productVersionId:v.id,status:'PUBLISHED',visible:true,source:'EXPLICIT',productSourceHash:canonicalHash(productSnapshot),snapshot:productSnapshot,createdBy:h.maker.id}});
  const create={...command(),title:'豪华订阅',description:'季度用车',productVersionId:v.id,vehicleIds:[vehicle.id]};
  await h.reject('/admin/luxury/packages',create,h.maker,'LUXURY_PRODUCT_SOURCE');
  await h.db.productVersion.update({where:{id:v.id},data:{businessKind:'LUXURY_LEGACY'}});
  const draft=await h.post('/admin/luxury/packages',create);assert.equal(draft.status,'DRAFT');
  await h.reject(`/public/luxury/packages/${draft.id}`,undefined,other,'NOT_FOUND');
  await h.db.productVersion.update({where:{id:v.id},data:{businessKind:null}}); // Simulate pre-classification history.
  await h.reject('/public/vehicles/'+vehicle.id,undefined,other,'NOT_FOUND');
  const publish={...command(draft.revision)};const live=await h.post(`/admin/luxury/packages/${draft.id}/publish`,publish);assert.equal(live.status,'PUBLISHED');
  const publicDto=await h.get(`/public/luxury/packages/${draft.id}`,other);assert.equal(publicDto.depositAmount,6000000);assert.equal(JSON.stringify(publicDto).includes(vehicle.vin!),false);assert.equal(publicDto.vehicleIds,undefined);
  for(const who of [h.finance,h.support,h.field]){await h.reject('/admin/luxury/packages',undefined,who,'FORBIDDEN');await h.reject('/admin/luxury/packages',create,who,'FORBIDDEN');}
  const submit={packageVersionId:draft.id,preferredVehicleIds:[vehicle.id],preferencesNonbindingAccepted:true,consents:[{documentId:h.docs['luxury-application'].id,version:h.docs['luxury-application'].version}],idempotencyKey:randomUUID()};
  const [first,replay]=await Promise.all([h.post('/customer/luxury/applications',submit,customer),h.post('/customer/luxury/applications',submit,customer)]);assert.deepEqual(first,replay);assert.equal(first.applicationId,null);
  assert.equal(await h.db.application.count({where:{customerId:customer.id}}),0);
  await h.reject('/customer/luxury/applications',{...submit,preferredVehicleIds:[]},customer,'IDEMPOTENCY_CONFLICT');
  await h.reject(`/customer/luxury/applications/${first.id}`,undefined,other,'NOT_FOUND');
  assert.equal((await h.get('/customer/luxury/applications',other)).total,0);
  await h.reject(`/customer/luxury/applications/${first.id}/cancel`,{...command(0),reason:'越权'},other,'NOT_FOUND');
  const reviewed=await h.post(`/admin/luxury/applications/${first.id}/review`,{...command(first.revision),decision:'IN_REVIEW',note:'准备安排首车'});
  const assign={...command(reviewed.revision),vehicleId:vehicle.id,vehicleRevision:vehicle.revision,subscriptionPlanId:plan.id};
  await h.db.vehicle.update({where:{id:vehicle.id},data:{status:'RESERVED'}});await h.reject(`/admin/luxury/applications/${first.id}/confirm-first-vehicle`,assign,h.maker,'VEHICLE_UNAVAILABLE');
  await h.db.vehicle.update({where:{id:vehicle.id},data:{status:'PUBLISHED'}});
  await h.reject(`/admin/luxury/applications/${first.id}/confirm-first-vehicle`,{...assign,revision:0},h.maker,'REVISION_CONFLICT');
  process.env.NEW_ORDER_CONTRACT_MODE='ELECTRONIC';await h.reject(`/admin/luxury/applications/${first.id}/confirm-first-vehicle`,assign,h.maker,'VEHICLE_UNAVAILABLE');process.env.NEW_ORDER_CONTRACT_MODE='ESIGN';
  const [assigned,assignedReplay]=await Promise.all([h.post(`/admin/luxury/applications/${first.id}/confirm-first-vehicle`,assign),h.post(`/admin/luxury/applications/${first.id}/confirm-first-vehicle`,assign)]);
  assert.deepEqual(assigned,assignedReplay);assert.equal(assigned.status,'FIRST_VEHICLE_CONFIRMED');assert.ok(assigned.applicationId);assert.equal(assigned.application.vehicleId,vehicle.id);
  const application=await h.db.application.findUniqueOrThrow({where:{id:assigned.applicationId}});assert.equal((application.luxuryPackageSnapshot as any).depositAmount,6000000);assert.equal(application.customerId,customer.id);assert.equal(assigned.orderReadiness.ready,false);
  assert.equal(await h.db.application.count({where:{customerId:customer.id}}),1);assert.equal(await h.db.order.count({where:{customerId:customer.id}}),0);assert.equal((await h.db.vehicle.findUniqueOrThrow({where:{id:vehicle.id}})).reservedOrderId,null);
  await h.reject(`/customer/luxury/applications/${first.id}/cancel`,{...command(assigned.revision),reason:'应从实际申请处理'},customer,'STATE_CONFLICT');
  const held=await h.db.vehicleHold.findUniqueOrThrow({where:{applicationId:application.id}});assert.equal(held.kind,'LUXURY_FIRST_VEHICLE');assert.equal(held.orderId,null);assert.equal(held.changeId,null);assert.equal(held.expiresAt,null);assert.equal((await h.db.vehicle.findUniqueOrThrow({where:{id:vehicle.id}})).holdId,held.id);
  const otherApplication=await h.post('/customer/luxury/applications',{...submit,idempotencyKey:randomUUID()},other),otherReview=await h.post(`/admin/luxury/applications/${otherApplication.id}/review`,{...command(),decision:'IN_REVIEW',note:'第二客户首车'});
  const otherAssign={...assign,...command(otherReview.revision),vehicleRevision:1};
  await h.reject(`/admin/luxury/applications/${otherApplication.id}/confirm-first-vehicle`,otherAssign,h.maker,'VEHICLE_UNAVAILABLE');
  await h.post(`/customer/applications/${application.id}/cancel`,{reason:'客户取消首车申请'},customer);
  assert.equal((await h.db.vehicleHold.findUniqueOrThrow({where:{id:held.id}})).status,'RELEASED');assert.equal((await h.db.vehicle.findUniqueOrThrow({where:{id:vehicle.id}})).holdId,null);
  const third=await luxuryCustomer('luxury-racer');await seedTrustedCustomerProfile(h.db,third.id);const thirdApplication=await h.post('/customer/luxury/applications',{...submit,idempotencyKey:randomUUID()},third);const thirdReview=await h.post(`/admin/luxury/applications/${thirdApplication.id}/review`,{...command(),decision:'IN_REVIEW',note:'并发核验首车'});
  const raced=await Promise.all([h.raw(`/admin/luxury/applications/${otherApplication.id}/confirm-first-vehicle`,{...otherAssign,idempotencyKey:randomUUID(),vehicleRevision:2}),h.raw(`/admin/luxury/applications/${thirdApplication.id}/confirm-first-vehicle`,{...otherAssign,...command(thirdReview.revision),vehicleRevision:2})]);assert.deepEqual(raced.map(r=>r.status).sort(),[201,409]);const winner=raced.find(r=>r.status===201)!.data;
  await h.post(`/admin/applications/${winner.applicationId}/review`,{decision:'REJECTED',note:'拒绝首车安排'});assert.equal((await h.db.vehicle.findUniqueOrThrow({where:{id:vehicle.id}})).holdId,null);assert.equal(await h.db.vehicleHold.count({where:{vehicleId:vehicle.id,status:'HELD'}}),0);
  const newCustomer=await luxuryCustomer('luxury-unavailable');
  for(const status of ['SUSPENDED','RETIRED']){
   await h.db.productVersion.update({where:{id:v.id},data:{status}});
   const unavailable=await h.get(`/public/luxury/packages/${draft.id}`,newCustomer);assert.equal(unavailable.canApply,false);assert.equal(unavailable.applicationReadiness.ready,false);assert.equal(unavailable.applicationReadiness.blockers[0].code,'LUXURY_PACKAGE_UNAVAILABLE');assert.equal(JSON.stringify(unavailable).includes(v.id),false);
   const listing=await h.get('/public/luxury/packages?pageSize=100',newCustomer);assert.equal(listing.items.find((item:any)=>item.id===draft.id).canApply,false);
   await h.reject('/customer/luxury/applications',{...submit,idempotencyKey:randomUUID()},newCustomer,'LUXURY_PACKAGE_UNAVAILABLE');assert.equal(await h.db.luxuryApplication.count({where:{customerId:newCustomer.id}}),0);
   assert.deepEqual(await h.post('/customer/luxury/applications',submit,customer),first,'Prior successful key replays after source withdrawal');
   const history=await h.get(`/customer/luxury/applications/${first.id}`,customer);assert.deepEqual(history.packageSnapshot,first.packageSnapshot);assert.equal(history.applicationId,application.id);assert.equal(history.application.luxuryPackage.depositAmount,6000000);
  }
  await h.db.adminUser.update({where:{id:h.maker.id},data:{role:'SUPPORT'}});await h.reject(`/admin/luxury/applications/${first.id}/confirm-first-vehicle`,assign,h.maker,'FORBIDDEN');
  assert.equal(h.externalCalls,0);assert.equal(h.payment.providerCalls,0);assert.equal(h.esignCalls,0);
 }finally{await h.close();}
});
