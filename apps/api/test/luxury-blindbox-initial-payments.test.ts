import assert from 'node:assert/strict';
import {test} from 'node:test';
import {initialBlindBoxBillMatches,checkBlindBoxCaptureTime} from '../src/luxury-blindbox/initial-payments';
import {checkInitialBlindBoxWindow} from '../src/luxury-blindbox/initial-policy';
import {ordinaryReceivableScope} from '../src/billing/receivable-state';
import {readBillRevenueSource} from '../src/order-service-stages/revenue-source';

const terms={orderId:'order',customerId:'customer',segmentMonths:2,packageSnapshot:{depositFen:7046800,monthlyFen:3523400}};
const rent={orderId:'order',customerId:'customer',type:'SUBSCRIPTION',sequence:2,amount:3523400,serviceStageId:null,luxurySegmentId:null};
test('before first draw, only the frozen guarantee and the exact initial service months may collect',()=>{
 assert.ok(initialBlindBoxBillMatches(terms,rent));
 assert.ok(initialBlindBoxBillMatches(terms,{...rent,type:'DEPOSIT',sequence:0,amount:7046800}));
 for(const changed of [{sequence:3},{amount:rent.amount-1},{customerId:'other'},{serviceStageId:'another-stage'},{luxurySegmentId:'old-segment'},{type:'EXTRA_FEE'}])
  assert.equal(initialBlindBoxBillMatches(terms,{...rent,...changed}),false);
});

test('verified provider time controls reservation cutoff even if callbacks arrive late',()=>{
 const cutoff=new Date('2026-12-10T12:00:00Z');
 assert.doesNotThrow(()=>checkBlindBoxCaptureTime(cutoff,new Date(+cutoff-1)));
 const rejected=(error:unknown)=>(error as {getResponse?:()=>{error:{code:string}}}).getResponse?.().error.code==='BLIND_BOX_CAPTURE_OUTSIDE_RESERVATION';
 assert.throws(()=>checkBlindBoxCaptureTime(cutoff,cutoff),rejected);
 assert.throws(()=>checkBlindBoxCaptureTime(cutoff,undefined),rejected);
 assert.throws(()=>checkBlindBoxCaptureTime(cutoff,new Date(+cutoff-2),new Date(+cutoff-1)),rejected);
});

test('initial funding requires the whole service window to fit the term from verified signing',()=>{
 const startsAt=new Date('2026-12-15T02:00:00Z'),endsAt=new Date('2027-12-15T02:00:00Z');
 assert.doesNotThrow(()=>checkInitialBlindBoxWindow({startsAt,endsAt},startsAt));
 const rejected=(error:unknown)=>(error as {getResponse?:()=>{error:{code:string}}}).getResponse?.().error.code==='BLIND_BOX_SERVICE_WINDOW';
 assert.throws(()=>checkInitialBlindBoxWindow({startsAt,endsAt},new Date(+startsAt-1)),rejected);
 assert.throws(()=>checkInitialBlindBoxWindow({startsAt,endsAt},new Date(+startsAt+1)),rejected);
});

test('generic receivables and partner revenue cannot consume blind-box funding from fallback stock',async()=>{
 const order={id:'order',customerId:'customer',businessKind:'LUXURY_BLIND_BOX',vehicleId:'fallback',status:'AWAITING_PAYMENT',
  finalPlanSnapshot:{lessorSnapshot:{ownerId:'fallback-lessor'}}};
 const bill={...rent,order,status:'PAID'};
 assert.equal(await ordinaryReceivableScope({},bill,order),false);
 assert.deepEqual(await readBillRevenueSource({},bill),{ownerId:null,snapshot:null,verified:false,staged:false});
});
