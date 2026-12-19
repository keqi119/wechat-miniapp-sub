import test from 'node:test';
import assert from 'node:assert/strict';
import {readLuxuryPlatformReadiness} from '../src/luxury-maincar/platform-readiness';
import {canonicalHash} from '../src/customers/types';

test('global readiness reports each unconfigured sales gate separately without authorizing existing-order actions',async()=>{
 const tx={mainCarOfferVersion:{findMany:async()=>[]},legalDocument:{findMany:async()=>[],findFirst:async()=>null}};
 const view=await readLuxuryPlatformReadiness(tx,{maincarEnabled:false,sceneEnabled:false});
 assert.equal(view.catalog.ready,false);
 assert.equal(view.maincarTransactions.ready,false);
 assert.equal(view.scenarioTransactions.ready,false);
 assert.ok(view.maincarTransactions.blockers.some(b=>b.code==='MAINCAR_TRANSACTIONS_DISABLED'));
 assert.ok(view.scenarioTransactions.blockers.some(b=>b.code==='SCENE_TRANSACTIONS_DISABLED'));
 assert.equal(view.scope,'GLOBAL_CONFIGURATION');
 assert.equal(view.orderVerificationRequired,true);
 assert.deepEqual(view.documentDraftGroups,{maincar:true,maincarR7:true,maincarR8:true,orderNotice:true,notice:true,maincarNotice:true});
 assert.equal(view.existingFulfillmentAffected,false);
 const enabled=await readLuxuryPlatformReadiness(tx,{maincarEnabled:true,sceneEnabled:true});
 assert.equal(enabled.maincarTransactions.ready,false,'rollout alone never replaces approved source documents');
 assert.equal(enabled.scenarioTransactions.ready,false);
});

test('global readiness reports a malformed published source without leaking validation data or hiding infrastructure errors',async()=>{
 const frozen={schema:'LUXURY_MAINCAR_V1',months:3,depositKind:'FIXED',depositAmount:6000000,mileagePolicy:{quarterAllowanceKm:4500,policyVersion:'LUXURY_MAINCAR_QUARTER_V1'},scenePolicy:{policyVersion:'LUXURY_SCENE_V1'}};
 const tx={mainCarOfferVersion:{findMany:async()=>[{id:'broken',offerId:'offer',snapshot:{...frozen,snapshotHash:canonicalHash(frozen)}}]},productVersion:{findUnique:async()=>({status:'PUBLISHED',businessKind:'LUXURY_MAINCAR',publishedBy:'reviewer',publishedAt:new Date(),months:3,minimumTermMonths:3})},legalDocument:{findMany:async()=>[],findFirst:async()=>null}};
 const view=await readLuxuryPlatformReadiness(tx,{maincarEnabled:true,sceneEnabled:true});
 assert.deepEqual(view.catalog.offers,[{id:'broken',ready:false,blockers:[{code:'MAINCAR_SOURCE_INVALID',message:'已发布车型商品或政策来源无效，请核对版本'}]}]);
 assert.equal(view.catalog.ready,false);assert.equal(view.maincarTransactions.ready,false);assert.equal(view.scenarioTransactions.ready,false);
 tx.mainCarOfferVersion.findMany=async()=>{throw new Error('source database unavailable');};
 await assert.rejects(readLuxuryPlatformReadiness(tx),/source database unavailable/);
});
