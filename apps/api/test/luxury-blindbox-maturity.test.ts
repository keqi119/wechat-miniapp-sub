import {test} from 'node:test';
import assert from 'node:assert/strict';
import {drawMaturityAmounts,maturityReadiness} from '../src/luxury-blindbox/maturity-policy';
import {flexMillis} from '../src/luxury-blindbox/flex-policy';
import {luxuryFinanceRoute} from '../src/auth/luxury-finance-route';
const {day,period}=flexMillis,month=120_003;
const standard={months:6,usedMs:period,paidMonths:1,monthlyFen:month,depositFen:2*month,
 depositReceivedFen:2*month,priorAppliedFen:0,priorReturnedFen:0,priorReservedFen:0};
test('minimum rent at expiry is limited to three months, paid unused time is a subset, never double charged',()=>{
 for(const months of [3,6,12]){
  const a=drawMaturityAmounts({...standard,months},0);
  assert.equal(a.minimumFen,3*month);
  assert.equal(a.chargeFen,2*month);
  assert.equal(a.expiredMs,(months-1)*period);
  assert.equal(a.paidExpiredMs,0);
  assert.equal(a.depositUseFen,2*month);assert.equal(a.refundFen,0);assert.equal(a.balanceDueFen,0);
  const b=drawMaturityAmounts({...standard,months,paidMonths:2,usedMs:40*day},0);
  assert.equal(b.paidExpiredMs,20*day);assert.equal(b.expiredMs,(30*months-40)*day);
  assert.equal(b.chargeFen,month);assert.equal(b.refundFen,month);
 }
 const c=drawMaturityAmounts({...standard,paidMonths:3,usedMs:70*day},0);
 assert.equal(c.chargeFen,0);assert.equal(c.depositUseFen,0);assert.equal(c.refundFen,2*month);
 assert.equal(drawMaturityAmounts({...standard,paidMonths:6,usedMs:6*period},0).expiredMs,0);
});
test('excluded commitment, original cash, prior refunds, reserved amounts and obligations do not overlap',()=>{
 const amounts=drawMaturityAmounts({...standard,priorAppliedFen:41,priorReturnedFen:50,priorReservedFen:10},83);
 assert.equal(amounts.availableFen,2*month-101);
 assert.equal(amounts.chargeFen,2*month-83);assert.equal(amounts.balanceDueFen,18);assert.equal(amounts.refundFen,0);
 const full=drawMaturityAmounts(standard,month*2);
 assert.equal(full.chargeFen,0);assert.equal(full.refundFen,month*2);
 assert.equal(full.paidRentFen,month);
 for(const v of [-1,0.001,2*month+1,NaN,Infinity])assert.throws(()=>drawMaturityAmounts(standard,v));
 for(const patch of [{monthlyFen:900_000_000},{months:5},{depositReceivedFen:1},{priorReturnedFen:2*month+1},
  {paidMonths:7},{usedMs:period+1},{usedMs:0},{usedMs:1,paidMonths:2},{priorAppliedFen:-1},{paidMonths:0}])
   assert.throws(()=>drawMaturityAmounts({...standard,...patch},0));
});
test('expiry alone cannot prove a return or customer liability',()=>{
 const facts={state:'EXPIRED',received:true,openAdvance:false,otherPending:false,unpaidUsedMs:0,unverifiedSupply:false};
 assert.deepEqual(maturityReadiness(facts),[]);
 assert.deepEqual(maturityReadiness({...facts,state:'USED'}),[]);
 for(const state of ['PENDING','ACTIVE','PAUSED','RETURNED','TERMINATED'])
  assert.ok(maturityReadiness({...facts,state}).includes('TERM'));
 for(const [key,value,blocked] of [['received',false,'RETURN'],['openAdvance',true,'RENEWAL'],
  ['otherPending',true,'ACCOUNT'],['unpaidUsedMs',1,'FUNDS'],['unverifiedSupply',true,'SUPPLY']] as const)
  assert.ok(maturityReadiness({...facts,[key]:value}).includes(blocked));
});
test('finance grants apply only to the exact new read and command routes',()=>{
 const path='/admin/luxury/blind-box/orders/o/maturity';
 for(const method of ['GET','HEAD','POST'])assert.equal(luxuryFinanceRoute(path,method),true);
 for(const method of ['GET','HEAD','POST'])assert.equal(luxuryFinanceRoute(path+'/closure',method),true);
 assert.equal(luxuryFinanceRoute(path+'/closure','DELETE'),false);
 for(const other of [path+'/closure/again',path+'/closure-extra',path+'/more',path.replace('maturity','segments'),path+'-override',path.replace('admin','customer')])
  assert.equal(luxuryFinanceRoute(other,'POST'),false);
 assert.equal(luxuryFinanceRoute(path,'DELETE'),false);
});
