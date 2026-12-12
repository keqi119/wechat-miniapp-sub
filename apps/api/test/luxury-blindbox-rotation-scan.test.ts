import {test} from 'node:test';
import assert from 'node:assert/strict';
import {HttpException} from '@nestjs/common';
import {scanRotationBatch,rotationScanEnabled,lostRotationSupply,RotationSweep} from '../src/luxury-blindbox/rotation-notice-scan';

test('worker cannot start during tests or when draw transactions have not opened',()=>{
 assert.equal(rotationScanEnabled('test','true'),false);
 assert.equal(rotationScanEnabled('production',undefined),false);
 assert.equal(rotationScanEnabled('production','1'),false);
 assert.equal(rotationScanEnabled('production','true'),true);
});
test('advance past a broken record, visit the tail and wrap for a retry',async()=>{
 const work=['a','b','c','d'].map(id=>({id,orderId:'order-'+id}));
 const seen:string[]=[];
 const store={
  list:async(after:string|undefined,limit:number)=>work.filter(item=>!after||item.id>after).slice(0,limit),
  check:async(item:typeof work[number])=>{seen.push(item.orderId);if(item.id==='b')throw Error('temporary');},
 };
 const one=await scanRotationBatch(store,undefined,3);
 assert.deepEqual(one,{after:'c',failed:1});
 assert.deepEqual(await scanRotationBatch(store,one.after,3),{after:undefined,failed:0});
 assert.deepEqual(seen,['order-a','order-b','order-c','order-d']);
 assert.deepEqual(await scanRotationBatch(store,undefined,2),{after:'b',failed:1});
});
test('do not overlap ticks, do not skip a batch on read failure',async()=>{
 let release!:()=>void;
 let count=0;
 const cursors:(string|undefined)[]=[];
 const sweep=new RotationSweep(async cursor=>{
  cursors.push(cursor);
  if(++count===1)await new Promise<void>(r=>{release=r;});
  if(count===2)throw Error('db');
  return {after:'k',failed:0};
 });
 const first=sweep.run();
 await sweep.run();
 assert.deepEqual(cursors,[undefined]);
 release();await first;
 await assert.rejects(sweep.run(),/db/);
 await sweep.run();
 assert.deepEqual(cursors,[undefined,'k','k']);
});
test('only a verified supply loss withdraws a notice, never a database outage',()=>{
 const failure=(code:string,status=409)=>new HttpException({error:{code}},status);
 assert.ok(lostRotationSupply(failure('BLIND_BOX_HOLD_CHANGED')));
 assert.ok(lostRotationSupply(failure('BLIND_BOX_NO_STOCK')));
 assert.equal(lostRotationSupply(failure('BLIND_BOX_HOLD_CHANGED',503)),false);
 assert.equal(lostRotationSupply(failure('FORBIDDEN',403)),false);
 assert.equal(lostRotationSupply(Error('unavailable')),false);
});
