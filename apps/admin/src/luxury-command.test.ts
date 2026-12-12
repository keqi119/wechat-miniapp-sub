import test from 'node:test';
import assert from 'node:assert/strict';
import {ApiError} from './core.ts';
import {LuxuryCommand,firstVehiclePayload} from './luxury-command.ts';
test('first vehicle confirmation retains both authoritative revisions and rejects absent plan',()=>{
 assert.deepEqual(firstVehiclePayload({revision:3},{id:'v',revision:7},'p'),{revision:3,vehicleId:'v',vehicleRevision:7,subscriptionPlanId:'p'});
 assert.throws(()=>firstVehiclePayload({revision:3},{id:'v'},'p'));
 assert.throws(()=>firstVehiclePayload({revision:3},{id:'v',revision:7},''));
});
test('unknown mutation freezes exact input and key; successful receipt readback never resends',async()=>{
 const command=new LuxuryCommand(),calls:unknown[]=[];let first=true,readFail=true;
 const request=async(_path:string,options:{body:Record<string,unknown>})=>{calls.push(options.body);if(first){first=false;throw new ApiError('timeout');}return {id:'result'};};
 const read=async()=>{if(readFail){readFail=false;throw new Error('offline');}};
 await assert.rejects(command.execute('/admin/luxury/packages',{title:'one'},request,read));assert.equal(command.phase,'unknown');
 await assert.rejects(command.execute('/wrong',{title:'changed'},request,read));assert.equal(command.phase,'readback');
 await command.execute('/wrong',{},request,read);assert.equal(calls.length,2);assert.deepEqual(calls[0],calls[1]);assert.equal(command.phase,'idle');
});
test('conflict cannot silently replace revision and session revoke clears pending mutation',async()=>{
 const command=new LuxuryCommand();
 await assert.rejects(command.execute('/x',{revision:1},async()=>{throw new ApiError('conflict',409);},async()=>{}));
 assert.equal(command.phase,'conflict');await assert.rejects(command.execute('/x',{revision:2},async()=>({}),async()=>{}));
 command.dispose();assert.equal(command.hasPending,false);assert.equal(command.phase,'idle');
});
