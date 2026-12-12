import test from 'node:test';
import assert from 'node:assert/strict';
import {goodsView} from '../src/goods/service';
import {CatalogController} from '../src/catalog/catalog';
import {versionSnapshot} from '../src/products/snapshot';
import {canonicalHash} from '../src/customers/types';

test('goods metadata retains the exact product business kind and vehicle model for scoped product choices',()=>{
 for(const businessKind of ['STANDARD_SUBSCRIPTION','LUXURY_MAINCAR','LUXURY_LEGACY',null,undefined]){
  const view=goodsView({id:'goods',vehicleId:'vehicle',inspectionSnapshots:[],vehicle:{id:'vehicle',modelDefinitionId:'model-2026'},productVersion:{id:'version',businessKind}});
  assert.equal(view.productVersion.businessKind,businessKind??null);
  assert.equal(view.vehicle.modelDefinitionId,'model-2026');
 }
 const historical=goodsView({id:'legacy',vehicleId:'vehicle',inspectionSnapshots:[],vehicle:{id:'vehicle'},productVersion:null});
 assert.equal(historical.productVersion.businessKind,null);
 assert.equal(historical.vehicle.modelDefinitionId,null);
});

function car(id:string,kinds:string[]){
 const vehicle:any={id,title:'合成车辆 '+id,brand:'合成品牌',model:'合成车型',year:2026,city:'上海',mileageKm:100,status:'PUBLISHED',catalogPublished:true,holdId:'synthetic-held',modelDefinitionId:'model-2026',createdAt:new Date('2026-01-01'),mediaFileIds:[],plans:[]};
 vehicle.plans=kinds.map((businessKind,index)=>{
  const months=businessKind==='LUXURY_MAINCAR'?3:12;
  const version={id:id+'-version-'+index,productId:id+'-product-'+index,version:1,status:'PUBLISHED',businessKind,configurationVersion:1,name:'合成方案',months,minimumTermMonths:months,monthlyFeeAmount:businessKind==='LUXURY_MAINCAR'?4499900:198000,mileagePerMonthKm:1500,excessMileagePriceAmount:150,energyDescription:'客户自付',conditions:'合成约定',vehicleIds:[id],modelDefinitionIds:[],items:[{kind:'BASE_SUBSCRIPTION'}]};
  const snapshot=versionSnapshot(version),planId=id+'-plan-'+index;
  return{id:planId,vehicleId:id,productVersionId:version.id,active:true,productVersion:version,listing:{id:id+'-goods-'+index,revision:1,vehicleId:id,subscriptionPlanId:planId,productVersionId:version.id,status:'PUBLISHED',visible:true,source:'EXPLICIT',snapshot,productSourceHash:canonicalHash(snapshot),inspectionSnapshots:[]}};
 });
 return vehicle;
}

test('the standard public directory and direct detail exclude luxury plans even when a vehicle serves both businesses',async()=>{
 const rows=[car('standard',['STANDARD_SUBSCRIPTION']),car('luxury',['LUXURY_MAINCAR']),car('shared',['STANDARD_SUBSCRIPTION','LUXURY_MAINCAR'])];
 // Persistence deliberately returns mixed plans, so the real catalog boundary must isolate them.
 const db:any={vehicle:{findMany:async()=>rows,findFirst:async({where}:any)=>rows.find(row=>row.id===where.id)},luxuryPackageVersion:{findMany:async()=>[]}};
 const controller=new CatalogController(db);
 const page=await controller.vehicles({});
 assert.deepEqual(page.items.map((item:any)=>item.id),['standard','shared']);assert.equal(page.total,2);
 const detail=await controller.vehicle('shared');
 assert.equal(detail.plans.length,1);assert.equal(detail.plans[0].id,'shared-plan-0');assert.equal(detail.vehicle.minFeeAmount,198000);
 await assert.rejects(controller.vehicle('luxury'),(error:any)=>error.getStatus?.()===404);
});
