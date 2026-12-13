import {test} from 'node:test';
import assert from 'node:assert/strict';
import {serialRefundNotification} from '../src/billing/refund-notifications';

test('同一收款下的退款通知逐个进事务，异常不吞下一条，不合并事实校验',async()=>{
 const db={},started:string[]=[];
 let done!:()=>void;const wait=new Promise<void>(ok=>{done=ok;});
 const first=serialRefundNotification(db,'p',async()=>{started.push('a');await wait;throw Error('失败后释放');});
 const duplicate=serialRefundNotification(db,'p',async()=>{started.push('b');return 2;});
 const next=serialRefundNotification(db,'p',async()=>{started.push('c');return 3;});
 await serialRefundNotification(db,'another',async()=>{started.push('other');});
 assert.deepEqual(started,['a','other']);
 done();await assert.rejects(first,/失败后释放/);assert.deepEqual(await Promise.all([duplicate,next]),[2,3]);
 assert.deepEqual(started,['a','other','b','c']);
 assert.equal(await serialRefundNotification(db,'p',async()=>4),4);
});
