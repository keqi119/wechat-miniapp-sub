import test from 'node:test';
import assert from 'node:assert/strict';
import {initializeSegmentUsage,completeSegmentUsageReturn} from '../src/usage/segmented';
test('segment hooks refuse cross-customer physical events before mutating usage',async()=>{
 const tx:any={}; const order={id:'o',customerId:'c'},segment={id:'s',orderId:'o',customerId:'c'},event={id:'e',orderId:'o',customerId:'other'};
 await assert.rejects(initializeSegmentUsage(tx,order,segment,event),(e:any)=>e.getResponse?.().error.code==='USAGE_SEGMENT_SOURCE');
 await assert.rejects(completeSegmentUsageReturn(tx,order,segment,event),(e:any)=>e.getResponse?.().error.code==='USAGE_SEGMENT_SOURCE');
});
