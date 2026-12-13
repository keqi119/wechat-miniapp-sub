import test from 'node:test';
import assert from 'node:assert/strict';
import {settlementLabel,settlementProgress,partnerMoney,type Settlement} from './partner-model.ts';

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
