import test from 'node:test';
import assert from 'node:assert/strict';
import {buildMaintenancePlan,validateMaintenancePlan,assertMaintenanceSource} from '../../../scripts/model-powertrain-maintenance.mjs';
const input=()=>({models:[{id:'m1',brand:'蔚来',name:'ET5',modelYear:2024,revision:2,powertrainType:null,vehicles:[{id:'v1',revision:5,powertrainType:'FUEL'}]},{id:'m2',brand:'极氪',name:'001',modelYear:null,revision:0,powertrainType:null,vehicles:[]},{id:'m3',brand:'兰博基尼',name:'Urus',modelYear:2018,revision:1,powertrainType:null,vehicles:[{id:'v2',revision:1,powertrainType:'PURE_ELECTRIC'}]}],unboundVehicles:[{id:'test',modelDefinitionId:null,brand:'虚拟验收',revision:1,powertrainType:null}],counts:{models:3,vehicles:3}});
test('one-time approved model classification includes bound cars and excludes unbound virtual record',()=>{
 const p=buildMaintenancePlan(input());assert.deepEqual(p.models.map(x=>x.powertrainType),['PURE_ELECTRIC','PURE_ELECTRIC','FUEL']);assert.deepEqual(p.vehicles.map(x=>[x.id,x.powertrainType]),[['v1','PURE_ELECTRIC'],['v2','FUEL']]);assert.equal(p.vehicles.some(x=>x.id==='test'),false);assert.equal(validateMaintenancePlan(p).hash,p.hash);
});
test('plan cannot silently change ids, powertrain, revisions or excluded records',()=>{
 const p=buildMaintenancePlan(input());for(const patch of [(v:any)=>v.models[2].powertrainType='PURE_ELECTRIC',(v:any)=>v.vehicles.push({id:'test',revision:1,powertrainType:'FUEL'}),(v:any)=>v.source.models[0].revision++]){const v=structuredClone(p);patch(v);assert.throws(()=>validateMaintenancePlan(v));}
});
test('all expected source revisions and bindings are checked before any maintenance update',()=>{
 const p=buildMaintenancePlan(input());assert.doesNotThrow(()=>assertMaintenanceSource(p,input()));
 for(const patch of [(v:any)=>v.models[0].revision++,(v:any)=>v.models[0].vehicles[0].revision++,(v:any)=>v.models[0].vehicles.pop(),(v:any)=>v.models[0].brand='未知新品牌',(v:any)=>v.unboundVehicles[0].powertrainType='FUEL']){const v=input();patch(v);assert.throws(()=>assertMaintenanceSource(p,v));}
});
test('unknown brands and duplicate vehicle/model identities cannot enter the approved backfill',()=>{
 const a=input();a.models[0].brand='新增品牌';assert.throws(()=>buildMaintenancePlan(a));
 const b=input();b.models[1].id=b.models[0].id;assert.throws(()=>buildMaintenancePlan(b));
 const c=input();c.models[2].vehicles[0].id=c.models[0].vehicles[0].id;assert.throws(()=>buildMaintenancePlan(c));
});
