import {test} from 'node:test';
import assert from 'node:assert/strict';
import {remainingBillPayment} from '../src/billing/receivable-state';
import {canonicalHash} from '../src/customers/types';
import {billReason} from '../src/billing/display';

test('draw minimum rent charge collects only the net shortfall, even for one cent',async()=>{
 const who={orderId:'o1',customerId:'c1'};
 const order={id:'o1',customerId:'c1',businessKind:'LUXURY_BLIND_BOX',status:'SETTLING'};
 const bill={...who,id:'claim',status:'PENDING',type:'BLIND_BOX_MINIMUM',amount:51,paidAmount:0};
 const snapshot={...who,test:true},sourceHash=canonicalHash(snapshot);
 const offset={...who,settlementId:'s',targetBillId:'claim',sourceDepositBillId:'deposit',sourcePaymentId:'p',amount:50};
 const source={...offset,settlementHash:sourceHash};
 const details={...offset,source,sourceHash:canonicalHash(source),releases:[],
  settlement:{...who,id:'s',source:snapshot,sourceHash,status:'EXECUTED'}};
 const full={...bill,payments:[],credits:[],adjustments:[],segmentReductions:[],depositApplications:[details]};
 const tx={bill:{findUniqueOrThrow:async()=>full}};
 assert.equal(await remainingBillPayment(tx,bill,order),1);
 assert.match(billReason(bill),/最低付费承诺/);
 details.sourceHash='a'.repeat(64);
 await assert.rejects(remainingBillPayment(tx,bill,order));
});
