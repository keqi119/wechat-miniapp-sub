import test from 'node:test';
import assert from 'node:assert/strict';
import {settlementLabel,settlementProgress,partnerMoney,type Settlement} from './partner-model.ts';

test('only balanced recovery and offset totals display as cleared, never as a bank payment',()=>{
 const base={id:'negative',status:'RECOVERED',periodStart:'2026-11-01',periodEnd:'2026-12-01',payableAmount:-200000,explanation:'调减'};
 const r={phase:'RECOVERED',returnedFen:140000,offsetFen:60000,outstandingFen:0,reviewFen:0};
 assert.equal(settlementLabel({...base,recoveryProgress:r}),'调减已结清');
 for(const diff of [{returnedFen:100000},{offsetFen:100000},{reviewFen:1},{returnedFen:-1},{phase:'PARTIAL'}])
  assert.equal(settlementLabel({...base,recoveryProgress:{...r,...diff}}),'处理进度待核实');
 const pending={...base,status:'OFFSET_REQUIRED',recoveryProgress:{...r,phase:'IN_REVIEW',offsetFen:0,outstandingFen:60000,reviewFen:60000}};
 assert.equal(settlementLabel(pending),'调减待复核');
 const cleared={...base,status:'SETTLED',payableAmount:100000};
 const p={phase:'SETTLED',paidFen:40000,offsetFen:60000,unpaidFen:0,inFlightFen:0,currentState:'CONFIRMED_PAID'};
 assert.equal(settlementLabel({...cleared,paymentProgress:p}),'含抵销，已结清');
 for(const diff of [{offsetFen:0},{phase:'PAID'},{paidFen:100000},{currentState:null},{pendingOffsetFen:2000}]){
  assert.equal(settlementLabel({...cleared,paymentProgress:{...p,...diff}}),'付款进度待核实');
 }
 assert.equal(settlementLabel({...cleared,paymentProgress:{...p,paidFen:0,offsetFen:100000,currentState:null}}),'含抵销，已结清');
 const open={...p,phase:'OFFSET_REVIEW',offsetFen:0,pendingOffsetFen:60000,unpaidFen:60000};
 assert.equal(settlementLabel({...cleared,status:'APPROVED',paymentProgress:open}),'抵销待复核');
 assert.equal(settlementLabel({...cleared,status:'APPROVED',paymentProgress:{...open,pendingOffsetFen:60001}}),'付款进度待核实');
});

test('owner C04 distinguishes reported, confirmed and partial payments without exposing banking history',()=>{
 const row:Settlement={id:'sheet',status:'PAYMENT_RECORDED',payableAmount:2500000,periodStart:'2026-11-01',periodEnd:'2026-12-01',explanation:'模拟'};
 assert.equal(settlementLabel(row),'已登记实付，待核对');
 const p={phase:'IN_FLIGHT',currentState:'UNKNOWN',paidFen:1000000,unpaidFen:1500000,inFlightFen:1000000};
 const display=(currentState:string,phase='IN_FLIGHT')=>settlementLabel({...row,paymentProgress:{...p,currentState,phase}});
 assert.equal(display('UNKNOWN'),'付款结果待查询');
 assert.equal(display('NOT_CREDITED'),'未到账，正在核查');
 assert.equal(display('FAILED','IN_REVIEW'),'失败结果待复核');
 assert.equal(display('PAID','IN_REVIEW'),'付款凭证待复核');
 const partial={...row,status:'APPROVED',paymentProgress:{...p,currentState:'CONFIRMED_PAID',phase:'PARTIAL',inFlightFen:0}};
 assert.equal(settlementLabel(partial),'部分已付');
 assert.equal(settlementProgress(partial)?.unpaidFen,1500000);assert.ok(partnerMoney(1500000).includes('15,000'));
 assert.equal(settlementLabel({...row,paymentProgress:{...p,paidFen:1000001}}),'付款进度待核实');
 assert.equal(settlementProgress({...row,paymentProgress:{...p,unpaidFen:-1}}),null);
 assert.equal(settlementProgress({...row,paymentProgress:{...p,inFlightFen:1800000}}),null);
 assert.equal(settlementProgress({...row,paymentProgress:{...p,phase:'PAID'}}),null);
});
