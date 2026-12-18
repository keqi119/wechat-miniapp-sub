import test from 'node:test';
import assert from 'node:assert/strict';
import {classifyApplication,luxuryAppId} from '../src/business-scope/policy';
import {hasActiveApplication,requireApplicationScope,requireOrderScope,scopedApplicationIds,scopedOrderIds,verifyApplicationProducts} from '../src/business-scope/repository';
import {reviewHistoricalScope} from '../src/business-scope/backfill';
import {canonicalHash} from '../src/customers/types';
import {buildMainCarSnapshot,freezeMonthlyApplication} from '../src/luxury-maincar/policy';
import {productDraftInput} from '../src/products/types';
import {productDraftData} from '../src/products/configuration';
import {versionSnapshot} from '../src/products/snapshot';

const kind='LUXURY_MAINCAR' as const;
const owner={customerId:'customer',appId:luxuryAppId,businessKinds:[kind]};
const standard={...owner,appId:'standard',businessKinds:['STANDARD_SUBSCRIPTION' as const]};
const fees={3:3500000,6:3300000,12:3100000};
const draft=productDraftInput.parse({
 name:'合成主驾',businessKind:kind,configurationVersion:3,months:3,minimumTermMonths:3,
 monthlyFeeAmount:fees[3],termMonthlyFees:fees,termDepositAmounts:{3:5100500,6:5000500,12:4900500},
 mileagePerMonthKm:2100,excessMileagePriceAmount:1000,energyDescription:'自付',conditions:'合成条件',
 vehicleIds:[],modelDefinitionIds:['model'],items:[{kind:'BASE_SUBSCRIPTION'}]
});
const product=versionSnapshot({...productDraftData(draft),id:'pv',productId:'product',version:1,items:draft.items});
const docs=[{id:'mileage',type:'usage-policy-luxury-maincar-monthly-v1'},{id:'scene',type:'luxury-scene-policy-v1'}]
 .map(d=>({...d,version:1,content:'合成核对',status:'PUBLISHED',confirmedBy:'reviewer',confirmedAt:new Date()}));
function snapshot(byModel=true){
 const base=buildMainCarSnapshot({id:'offer-version',offerId:'offer',version:1,title:'GT',description:'合成',category:'PERFORMANCE',
  modelDefinitionIds:['model'],yearMin:2024,yearMax:2024,conditionStandard:'无结构损伤',vehicleIds:['at-release'],productVersionId:'pv',
  policyDraft:{...(byModel?{stockMode:'MODEL'}:{}),monthlyPolicyDocumentId:'mileage',scenePolicyDocumentId:'scene',specialRestrictions:'合成限制',
   conditionLimits:{allowFireDamage:false,allowFloodDamage:false,allowStructuralDamage:false}}
 },product,docs,[{id:'model',brand:'合成',name:'GT',modelYear:2024}]);
 return freezeMonthlyApplication(base,6,base.snapshotHash);
}
function fixture(id='app',vehicleId='added',frozen=snapshot()){
 const plan={id:'plan-'+id,vehicleId,productVersionId:'pv',productVersion:{id:'pv',businessKind:kind},vehicle:{id:vehicleId,virtualAcceptanceScopeId:null}};
 const attribution={businessKind:kind,customerId:owner.customerId,originAppId:owner.appId};
 const app={...attribution,id,vehicleId,subscriptionPlanId:plan.id,subscriptionPlan:plan,mainCarSnapshot:frozen,mainCarRequestedMonths:6};
 const request={applicationId:id,customerId:owner.customerId,originAppId:owner.appId,status:'FIRST_VEHICLE_CONFIRMED',
  assignedBy:'staff',assignedAt:new Date(),assignedVehicleId:vehicleId,offerVersionId:frozen.offerVersionId,requestedMonths:6,offerSnapshot:structuredClone(frozen)};
 const facts={customerId:owner.customerId,applicationId:id,vehicle:{id:vehicleId},offerSnapshotHash:frozen.snapshotHash,productHash:frozen.productHash,requestedMonths:6};
 const order={...attribution,id:'order-'+id,application:app,finalPlanSnapshot:{applicationId:id,months:6,mainCarSnapshot:frozen,
  mainCarContractSource:{...facts,sourceHash:canonicalHash(facts)}}};
 return {app,request,order};
}
function db(...rows:ReturnType<typeof fixture>[]){
 const lookups:string[][]=[];
 const query=(items:any[])=>({findMany:async()=>items,findFirst:async({where}:any)=>items.find(r=>r.id===where.id&&r.customerId===where.customerId)});
 return {
  lookups,luxuryPackageVersion:{findMany:async()=>[]},
  application:query(rows.map(r=>r.app)),order:query(rows.map(r=>r.order)),
  mainCarRequest:{findMany:async({where}:any)=>{
   lookups.push(where.applicationId.in);
   return rows.map(r=>r.request).filter(Boolean);
  }}
 };
}
const missing=(err:any)=>err.getStatus()===404;

