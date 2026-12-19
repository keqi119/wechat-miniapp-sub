import test from 'node:test';
import assert from 'node:assert/strict';
import {exerciseFirstOrder,type MainCarCheck} from './maincar-first-journey';
import {exerciseCustomerExit} from './maincar-exit-journey';
import {missingDocuments} from './private-documents';
const skip=process.env.NODE_ENV!=='test'||missingDocuments('maincar','maincarR7','maincarR8','orderNotice');
test('直订同单 • 从选车到原路退还保证金，所有里程、暂停和换用按实交时刻计算',{skip},async t=>{
 const trace:MainCarCheck[]=[];
 await exerciseFirstOrder(t,false,{through:'CUSTOMER_CLOSED',directCheckout:true,async inspect(row){trace.push(row);}});
 assert.deepEqual(trace.map(s=>s.phase),['PAUSE_APPROVED','PAUSED','RESERVED','RESUMED','SCENE_OUT','SCENE_BACK','DUE_2','MONTH_2','DUE_3','MONTH_3','RETURNED','MATURITY','REFUND_READY','CLOSED']);
 assert.equal(new Set(trace.map(s=>s.orderId)).size,1);
 assert.match(trace[0].orderId,/^MC[0-9]{8}[A-F0-9]{16}$/);
 assert.ok(trace.every(s=>s.requestId===s.orderId));
 assert.equal(trace[1].paidMs,20*86400000);
 assert.equal(trace[1].receivedFen,11699700);
 assert.equal(trace[4].model,'Urus');
 assert.equal(trace[5].model,'488 Spider');
 assert.equal(trace[5].receivedFen,11699700+240009+80000);
 assert.equal(trace[10].usedMs,90*86400000);
 assert.equal(trace[13].orderStatus,'COMPLETED');
 assert.equal(trace[13].returnedFen,7799800);
 assert.equal(trace[13].receivedFen-trace[13].returnedFen,12019709);
});
for(const reason of ['PERSONAL','STATUTORY','EXPIRED'] as const){
 test('直订同单 • 10 天 697 公里，退出及退款 '+reason,{skip},t=>exerciseCustomerExit(t,reason,697,'CUSTOMER',true));
}
