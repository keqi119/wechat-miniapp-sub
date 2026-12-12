import test from 'node:test';
import assert from 'node:assert/strict';
import {terminationAmountCase} from '../src/luxury-scenarios/terminal-expiry-policy';
test('a verified provider natural expiry uses its own amount source after unsuccessful 06, retaining effective and ordinary cases',()=>{
 const pin={scope:'ACTUAL_SERVICE',periods:[{endDate:'2020-01-02'}]},c={kind:'SCENE_RETURN',terminalBasis:'SCENE_REPLACEMENT_NATURAL_EXPIRY',naturalExpiryAt:new Date('2020-01-02T00:00:00+08:00')},s={facts:[{kind:'CONFIRMED'}]},effective={facts:[{kind:'EFFECTIVE'}]};
 assert.equal(terminationAmountCase(pin,c,s),null);assert.equal(terminationAmountCase(pin,c,effective),effective);
 assert.equal(terminationAmountCase(pin,{...c,terminalBasis:null},s),s);
 assert.equal(terminationAmountCase(pin,{...c,naturalExpiryAt:new Date(0)},s),s);
});
