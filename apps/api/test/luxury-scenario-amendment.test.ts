import {test} from 'node:test';
import assert from 'node:assert/strict';
import {DAY_MS} from '../src/luxury-scenarios/pricing-types';

test('R4 proposal and replay both extend the exclusive authority instant without rewriting the original or a historical lease',async()=>{
 const {amendedSceneLessor}=await import('../src/luxury-scenarios/amendment-policy');
 const through=Date.parse('2026-12-10T00:00:00+08:00');
 const historical={leaseRange:{startDate:'2026-12-03',endDate:'2026-12-06'},ownerId:'synthetic'};
 const signed={...historical,authorityPeriod:{startsAt:'2026-12-03T00:00:00+08:00',endsAt:'2026-12-07T00:00:00+08:00'},
  luxuryTerm:{number:'C03',endsAt:'2027-01-01T00:00:00+08:00'}};
 const original=structuredClone(signed);
 const updated=amendedSceneLessor(signed,through);
 assert.deepEqual(updated,{...signed,authorityPeriod:{...signed.authorityPeriod,endsAt:'2026-12-09T16:00:00.000Z'},
  leaseRange:{...historical.leaseRange,endDate:'2026-12-09'}});
 assert.deepEqual(signed,original);
 assert.deepEqual(amendedSceneLessor(historical,through+1),{...historical,leaseRange:{...historical.leaseRange,endDate:'2026-12-10'}});
});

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
