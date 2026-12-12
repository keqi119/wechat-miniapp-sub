import 'reflect-metadata';
import test from 'node:test';
import assert from 'node:assert/strict';
import {RequestMethod} from '@nestjs/common';
import {PATH_METADATA,METHOD_METADATA} from '@nestjs/common/constants';
import {LuxuryScenarioController} from '../src/luxury-scenarios/controller';
import {listSceneCatalog} from '../src/luxury-scenarios/catalog';
import {buildMainCarSnapshot} from '../src/luxury-maincar/policy';
import {versionSnapshot} from '../src/products/snapshot';

function fixture(){
 const actor={id:'reader',role:'OPERATIONS',authVersion:2,active:true},session={id:'admin-session',adminId:actor.id,authVersion:2,expiresAt:new Date('2099-01-01')};
 const docs=['usage-policy-luxury-maincar-quarter-v1','luxury-scene-policy-v1'].map((type,index)=>({id:index?'s':'q',type,content:'合成已核准规则',version:1,status:'PUBLISHED',confirmedBy:'reviewer',confirmedAt:new Date(0),publishedAt:new Date(0)}));
 const model={id:'model',brand:'合成品牌',name:'GT',modelYear:2026};
 const product={id:'product-version',productId:'product',version:1,status:'PUBLISHED',publishedBy:'reviewer',publishedAt:new Date(0),businessKind:'LUXURY_MAINCAR',configurationVersion:1,name:'合成主驾',months:3,minimumTermMonths:3,monthlyFeeAmount:4499900,mileagePerMonthKm:1500,excessMileagePriceAmount:250,energyDescription:'客户自付',conditions:'合成约定',vehicleIds:['private-stock'],modelDefinitionIds:[],items:[{kind:'BASE_SUBSCRIPTION'}]};
 const row:any={id:'offer-version',offerId:'offer',version:1,revision:1,status:'PUBLISHED',title:'合成GT',description:'车型承诺',category:'PERFORMANCE',modelDefinitionIds:['model'],yearMin:2026,yearMax:2026,conditionStandard:'已核准',vehicleIds:['private-stock'],productVersionId:product.id,policyDraft:{quarterPolicyDocumentId:'q',scenePolicyDocumentId:'s',specialRestrictions:'无额外限制',conditionLimits:{allowFireDamage:false,allowFloodDamage:false,allowStructuralDamage:false}}};
 row.snapshot=buildMainCarSnapshot(row,versionSnapshot(product),docs,[model]);
 const state={catalogReads:0,queries:[] as any[]};
 const tx:any={adminUser:{findUnique:async()=>actor},adminSession:{findUnique:async()=>session},
  mainCarOfferVersion:{groupBy:async()=>{state.catalogReads++;return[{offerId:'offer',_max:{version:1}}];},findMany:async({where,skip}:any)=>{state.queries.push(where);return skip||where.modelDefinitionIds?.has!=='model'?[]:[row];}},
  product:{findUnique:async()=>({luxuryPricingModelId:null})},productVersion:{findUnique:async()=>product},modelDefinition:{findMany:async()=>[model]},vehicle:{findMany:async()=>[]},legalDocument:{findMany:async({where}:any)=>where.type?[]:docs},
 };
 return{actor,session,tx,state,controller:new LuxuryScenarioController({serial:async(fn:any)=>fn(tx)} as any),request:{admin:actor,session:{id:session.id}},query:{modelDefinitionId:'model',page:1,pageSize:20}};
}
function adminMethod(controller:LuxuryScenarioController){const handler=(controller as any).adminCatalog;assert.equal(typeof handler,'function','admin scene catalog handler must be available');return handler.bind(controller);}

test('admin scene catalog exposes a GET route and reuses the customer scene projection without requiring a miniapp header',async()=>{
 const f=fixture(),handler=adminMethod(f.controller);
 const method=(LuxuryScenarioController.prototype as any).adminCatalog;
 assert.equal(Reflect.getMetadata(PATH_METADATA,method),'admin/luxury/scene-offers');assert.equal(Reflect.getMetadata(METHOD_METADATA,method),RequestMethod.GET);
 const result=await handler(f.request,f.query),sameSource=await listSceneCatalog(f.tx,f.query);
 assert.deepEqual(result,sameSource);assert.equal(result.items.length,1);assert.equal(result.items[0].monthlyFeeAmount,4499900);
 assert.deepEqual(result.items[0].modelDefinitionIds,['model']);assert.equal(Object.hasOwn(result.items[0],'vehicleIds'),false);
 assert.equal(result.items[0].inventory.days.length,30);
 assert.equal(result.items[0].blockers.some((item:any)=>item.code==='SCENE_TEMPLATE_REQUIRED'),true);
});
test('admin scene catalog rejects missing, expired, revoked and unauthorized staff sessions before reading catalog data',async()=>{
 for(const kind of ['missing','expired','revoked','forbidden']){
  const f=fixture(),handler=adminMethod(f.controller),req:any=f.request;
  if(kind==='missing')req.session=undefined;
  if(kind==='expired')f.session.expiresAt=new Date(0);
  if(kind==='revoked')f.actor.active=false;
  if(kind==='forbidden')f.actor.role='FIELD';
  await assert.rejects(handler(req,f.query),(error:any)=>[401,403].includes(error.getStatus?.()));
  assert.equal(f.state.catalogReads,0,kind);
 }
});
