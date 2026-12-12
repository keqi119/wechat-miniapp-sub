import test from 'node:test';
import assert from 'node:assert/strict';
import {requireResolvedSceneSigning} from '../src/luxury-scenarios/exception-evidence';
import {restorationChoiceOpen} from '../src/luxury-scenarios/exception-amendments';

const booking={id:'b',orderId:'o',customerId:'customer',returnDisposition:'RESTORE_MAINCAR',closedAt:null,serviceEndAt:new Date(200)};
function signing(status:string,stopStatus:string,attempted:boolean,changes:Record<string,unknown>={}){
 const task={id:'t',status:'WITHDRAWN',withdrawnAt:new Date(),parties:[{attemptedAt:attempted?new Date():null}],legalCompletedAt:null,stoppedEvidenceId:null,stopStatus,archiveVersion:{archive:{subjectId:'q'}},...changes};
 return {orderChange:{findMany:async()=>[{id:'amendment',kind:'LUXURY_SCENE_AMENDMENT',status:'CANCELLED'}]},delayQuote:{findMany:async()=>[{id:'q',changeId:'amendment'}]},
  contract:{findMany:async()=>[{status,delayQuoteId:'q',electronicTask:task}]},electronicSigningTask:{findMany:async()=>[task]}};
}
test('a cancelled amendment retains its original contract status after verified signing shutdown',async()=>{
 for(const c of ['REJECTED','DRAFT','PENDING'])await requireResolvedSceneSigning(signing(c,'STOPPED_LOCAL_ONLY',false),booking);
 await requireResolvedSceneSigning(signing('PENDING','PROVIDER_CLOSED',true),booking);
});
test('an unverified channel outcome or a historical signing completion blocks release',async()=>{
 for(const f of [signing('PENDING','NEEDS_REVIEW',true),signing('DRAFT','STOPPED_LOCAL_ONLY',true),signing('PENDING','PROVIDER_CLOSED',true,{legalCompletedAt:new Date()}),signing('DRAFT','STOPPED_LOCAL_ONLY',false,{stoppedEvidenceId:'proof'})])await assert.rejects(requireResolvedSceneSigning(f,booking));
 const f=signing('PENDING','PROVIDER_CLOSED',true);const history=await f.electronicSigningTask.findMany();
 f.electronicSigningTask.findMany=async()=>[...history,{...history[0],id:'old',stopStatus:'NEEDS_REVIEW'}];
 await assert.rejects(requireResolvedSceneSigning(f,booking));
});
test('only a surviving restoration obligation permits a new temporary choice',()=>{
 for(const disposition of ['END_SUBSCRIPTION','PERMANENT_MAINCAR_CHANGE'])assert.equal(restorationChoiceOpen(booking,[],disposition,100),false);
 assert.equal(restorationChoiceOpen(booking,[],'RESTORE_MAINCAR',100),true);
 assert.equal(restorationChoiceOpen({...booking,closedAt:new Date()},[],'RESTORE_MAINCAR',100),false);
});
