import test from 'node:test';
import assert from 'node:assert/strict';
import {depositApplicationAmount,depositPaymentCapacity} from '../src/billing/deposit-applications';
import {canonicalHash} from '../src/customers/types';
test('deposit application validates ownership, immutable source and bounded releases',()=>{
 const settlement={id:'s',status:'EXECUTED',orderId:'o',customerId:'c',source:{amount:100},sourceHash:canonicalHash({amount:100})};
 const source={orderId:'o',customerId:'c',settlementId:'s',settlementHash:settlement.sourceHash,targetBillId:'b',sourceDepositBillId:'db',sourcePaymentId:'p',amount:100};
 const a={id:'a',...source,source,sourceHash:canonicalHash(source),settlement,releases:[]};
 assert.equal(depositApplicationAmount(a),100);
 assert.throws(()=>depositApplicationAmount({...a,amount:101}));
 assert.throws(()=>depositApplicationAmount({...a,sourceHash:'bad'}));
 assert.throws(()=>depositApplicationAmount({...a,settlement:{...settlement,sourceHash:'different'}}));
 assert.throws(()=>depositApplicationAmount({...a,releases:[{applicationId:'a',orderId:'o',customerId:'c',amount:101}]}));
});
test('deposit principal already applied cannot be refunded or applied again',()=>{
 const settlement={id:'s',status:'EXECUTED',orderId:'o',customerId:'c',source:{amount:60},sourceHash:canonicalHash({amount:60})};
 const source={orderId:'o',customerId:'c',settlementId:'s',settlementHash:settlement.sourceHash,targetBillId:'b',sourceDepositBillId:'db',sourcePaymentId:'p',amount:60};
 const a={id:'a',...source,source,sourceHash:canonicalHash(source),settlement,releases:[]};
 const p={id:'p',billId:'db',customerId:'c',amount:100,status:'SUCCEEDED',providerTransactionId:'tx',reconciliationRequired:false,refunds:[{amount:20,status:'PENDING_APPROVAL'}]};
 assert.equal(depositPaymentCapacity(p,[a]),20);
 assert.throws(()=>depositPaymentCapacity({...p,amount:50},[a]));
});
