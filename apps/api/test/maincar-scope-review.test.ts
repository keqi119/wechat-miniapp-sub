import {reviewHistoricalScope} from '../src/business-scope/backfill';
import {hasActiveApplication,requireOrderScope,requireApplicationScope,scopedOrderIds} from '../src/business-scope/repository';
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {canonicalHash} from '../src/customers/types';
import {classifyProduct,hasHistoricalListing} from '../src/business-scope/product';
import {buildPackageSnapshot} from '../src/luxury/policy';
import {versionSnapshot} from '../src/products/snapshot';
import {classifyOrder} from '../src/business-scope/policy';
import {assertBusinessRoute,requireFileScope} from '../src/business-scope/routes';
import {standardOrderSource,standardCustomerRequest} from './business-scope-fixture';
import {CustomerController} from '../src/orders/customer';

test('product classification verifies legacy package digest and ordinary listing separately',async()=>{
 const product:any={id:'v',productId:'p',version:1,status:'PUBLISHED',name:'scope',months:3,minimumTermMonths:3,monthlyFeeAmount:2999900,mileagePerMonthKm:1500,excessMileagePriceAmount:150,energyDescription:'test',conditions:'test',vehicleIds:['car'],modelDefinitionIds:[],items:[{kind:'BASE_SUBSCRIPTION'}]};
 const row:any={id:'lv',productVersionId:product.id,packageId:'pk',version:1,vehicleIds:['car'],title:'test',description:'test'};
 row.snapshot=buildPackageSnapshot(row,versionSnapshot(product));
 assert.equal(classifyProduct(product,[row],false),'LUXURY_LEGACY');
 assert.equal(classifyProduct({...product,businessKind:'STANDARD_SUBSCRIPTION'},[row],true),null);
 assert.equal(classifyProduct(product,[{...row,snapshot:{...row.snapshot,months:4}}],true),null);
 assert.equal(classifyProduct(product,[],false),null);assert.equal(classifyProduct(product,[],true),'STANDARD_SUBSCRIPTION');
 const snapshot=versionSnapshot(product);
 const retired={id:'plan',vehicleId:'car',productVersionId:product.id,productVersion:{...product,status:'RETIRED'},listing:{source:'EXPLICIT',vehicleId:'car',subscriptionPlanId:'plan',productVersionId:product.id,productSourceHash:canonicalHash(snapshot),snapshot}};
 assert.equal(hasHistoricalListing(retired,{id:'car'}),true);assert.equal(hasHistoricalListing({...retired,listing:{...retired.listing,productSourceHash:'bad'}},{id:'car'}),false);
 const rows=[{...product,businessKind:null,listings:[]}],audits:any[]=[];
 const tx:any={productVersion:{findMany:async()=>rows,updateMany:async({data}:any)=>{Object.assign(rows[0],data);return {count:1};}},application:{findMany:async()=>[]},order:{findMany:async()=>[]},luxuryPackageVersion:{findMany:async()=>[row]},auditLog:{create:async(event:any)=>audits.push(event)}};
 const db:any={serial:(work:any)=>work(tx)},outcomes:string[]=[];
 for(const apply of [false,true,true])await reviewHistoricalScope(db,apply,fact=>outcomes.push(fact.outcome));
 assert.deepEqual(outcomes,['ELIGIBLE','APPLIED','ALREADY_CLASSIFIED']);assert.equal(rows[0].businessKind,'LUXURY_LEGACY');assert.equal(audits.length,1);
 const app={...standardOrderSource('legacy').application,businessKind:null,luxuryPackageSnapshot:row.snapshot,vehicleId:'car',subscriptionPlanId:'plan',subscriptionPlan:{id:'plan',vehicleId:'car',productVersionId:product.id,productVersion:rows[0]}};
 tx.application.findMany=async()=>[app];
 assert.equal(await hasActiveApplication(tx,'customer','STANDARD_SUBSCRIPTION'),false);
 assert.equal(await hasActiveApplication(tx,'customer','LUXURY_LEGACY'),true);
});
test('legacy V2 package stays visible to its app across dry-run, apply and replay',async()=>{
 const vehicleId='vehicle',customerId='customer';
 const product:any={id:'pv',productId:'p',version:1,status:'PUBLISHED',businessKind:null,name:'legacy',months:3,minimumTermMonths:3,configurationVersion:2,baseFeeAmount:2999900,mileageMonthlyFeeAmount:0,monthlyFeeAmount:2999900,mileagePerMonthKm:1500,excessMileagePriceAmount:150,energyDescription:'充换电费用由客户自付',conditions:'合成测试',swapPolicy:{version:2,period:'TERM',includedCount:0,extraFeeAmount:80000},vehicleIds:[vehicleId],modelDefinitionIds:[],items:[{kind:'BASE_SUBSCRIPTION'}],listings:[],plans:[]};
 const pkg:any={id:'package-v',productVersionId:product.id,packageId:'pkg',version:1,vehicleIds:[vehicleId],title:'旧版套餐',description:'合成测试'};
 const frozen=versionSnapshot(product);pkg.snapshot=buildPackageSnapshot(pkg,frozen);
 const plan={id:'plan',vehicleId,productVersionId:product.id,productVersion:product};
 const app={id:'app',customerId,vehicleId,subscriptionPlanId:plan.id,subscriptionPlan:plan,businessKind:null,luxuryPackageSnapshot:pkg.snapshot};
 const order={id:'order',customerId,application:app,businessKind:null,finalPlanSnapshot:{applicationId:app.id,productSnapshot:frozen,luxuryPackageSnapshot:pkg.snapshot}};
 function delegate(row:any){return {findFirst:async()=>row,findMany:async()=>[row],updateMany:async({data}:any)=>{Object.assign(row,data);return {count:1};}};}
 const audit:any[]=[];const tx:any={application:delegate(app),order:delegate(order),productVersion:delegate(product),luxuryPackageVersion:{findMany:async()=>[pkg]},auditLog:{create:async(q:any)=>audit.push(q.data)}};
 const db:any={serial:(work:any)=>work(tx)},scope={customerId,appId:'wxc7275031f0e23983',businessKinds:['LUXURY_LEGACY','LUXURY_MAINCAR'] as const};
 const ordinary={customerId,appId:'old',businessKinds:['STANDARD_SUBSCRIPTION'] as const};
 for(const [apply,expected] of [[false,'ELIGIBLE'],[true,'APPLIED'],[true,'ALREADY_CLASSIFIED']] as const){
  const outcomes:string[]=[];await reviewHistoricalScope(db,apply,row=>outcomes.push(row.outcome));assert.deepEqual(outcomes,[expected,expected,expected]);
  assert.equal(await requireApplicationScope(tx,scope,app.id),'LUXURY_LEGACY');
  assert.equal((await requireOrderScope(tx,scope,order.id)).id,order.id);
  assert.deepEqual(await scopedOrderIds(tx,scope),[order.id]);assert.deepEqual(await scopedOrderIds(tx,ordinary),[]);
  assert.deepEqual(versionSnapshot(product),frozen);assert.equal(canonicalHash(frozen),pkg.snapshot.productHash);
 }
 assert.equal(audit.length,3);
});
test('frozen order source rejects contradictory application and product',()=>{
 const row=standardOrderSource('one');
 for(const snap of [{applicationId:'other'},{productSnapshot:{productVersionId:'other'}},{productSnapshot:{businessKind:'LUXURY_MAINCAR'}}])
  assert.equal(classifyOrder({...row,finalPlanSnapshot:snap}),null);
});
test('shared profile proof and files proposed for new profile slots use server bindings',async()=>{
 const scope={appId:'old',customerId:'customer',businessKinds:['STANDARD_SUBSCRIPTION'] as const};
 const db:any={customer:{findUnique:async()=>({profile:{identityFrontFileId:'already-bound'}})},storedFile:{findUnique:async()=>({customerId:'customer',originAppId:'other',purpose:'evidence',sha256:'1'.repeat(64),mimeType:'image/png'})}};
 for(const m of ['contract','handover','bill','serviceRequest','mileage'])db[m]={findMany:async()=>[]};
 await requireFileScope(db,scope,'already-bound');
 await assert.rejects(()=>assertBusinessRoute(db,scope,'/customer/profile',{method:'PUT',body:{identityFrontFileId:'unbound'}}));
});
test('home bill and signing queries stay on the selected order',async()=>{
 const rows=['one','two'].map(id=>standardOrderSource(id));
 let status='AWAITING_PAYMENT';const seen:any[]=[];
 const db:any={luxuryPackageVersion:{findMany:async()=>[]},order:{findMany:async()=>rows,findFirst:async()=>({id:'two',status})},application:{findMany:async()=>[],findFirst:async()=>null},auditLog:{findMany:async()=>[]},vehicle:{findMany:async()=>[]}};
 for(const m of ['bill','contract'])db[m]={findMany:async({where}:any)=>{seen.push(where.orderId);return [];}};
 const controller=new CustomerController(db);controller.context=async()=>({}) as any;
 await controller.home(standardCustomerRequest('customer'));status='AWAITING_SIGNATURE';await controller.home(standardCustomerRequest('customer'));
 assert.deepEqual(seen,['two','two']);
});
