import {test} from 'node:test';
import assert from 'node:assert/strict';
import {drawMaturityAmounts} from '../src/luxury-blindbox/maturity-policy';
import {splitDrawMaturityFunds} from '../src/luxury-blindbox/maturity-funds';
import {officeInput,customerInput} from '../src/luxury-blindbox/maturity-events';
import {flexMillis} from '../src/luxury-blindbox/flex-policy';

const deposit=200_004;
const base={months:3,monthlyFen:100_002,paidMonths:1,usedMs:flexMillis.period,depositFen:deposit,
 depositReceivedFen:deposit,priorAppliedFen:5000,priorReturnedFen:4000,priorReservedFen:3000};
const funds=[
 {paymentId:'p1',billId:'d',amount:8_000,applied:5000,returned:3000,reserved:0,available:0},
 {paymentId:'p2',billId:'d',amount:60_000,applied:0,returned:1000,reserved:3000,available:56_000},
 {paymentId:'p3',billId:'d',amount:132_004,applied:0,returned:0,reserved:0,available:132_004}
];

test('allocate deposit once per actual payment, retain prior offsets, reserves and cash returns',()=>{
 const adjusted=drawMaturityAmounts(base,100_001);
 assert.deepEqual(splitDrawMaturityFunds(adjusted,funds),[
  {paymentId:'p2',billId:'d',applyFen:56_000,refundFen:0},
  {paymentId:'p3',billId:'d',applyFen:44_003,refundFen:88_001}
 ]);
 const short=drawMaturityAmounts(base,0);
 assert.equal(short.balanceDueFen,12000);
 assert.equal(splitDrawMaturityFunds(short,funds).reduce((a,p)=>a+p.refundFen,0),0);
 const waived=drawMaturityAmounts(base,deposit);
 assert.deepEqual(splitDrawMaturityFunds(waived,funds).map(p=>[p.applyFen,p.refundFen]),[[0,56_000],[0,132_004]]);
});
test('reject duplicate payments, switched deposit, negative, fractional and mismatched money',()=>{
 const a=drawMaturityAmounts(base,0);
 for(const patch of [{paymentId:'p1'},{billId:'other'},{available:-1},{amount:60_000.1},{applied:1},{reserved:3001}]){
  assert.throws(()=>splitDrawMaturityFunds(a,[funds[0],{...funds[1],...patch},funds[2]]));
 }
 for(const patch of [{priorReturnedFen:0},{balanceDueFen:1},{depositUseFen:0},{refundFen:1},{availableFen:1}]){
  assert.throws(()=>splitDrawMaturityFunds({...a,...patch},funds));
 }
 assert.throws(()=>splitDrawMaturityFunds(a,[]));
});
test('execution is a confirmed staff-only command, never submit an amount from the browser',()=>{
 const body={action:'EXECUTE',confirmed:true,sourceHash:'a'.repeat(64),idempotencyKey:'server-execute',revision:3};
 assert.equal(officeInput.safeParse(body).success,true);
 assert.equal(customerInput.safeParse(body).success,false);
 for(const patch of [{confirmed:false},{confirmed:undefined},{chargeFen:100},{paymentId:'other'}])
  assert.equal(officeInput.safeParse({...body,...patch}).success,false);
});
