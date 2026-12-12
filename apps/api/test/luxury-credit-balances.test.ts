import test from 'node:test';
import assert from 'node:assert/strict';
import {collectionBillFact} from '../src/collections/facts';
import {projectBillBalance} from '../src/billing/bill-balance';

test('compensation credit reduces payable without becoming a cash receipt',()=>{
 assert.deepEqual(projectBillBalance({grossAmount:100000,netCashAppliedAmount:20000,serviceReductionAmount:0,creditAmount:30000}),{
  grossAmount:100000,serviceReductionAmount:0,effectiveReceivableAmount:100000,netCashAppliedAmount:20000,creditAmount:30000,payableAmount:50000,cashRefundDueAmount:0,
 });
 const allCredit=projectBillBalance({grossAmount:10000,netCashAppliedAmount:0,serviceReductionAmount:0,creditAmount:10000});
 assert.equal(allCredit.payableAmount,0);assert.equal(allCredit.netCashAppliedAmount,0);assert.equal(allCredit.cashRefundDueAmount,0);
});

test('service remission refunds retained cash without reopening that waived receivable',()=>{
 const before=projectBillBalance({grossAmount:10000,netCashAppliedAmount:10000,serviceReductionAmount:2000,creditAmount:0});
 assert.equal(before.effectiveReceivableAmount,8000);assert.equal(before.payableAmount,0);assert.equal(before.cashRefundDueAmount,2000);
 const after=projectBillBalance({grossAmount:10000,netCashAppliedAmount:8000,serviceReductionAmount:2000,creditAmount:0});
 assert.equal(after.payableAmount,0);assert.equal(after.cashRefundDueAmount,0);
 assert.equal(projectBillBalance({...after,serviceReductionAmount:0}).payableAmount,2000);
});

test('collection reads released credits and reinstated service principal from the same bill',()=>{
 const scope={id:'o',customerId:'c'};
 const b:any={id:'b',orderId:'o',customerId:'c',type:'SUBSCRIPTION',status:'PENDING',amount:10000,paidAmount:0,dueDate:'2026-11-16',payments:[],adjustments:[{id:'a1',lineId:'r',amount:4000,direction:1},{id:'a2',lineId:'undo',amount:1000,direction:-1}],credits:[{id:'c1',lineId:'comp',amount:3000,releases:[{id:'release',amount:2000,lineId:'undo',creditId:'c1'}]}]};
 assert.equal(collectionBillFact(b,scope,'2026-11-20').confirmedOverdueAmount,6000);
});
test('invalid amounts and over-allocated credits require reconciliation',()=>{
 const valid={grossAmount:10000,netCashAppliedAmount:2000,serviceReductionAmount:0,creditAmount:0};
 for(const change of [{grossAmount:2147483648},{serviceReductionAmount:10001},{creditAmount:10001},{netCashAppliedAmount:-1},{netCashAppliedAmount:10001},{creditAmount:9000},{creditAmount:0.1}])assert.throws(()=>projectBillBalance({...valid,...change}));
 assert.throws(()=>projectBillBalance({...valid,serviceReductionAmount:7000,creditAmount:2000}));
});
