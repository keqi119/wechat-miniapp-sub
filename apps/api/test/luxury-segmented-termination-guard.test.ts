import test from 'node:test';
import assert from 'node:assert/strict';
import {terminationAllowsNewSegment} from '../src/luxury-subscription/termination-guard';

const record={state:'PROPOSED'},facts:any[]=[],pending={status:'PREPARED',withdrawnAt:null,parties:[{attemptedAt:null,status:'PENDING'}]};
test('pending and effective whole-contract termination block further segments',()=>{
 assert.equal(terminationAllowsNewSegment(record,facts,[]),false);
 assert.equal(terminationAllowsNewSegment({state:'VERIFIED'},facts,[]),false);
 assert.equal(terminationAllowsNewSegment({state:'REJECTED'},[{kind:'EFFECTIVE'}],[]),false);
 assert.equal(terminationAllowsNewSegment({state:'REJECTED'},facts,[]),true);
 assert.equal(terminationAllowsNewSegment(record,facts,[pending]),false);
});
test('withdrawal resolves only never-attempted tasks or verified channel closure',()=>{
 const withdrawn={...pending,status:'WITHDRAWN',withdrawnAt:new Date(),stopStatus:'STOPPED_LOCAL_ONLY'};
 assert.equal(terminationAllowsNewSegment(record,facts,[withdrawn]),true);
 const attempted={...withdrawn,parties:[{attemptedAt:new Date(),status:'PENDING'}]};
 assert.equal(terminationAllowsNewSegment(record,facts,[attempted]),false);
 assert.equal(terminationAllowsNewSegment(record,facts,[{...attempted,stopStatus:'PROVIDER_CLOSED'}]),true);
 assert.equal(terminationAllowsNewSegment(record,facts,[{...attempted,withdrawnAt:null,retiredAt:new Date(),stopStatus:'PROVIDER_CLOSED'}]),false);
 assert.equal(terminationAllowsNewSegment({state:'REJECTED'},facts,[attempted]),false);
 assert.equal(terminationAllowsNewSegment(record,facts,[withdrawn,attempted]),false);
});
test('later withdrawal cannot erase actual whole agreement signing',()=>{
 const stopped={...pending,status:'WITHDRAWN',withdrawnAt:new Date(),stopStatus:'PROVIDER_CLOSED'};
 for(const change of [{legalCompletedAt:new Date()},{archivedAt:new Date()},{status:'SIGNED'},{parties:[{status:'SIGNED'},{status:'SIGNED'},{status:'SIGNED'}]}])assert.equal(terminationAllowsNewSegment(record,facts,[{...stopped,...change}]),false);
 assert.equal(terminationAllowsNewSegment(record,facts,[{...stopped,parties:undefined}]),false);
});
