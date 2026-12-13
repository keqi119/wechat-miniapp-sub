import {test} from 'node:test';
import assert from 'node:assert/strict';
import {canCollectDesignation,checkoutInput,receiptWindow} from '../src/luxury-blindbox/designation-checkout-policy';

import {refundObligationGuard} from '../src/billing/refund-execution';
test('a generic refund cannot take the funds behind a paid exchange or a late receipt',async()=>{
 const tx={bill:{findUniqueOrThrow:async({where}:any)=>({type:where.id==='original'?'MONTHLY_RENT':'BLIND_BOX_DESIGNATION_PREPAY'})},
  depositApplication:{findMany:async()=>[]},refundObligation:{findMany:async()=>[],findUnique:async()=>null}};
 for(const reconciliationRequired of [true,false]){
  const pay={id:'p',billId:'exchange',reconciliationRequired};
  await assert.rejects(refundObligationGuard(tx,pay,1),(e:any)=>e.getResponse().error.code==='BLIND_BOX_DESIGNATION_REFUND_REQUIRED');
 }
 assert.equal(await refundObligationGuard(tx,{id:'other',billId:'original'},1),null);
});
const direct={creditor:'PLATFORM',issuer:'PLATFORM',refundPayer:'PLATFORM',collectionAgent:'DIRECT',refundAgent:'DIRECT'} as const;
const delegated={...direct,creditor:'OWNER',refundPayer:'OWNER',collectionAgent:'PLATFORM',refundAgent:'PLATFORM'} as const;
const original={fees:{rent:delegated,service:direct,transport:null},authorizationEndsAt:'2027-01-01T00:00:00Z'};
test('only an explicit platform route can collect all positive designation lines',()=>{
 const now=new Date('2026-12-15T06:00:00Z');
 assert.ok(canCollectDesignation(original,'微信支付',now));
 assert.ok(!canCollectDesignation(original,'银行转账或微信支付',now));
 assert.ok(!canCollectDesignation({...original,authorizationEndsAt:null},'微信支付',now));
 assert.ok(!canCollectDesignation(original,'微信支付',new Date(original.authorizationEndsAt)));
 for(const k of ['rent','service','transport']){
  for(const field of ['collectionAgent','refundAgent']){
   assert.ok(!canCollectDesignation({...original,fees:{...original.fees,[k]:{...delegated,[field]:'DIRECT'}}},'微信支付',now));
  }
 }
 assert.ok(canCollectDesignation({fees:{rent:direct,service:direct,transport:direct},authorizationEndsAt:null},'微信支付',now));
});
test('the callback needs a trusted success instant inside the reservation and still open stock',()=>{
 const created=new Date(1450),expires=new Date(5000),now=new Date(4999);
 assert.ok(receiptWindow(created,expires,now,new Date(1000))); // WeChat truncates to seconds
 assert.ok(receiptWindow(created,expires,now,created));
 for(const at of [undefined,new Date(999),expires,new Date(5001),new Date(NaN)]){
  assert.equal(receiptWindow(created,expires,now,at),false);
 }
 assert.equal(receiptWindow(created,expires,expires,now),false);
 assert.equal(receiptWindow(created,expires,new Date(2600),new Date(3000)),false);
});
test('customer binds the archived quote without price or inventory overrides',()=>{
 const input={signingId:'signed-r4-designation',fingerprint:'a'.repeat(64),idempotencyKey:'order-b04-checkout-123'};
 assert.ok(checkoutInput.safeParse(input).success);
 for(const changes of [{fingerprint:'other'},{amountFen:1},{confirmed:true},{orderId:'x'},{signingId:''},{idempotencyKey:''}])
  assert.ok(!checkoutInput.safeParse({...input,...changes}).success);
});
