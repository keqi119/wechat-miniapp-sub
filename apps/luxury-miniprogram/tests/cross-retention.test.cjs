const test=require('node:test');
const assert=require('node:assert/strict');
const {retentionRow,retentionConfirmation}=require('../src/services/blind-box-retention');
const offer={id:'offer',orderId:'order',revision:2,status:'AWAITING_SIGNATURE',sourceHash:'a'.repeat(64),vin:'VIN',
 ownerName:'本次供车公司',startsAt:'2027-01-10T12:00:00+08:00',endsAt:'2027-01-10T13:00:00+08:00',
 estimatedFen:4163,monthlyFen:3000000};
test('三方历史报价与四方新报价分别提示，不能把身份不明的留用报价交给客户确认',()=>{
 assert.equal(retentionRow(offer,'order').label,'待三方签署');
 const cross={...offer,signingKind:'BLIND_BOX_CROSS_RETENTION',subscriptionOwnerName:'订阅公司'};
 const row=retentionRow(cross,'order');
 assert.equal(row.label,'待四方签署');
 assert.equal(row.partiesText,'四方');
 assert.equal(row.crossLessor,true);
 assert.equal(row.estimate,'41.63');
 assert.throws(()=>retentionRow({...cross,subscriptionOwnerName:''},'order'));
 assert.throws(()=>retentionRow({...cross,signingKind:'OTHER'},'order'));
 assert.throws(()=>retentionRow(cross,'another'));
 assert.deepEqual(Object.keys(retentionConfirmation({...row,status:'OFFERED'})).sort(),['idempotencyKey','revision','sourceHash']);
});
test('整次留用已结算后区分报价和实收口径，合并记录没有重复账单，非本单数据不能展示',()=>{
 const paid={...offer,status:'EFFECTIVE',settled:true,billId:'bill',statement:{amountFen:2081,actualMinutes:30,termCount:2}};
 assert.equal(retentionRow(paid,'order').actualText,'20.81');
 assert.equal(retentionRow(paid,'order').durationText,'30 分钟');
 assert.equal(retentionRow(paid,'order').label,'已结算');
 assert.equal(retentionRow({...paid,statement:{amountFen:0,actualMinutes:0,termCount:1},billId:null},'order').actualText,'0.00');
 assert.throws(()=>retentionRow({...paid,billId:null},'order'));
 assert.throws(()=>retentionRow({...paid,status:'CANCELLED'},'order'));
 assert.throws(()=>retentionRow({...paid,statement:{amountFen:-1,actualMinutes:0,termCount:1}},'order'));
 assert.equal(retentionRow({...paid,statement:undefined,billId:null},'order').actualText,undefined);
});
