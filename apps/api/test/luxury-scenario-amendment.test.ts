import {test} from 'node:test';
import assert from 'node:assert/strict';
import {DAY_MS} from '../src/luxury-scenarios/pricing-types';

test('a signed extension keeps the agreed start and calculates only additional approved days',async()=>{
 const {extensionCharge}=await import('../src/luxury-scenarios/amendment-policy');
 const start=Date.parse('2026-10-01T00:00:00Z'),due=start+3*DAY_MS,end=due+2*DAY_MS;
 const b={reason:'CUSTOMER_SCENE',startAt:new Date(start),serviceEndAt:new Date(end+20*DAY_MS)};
 assert.deepEqual(extensionCharge(b,due,end,20000),{fromAt:due,toAt:end,days:2,dailyUpgradeFen:20000,amountFen:40000});
 for(const date of [due,due-1,end+1,start+15*DAY_MS,+b.serviceEndAt+DAY_MS])assert.throws(()=>extensionCharge(b,due,date,20000));
 assert.equal(extensionCharge({...b,reason:'PROVIDER_REPLACEMENT'},due,due+3600000,0).amountFen,0);
});

test('changing only database identifiers does not replace the promised main-car model or condition',async()=>{
 const {mainCarPromiseChanged}=await import('../src/luxury-scenarios/amendment-policy');
 const original={models:[{id:'old',brand:'Test',name:'GT',modelYear:2024}],yearMin:2023,yearMax:2024,conditionLimits:{allowFireDamage:false},conditionStandard:'checked',specialRestrictions:'none'};
 assert.equal(mainCarPromiseChanged(original,{...original,models:[{...original.models[0],id:'alias'}]}),false);
 assert.equal(mainCarPromiseChanged(original,{...original,models:[{...original.models[0],name:'Touring'}]}),true);
});
