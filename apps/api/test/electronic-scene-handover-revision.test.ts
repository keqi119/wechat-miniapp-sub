import test from 'node:test';
import assert from 'node:assert/strict';
import {electronicSceneRevisionFacts} from '../src/vehicle-changes/handovers';

const code=(value:string)=>(error:any)=>error.getResponse?.().error?.code===value;
test('scene objection revision rejects another execution mode, an unobjected record, or a non-scene change',async()=>{
 const tx={orderChange:{findUnique:async()=>({kind:'VEHICLE_CHANGE'})}};
 await assert.rejects(electronicSceneRevisionFacts(tx,{executionMode:'OFFLINE',status:'OBJECTION_SUBMITTED'},{}),code('HANDOVER_NOT_READY'));
 await assert.rejects(electronicSceneRevisionFacts(tx,{executionMode:'ELECTRONIC',status:'PUBLISHED'},{}),code('HANDOVER_NOT_READY'));
 await assert.rejects(electronicSceneRevisionFacts(tx,{executionMode:'ELECTRONIC',status:'OBJECTION_SUBMITTED',changeId:'ordinary-change'},{}),code('SCENE_LEG_REQUIRED'));
});