test('本人凭已确认首车查询补入车辆，订单、申请列表和进行中检查采用相同证据',async()=>{
 const a=fixture(),b=fixture('other','second'),c=fixture('initial','at-release'),tx=db(a,b,c);
 assert.equal(classifyApplication(a.app),null);
 assert.deepEqual(await scopedApplicationIds(tx,owner),[a.app.id,b.app.id,c.app.id]);
 assert.deepEqual(tx.lookups,[[a.app.id,b.app.id]]);
 assert.deepEqual(await scopedOrderIds(tx,owner),[a.order.id,b.order.id,c.order.id]);
 assert.equal(tx.lookups.length,2);
 assert.equal(await hasActiveApplication(db(a),owner.customerId,kind),true);
 assert.equal(await requireApplicationScope(tx,owner,a.app.id),kind);
 const result=await requireOrderScope(tx,owner,a.order.id);
 assert.equal(result.id,a.order.id);
 assert.ok(!JSON.stringify(result).includes('assignedBy'));
 assert.deepEqual(a.app.mainCarSnapshot.vehicleIds,['at-release']);
});
test('原清单和指定实车模式不额外查首车，不凭提交的车型标志或嵌套对象放行',async()=>{
 const original=fixture('original','at-release'),manual=fixture('manual','added',snapshot(false));
 const tx=db(original,manual);
 assert.deepEqual(await scopedApplicationIds(tx,owner),[original.app.id]);
 assert.deepEqual(await scopedOrderIds(tx,owner),[original.order.id]);
 assert.deepEqual(tx.lookups,[]);
 const row=fixture();
 Object.assign(row.app,{mainCarRequest:row.request});
 const withoutProof=db(row);
 withoutProof.mainCarRequest.findMany=async()=>[];
 await assert.rejects(requireApplicationScope(withoutProof,owner,row.app.id),missing);
 assert.deepEqual(await scopedOrderIds(withoutProof,owner),[]);
 withoutProof.mainCarRequest.findMany=async()=>{throw Error('read failed');};
 await assert.rejects(scopedApplicationIds(withoutProof,owner),/read failed/);
});
test('确认记录必须与业务、客户、首车、版本、周期和冻结内容完全一致',async()=>{
 for(const change of [
  {applicationId:'other'},{customerId:'other'},{originAppId:'standard'},{status:'IN_REVIEW'},
  {assignedVehicleId:'another'},{assignedBy:null},{assignedAt:null},{offerVersionId:'other'},{requestedMonths:3},
  {offerSnapshot:null},{offerSnapshot:{...snapshot(),monthlyFeeAmount:1}}
 ]){
  const row=fixture();
  Object.assign(row.request,change);
  const tx=db(row);
  assert.deepEqual(await scopedApplicationIds(tx,owner),[],Object.keys(change)[0]);
  assert.deepEqual(await scopedOrderIds(tx,owner),[],Object.keys(change)[0]);
 }
});
test('首车确认不取代本人、产品、方案、签约来源或小程序归属校验',async()=>{
 const {app,order}=fixture(),tx=db(fixture());
 for(const scope of [standard,{...owner,customerId:'stranger'}]){
  await assert.rejects(requireApplicationScope(tx,scope,app.id),missing);
  await assert.rejects(requireOrderScope(tx,scope,order.id),missing);
 }
 for(const change of [
  {originAppId:'standard'},{businessKind:'STANDARD_SUBSCRIPTION'},{businessKind:'LUXURY_BLIND_BOX'},
  {mainCarRequestedMonths:3},{subscriptionPlanId:'other'},{mainCarSnapshot:{...app.mainCarSnapshot,depositAmount:1}},
  {subscriptionPlan:{...app.subscriptionPlan,vehicleId:'other'}},
  {subscriptionPlan:{...app.subscriptionPlan,productVersionId:'other',productVersion:{id:'other',businessKind:kind}}},
  {subscriptionPlan:{...app.subscriptionPlan,productVersion:{id:'pv',businessKind:'STANDARD_SUBSCRIPTION'}}}
 ]){
  const row=fixture();
  Object.assign(row.app,change);
  assert.deepEqual(await scopedApplicationIds(db(row),owner),[],Object.keys(change)[0]);
 }
 for(const change of [{customerId:'other'},{applicationId:'another'},{vehicle:{id:'other'}},{requestedMonths:3},{offerSnapshotHash:'other'},{productHash:'other'}]){
  const row=fixture();
  const source=row.order.finalPlanSnapshot.mainCarContractSource;
  Object.assign(source,change);
  const {sourceHash,...facts}=source;
  source.sourceHash=canonicalHash(facts);
  assert.deepEqual(await scopedOrderIds(db(row),owner),[],Object.keys(change)[0]);
 }
});

test('订单缺少冻结合同或来源被改写时不能借首车确认放行，虚拟车也不能使用实车凭据',async()=>{
 for(const change of [{mainCarContractSource:null},{mainCarContractSource:{...fixture().order.finalPlanSnapshot.mainCarContractSource,sourceHash:'changed'}}]){
  const row=fixture();
  Object.assign(row.order.finalPlanSnapshot,change);
  const tx=db(row);
  assert.deepEqual(await scopedOrderIds(tx,owner),[]);
  await assert.rejects(requireOrderScope(tx,owner,row.order.id),missing);
 }
 const row=fixture();
 const tx=db(row);
 const confirmations=await verifyApplicationProducts(tx,[row.app]);
 Object.assign(row.app.subscriptionPlan.vehicle,{virtualAcceptanceScopeId:'virtual'});
 assert.equal(classifyApplication(row.app,confirmations),null);
});

test('历史来源只读复核同样识别补车与错误归属，原记录不回填',async()=>{
 const good=fixture(),bad=fixture('conflict','wrong-car');
 bad.request.assignedVehicleId='different-car';
 const tx={...db(good,bad),productVersion:{findMany:async()=>[]}};
 const checks:any[]=[];
 await reviewHistoricalScope({serial:(fn:any)=>fn(tx)} as any,false,row=>checks.push(row));
 assert.deepEqual(checks.map(row=>[row.id,row.outcome]),[
  [good.app.id,'ALREADY_CLASSIFIED'],[bad.app.id,'PENDING_REVIEW'],
  [good.order.id,'ALREADY_CLASSIFIED'],[bad.order.id,'PENDING_REVIEW']
 ]);
});
