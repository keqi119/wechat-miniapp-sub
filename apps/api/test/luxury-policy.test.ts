import test from 'node:test';
import assert from 'node:assert/strict';
import {buildPackageSnapshot,assertLuxuryPricing,assertLuxuryOrderReady,packagePublicView,packageInput,submitInput,confirmVehicleInput} from '../src/luxury/policy';
import {finalPlanPricing,assertFinalPricing} from '../src/applications/acceptance-pricing';
const product={productVersionId:'product-v1',months:3,minimumTermMonths:3,monthlyFeeAmount:2999900,sourceHash:'x',mileagePerMonthKm:1500,excessMileagePriceAmount:100};
const row={id:'package-v1',packageId:'package',version:1,title:'豪华订阅',description:'季度车型池',productVersionId:'product-v1',vehicleIds:['car-1','car-2']};
const snapshot=()=>buildPackageSnapshot(row,product);
const code=(code:string)=>(e:any)=>e.getResponse?.().error?.code===code;
test('luxury freezes fixed commercial terms and quarterly allowance',()=>{
 const s=snapshot();assert.equal(s.monthlyFeeAmount,2999900);assert.equal(s.depositAmount,6000000);assert.equal(s.depositKind,'FIXED');assert.equal(s.months,3);assert.equal(s.mileagePolicy.quarterAllowanceKm,4500);assert.equal(s.mileagePolicy.carryOver,false);
 assert.throws(()=>buildPackageSnapshot(row,{...product,monthlyFeeAmount:1}),code('LUXURY_PRODUCT_PRICE'));
});
test('fixed deposit is independent of credit multiplier but cannot be discounted or changed',()=>{
 const app={luxuryPackageSnapshot:snapshot()},input={monthlyFeeAmount:2999900,months:3,depositAmount:6000000,pricingMode:'STANDARD'};
 assert.equal(finalPlanPricing(app,input,8999700,{id:'ops',role:'OPERATIONS'}).depositAmount,6000000);
 assert.doesNotThrow(()=>assertFinalPricing(app,{...input,luxuryPackageSnapshot:snapshot()},8999700));
 for(const delta of [{monthlyFeeAmount:1},{depositAmount:1},{months:12},{pricingMode:'V2_ONE_YUAN'}])assert.throws(()=>finalPlanPricing(app,{...input,...delta},8999700,{id:'admin',role:'ADMIN'}),code('LUXURY_FIXED_PRICE'));
 assert.throws(()=>assertLuxuryPricing({...snapshot(),depositAmount:1},input),code('LUXURY_SNAPSHOT_INVALID'));
});
test('phase1 cannot create an order using incompatible monthly mileage billing',()=>{
 assert.throws(()=>assertLuxuryOrderReady({luxuryPackageSnapshot:snapshot()}),code('LUXURY_QUARTERLY_BILLING_NOT_READY'));
 assert.doesNotThrow(()=>assertLuxuryOrderReady({}));
});
test('public package whitelist does not expose source products, pool ids or internal record fields',()=>{
 const publicView=packagePublicView({...row,snapshot:snapshot(),revision:0,status:'PUBLISHED',createdBy:'staff',vehicles:[{id:'car-1',title:'样车',vin:'private',plateNumber:'private',reservedOrderId:'private'}]});
 assert.equal(publicView.monthlyFeeAmount,2999900);for(const value of ['createdBy','productVersionId','vehicleIds','vin','plateNumber','reservedOrderId'])assert.ok(!JSON.stringify(publicView).includes(value),value);
});
test('strict commands reject client price overrides, missing consent and revisions',()=>{
 assert.equal(submitInput.safeParse({packageVersionId:'p',preferredVehicleIds:[],consents:[],idempotencyKey:'abcdefgh'}).success,false);
 assert.equal(packageInput.safeParse({title:'豪华',description:'示例',productVersionId:'v',vehicleIds:['v'],revision:0,idempotencyKey:'abcdefgh',depositAmount:1}).success,false);
 assert.equal(confirmVehicleInput.safeParse({revision:0,vehicleId:'v',subscriptionPlanId:'s',idempotencyKey:'abcdefgh'}).success,false);
});
import {applicationView} from '../src/applications/applications';
test('approved luxury plan remains rejectable and explains confirmation gate',()=>{
 const dto=applicationView({id:'a',customerId:'c',vehicleId:'v',subscriptionPlanId:'p',profile:{},revision:1,status:'AWAITING_CONFIRMATION',luxuryPackageSnapshot:snapshot(),finalPlans:[{id:'fp',revision:1,reviewStatus:'APPROVED',contractMode:'ELECTRONIC',monthlyFeeAmount:2999900,depositAmount:6000000,months:3}],vehicle:{id:'v',title:'豪华车型'}});
 assert.deepEqual(dto.actions.map(a=>a.id),['reject']);assert.equal(dto.orderReadiness?.ready,false);assert.ok(dto.nextAction.includes('季度'));assert.equal(dto.finalPlan?.mileageText,'每季度4500公里，季度间不结转');
});
test('final quote cannot alter quarterly policy while reusing the original snapshot digest',()=>{
 const frozen=snapshot(),changed={...frozen,mileagePolicy:{...frozen.mileagePolicy,quarterAllowanceKm:9999}};
 assert.throws(()=>assertFinalPricing({luxuryPackageSnapshot:frozen},{monthlyFeeAmount:2999900,depositAmount:6000000,months:3,luxuryPackageSnapshot:changed},8999700),code('LUXURY_SNAPSHOT_INVALID'));
});
