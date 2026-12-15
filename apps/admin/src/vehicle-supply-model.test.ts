import test from 'node:test';
import assert from 'node:assert/strict';
import {supplyHref,supplyTarget,checkSupplyVehicle} from './vehicle-supply-model.ts';
test('legacy vehicle listing with an explicit model goes directly to its own stock desk',()=>{
 const base='#vehicles?record=car&view=listing';
 const target=base+'&productLine=LUXURY_MAINCAR&g_productVersionId=price-2';
 assert.deepEqual(supplyTarget(target+'&returnTo=%23vehicles'),{vehicleId:'car',line:'LUXURY_MAINCAR',versionId:'price-2'});
 assert.equal(supplyTarget(base),null);
 for(const wrong of [target+'&record=other',target+'&productLine=LUXURY_MAINCAR',target+'&g_productVersionId=price-1',
  target+'&versionId=price-2',target.replace('price-2','../bad'),target.replace('price-2',''),target+'&view=overview',
  base+'&productLine=OTHER'])assert.equal(supplyTarget(wrong),'invalid');
 assert.equal(supplyTarget(target.replace('view=listing','view=overview')),null);
});
test('separate per-car routes keep a version without hijacking old goods records',()=>{
 const ev=supplyHref('ev','STANDARD_SUBSCRIPTION'),main=supplyHref('m','LUXURY_MAINCAR','v3');
 assert.equal(ev,'#goods?record=ev&view=vehicle');
 assert.equal(main,'#luxury-inventory?record=m&view=supply&versionId=v3');
 assert.deepEqual(supplyTarget(main+'&returnTo=%23vehicles%3Frecord%3Dm'),{vehicleId:'m',line:'LUXURY_MAINCAR',versionId:'v3'});
 assert.deepEqual(supplyTarget(ev),{vehicleId:'ev',line:'STANDARD_SUBSCRIPTION'});
 for(const hash of ['#goods?record=slot','#vehicles?record=m&view=listing','#luxury-inventory?modelId=m','#goods?record=car&view=supply','#luxury-inventory?record=car&view=vehicle'])assert.equal(supplyTarget(hash),null);
 for(const hash of [ev+'&record=other',ev+'&versionId=v',main+'&versionId=another',main+'&view=vehicle','#goods?view=vehicle&record=..%2Fb','#luxury-inventory?view=supply'])assert.equal(supplyTarget(hash),'invalid');
});
test('read only the exact car with a confirmed powertrain for electric, never let inventory redirect the vehicle',()=>{
 const base={id:'car',title:'Test',status:'PUBLISHED',revision:2};
 for(const powertrainType of ['PURE_ELECTRIC','RANGE_EXTENDED'])assert.equal(checkSupplyVehicle({...base,powertrainType},'car','STANDARD_SUBSCRIPTION').id,'car');
 for(const powertrainType of ['FUEL','HYBRID',null,undefined])assert.throws(()=>checkSupplyVehicle({...base,powertrainType},'car','STANDARD_SUBSCRIPTION'),/电车/);
 for(const partial of [{id:'another'},{revision:-1},{revision:undefined},{status:'UNKNOWN'}])assert.throws(()=>checkSupplyVehicle({...base,...partial},'car','LUXURY_MAINCAR'));
 assert.equal(checkSupplyVehicle({...base,status:'UNPUBLISHED',powertrainType:'FUEL'},'car','LUXURY_MAINCAR').id,'car');
});
