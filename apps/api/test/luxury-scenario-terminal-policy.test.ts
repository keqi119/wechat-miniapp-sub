import test from 'node:test';
import assert from 'node:assert/strict';
import {isVerifiedNormalExpiry} from '../src/luxury-scenarios/terminal-expiry-policy';
test('early custody qualifies only with a verified scene natural expiry at the exact service end',()=>{
 const end=new Date(2000),early={kind:'SCENE_RETURN',receivedAt:new Date(1999)};
 assert.equal(isVerifiedNormalExpiry(early,end),false);
 assert.equal(isVerifiedNormalExpiry({...early,naturalExpiryAt:new Date(2000)},end),true);
 assert.equal(isVerifiedNormalExpiry({...early,naturalExpiryAt:new Date(1900)},end),false);
 assert.equal(isVerifiedNormalExpiry({...early,kind:'RETURN',naturalExpiryAt:end},end),false);
 assert.equal(isVerifiedNormalExpiry({kind:'RETURN',receivedAt:end},end),true);
});
