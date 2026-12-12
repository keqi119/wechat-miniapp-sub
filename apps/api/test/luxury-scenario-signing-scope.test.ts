import test from 'node:test';
import assert from 'node:assert/strict';
import {sceneSigningScopeSupported} from '../src/luxury-scenarios/scene-template';
test('confirmation requires every actual owner to match the supported signed original party',()=>{
 const source={mainOwnerId:'owner-a',candidates:[{role:'OUTBOUND',ownerId:'owner-a'},{role:'RETURN',ownerId:'owner-a'}]},parties=[{role:'OWNER',partyId:'owner-a'}];
 assert.equal(sceneSigningScopeSupported(source,parties),true);
 assert.equal(sceneSigningScopeSupported({...source,candidates:[{role:'OUTBOUND',ownerId:'owner-b'}]},parties),false);
 assert.equal(sceneSigningScopeSupported({...source,candidates:[source.candidates[0],{role:'RETURN',ownerId:'owner-b'}]},parties),false);
 assert.equal(sceneSigningScopeSupported({...source,candidates:[source.candidates[0]]},parties),true);
 assert.equal(sceneSigningScopeSupported(source,[{role:'OWNER',partyId:'owner-b'}]),false);
 assert.equal(sceneSigningScopeSupported({...source,candidates:[]},parties),false);
 assert.equal(sceneSigningScopeSupported({},[]),false);
});
