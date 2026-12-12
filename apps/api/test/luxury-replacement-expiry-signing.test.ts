import test from 'node:test';
import assert from 'node:assert/strict';
import {terminalSceneCustody} from '../src/luxury-scenarios/terminal-return';

test('the 06 gate looks for collected provider replacements on this customer order only',async()=>{
 const order={id:'order',customerId:'customer'};
 const tx={orderChange:{findFirst:async({where}:any)=>{
  assert.equal(where.orderId,order.id);
  assert.equal(where.customerId,order.customerId);
  assert.deepEqual(where.scenario,{reason:'PROVIDER_REPLACEMENT'});
  assert.equal(where.leg,'RETURN');
  assert.equal(where.status,'CANCELLED');
  assert.deepEqual(where.returnHandoverId,{not:null});
  return null;
 }}};
 assert.equal(await terminalSceneCustody(tx,order,'PROVIDER_REPLACEMENT'),null);
});
