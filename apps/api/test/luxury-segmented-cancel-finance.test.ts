import test from 'node:test';import assert from 'node:assert/strict';
import {cancelSegmentBills} from '../src/luxury-subscription/finance-cancellation';
test('cancellation never touches another customer segment',async()=>{await assert.rejects(cancelSegmentBills({}, {id:'o',customerId:'c'},{id:'s',orderId:'o',customerId:'other'},'staff',{costAmount:0,evidenceFileIds:[]}),(e:any)=>e.getResponse?.().error.code==='SEGMENT_CANCEL_SOURCE');});
