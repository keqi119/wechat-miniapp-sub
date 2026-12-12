import assert from 'node:assert/strict';
import test from 'node:test';
import {blindBoxSupplyWindows,viableInitialVehicles} from '../src/luxury-blindbox/supply-cycles';

const start=new Date('2026-11-01T03:42:00Z'),hour=3600000;
test('split only R4 stock windows, retaining the short final interval and exact Shanghai handover time',()=>{
 const segment={startsAt:start,endsAt:new Date(+start+1441*hour)};
 assert.deepEqual(blindBoxSupplyWindows('BLIND_BOX_R4',segment).map(w=>(+w.endsAt-+w.startsAt)/hour),[720,720,1]);
 assert.deepEqual(blindBoxSupplyWindows('BLIND_BOX_V1_9',segment),[segment]);
 assert.equal(blindBoxSupplyWindows('BLIND_BOX_R4',{...segment,endsAt:new Date(+start+720*hour)}).length,1);
});
test('full-path feasibility permits A-B-A but removes first choices that would strand any later window',()=>{
 assert.deepEqual(viableInitialVehicles([['A','B'],['B'],['A']]),['A']);
 assert.deepEqual(viableInitialVehicles([['A'],['A'],['B']]),[]);
 assert.deepEqual(viableInitialVehicles([['A','B'],['A'],['A']]),[]);
 assert.deepEqual(viableInitialVehicles([['A','B'],[],['C']]),[]);
 assert.deepEqual(viableInitialVehicles([['B','A'],['A','B']]),['B','A']);
});
