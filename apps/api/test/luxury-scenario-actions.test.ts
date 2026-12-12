import {test} from 'node:test';
import assert from 'node:assert/strict';
import {customerScenarioActions} from '../src/luxury-scenarios/fulfillment-actions';
test('customer actions reflect expiry, eligibility and pending in-service signatures',()=>{
 const state={closed:false,confirmed:false,outboundStatus:'AWAITING_CONFIRMATION',pending:true,sameOwner:true,expired:false,pendingAmendment:false,returnAvailable:false,naturalExpiry:false};
 assert.deepEqual(customerScenarioActions(state).availableActions,['CONFIRM','CANCEL']);
 assert.deepEqual(customerScenarioActions({...state,sameOwner:false}).availableActions,['CANCEL']);
 assert.equal(customerScenarioActions({...state,expired:true}).blockers[0].code,'SCENE_QUOTE_EXPIRED');
 assert.deepEqual(customerScenarioActions({...state,pending:false,confirmed:true,returnAvailable:true}).availableActions,['CONFIRM_RETURN']);
 assert.deepEqual(customerScenarioActions({...state,pending:false,confirmed:true,returnAvailable:true,pendingAmendment:true}).availableActions,[]);
});
