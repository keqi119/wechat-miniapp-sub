import test from 'node:test';
import assert from 'node:assert/strict';
import {LuxuryController} from '../src/luxury/controller';
import {buildPackageSnapshot} from '../src/luxury/policy';
import {versionSnapshot} from '../src/products/snapshot';
const code=(expected:string)=>(e:any)=>e.getResponse?.().error?.code===expected;
function fixture(status='RETIRED',changed=false){
 const version={id:'pv',productId:'p',version:1,name:'豪华',configurationVersion:1,status,minimumTermMonths:3,months:3,monthlyFeeAmount:2999900,mileagePerMonthKm:1500,excessMileagePriceAmount:150,energyDescription:'自付',conditions:'产品适用条件',vehicleIds:['v'],modelDefinitionIds:[],items:[{kind:'BASE_SUBSCRIPTION',position:0}]};
 const row:any={id:'lv',packageId:'l',version:1,title:'豪华',description:'季度套餐',productVersionId:version.id,vehicleIds:['v'],revision:1,status:'PUBLISHED'};row.snapshot=buildPackageSnapshot(row,versionSnapshot(version));if(changed)version.conditions='来源被改变';
 const tx:any={luxuryPackageVersion:{findFirst:async()=>row,findMany:async()=>[row]},productVersion:{findUnique:async()=>version},vehicle:{findMany:async()=>[]},customerSession:{findUnique:async()=>({customerId:'customer',expiresAt:new Date(Date.now()+10000)})},$queryRaw:async()=>[],archiveCommand:{findUnique:async()=>null},luxuryApplication:{count:async()=>0},application:{count:async()=>0},legalDocument:{findFirst:async()=>{throw new Error('must reject unavailable source before consent processing');}}};
 return{tx,row,controller:new LuxuryController({serial:async(fn:any)=>fn(tx)} as any)};
}
for(const [status,changed] of [['RETIRED',false],['SUSPENDED',false],['PUBLISHED',true]] as const){
 test(`source ${status}, changed=${changed}: public fails closed and new application is rejected`,async()=>{
  const f=fixture(status,changed),dto=await f.controller.publicPackage('lv');assert.equal(dto.canApply,false);assert.equal(dto.applicationReadiness.ready,false);assert.equal(dto.applicationReadiness.blockers[0].code,'LUXURY_PACKAGE_UNAVAILABLE');assert.equal(JSON.stringify(dto).includes('productVersionId'),false);
  await assert.rejects(f.controller.submit({packageVersionId:'lv',preferencesNonbindingAccepted:true,preferredVehicleIds:[],consents:[{documentId:'a',version:1}],idempotencyKey:'new-request'},{customer:{id:'customer'},session:{id:'session'}}),code('LUXURY_PACKAGE_UNAVAILABLE'));
 });
}
test('valid published source stays available; infrastructure errors propagate instead of presenting false availability',async()=>{
 const f=fixture('PUBLISHED');assert.equal((await f.controller.publicPackage('lv')).canApply,true);f.tx.productVersion.findUnique=async()=>{throw new Error('database read failed');};await assert.rejects(f.controller.publicPackage('lv'),/database read failed/);
});
