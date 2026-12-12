import assert from 'node:assert/strict';
import test from 'node:test';
import {readBlindBoxInitialFunds} from '../src/luxury-blindbox/reservations-funding';

const cutoff=new Date('2026-12-11T00:00:00Z');
const succeededAt=new Date(+cutoff-1);
const contractEffectiveAt=new Date('2026-12-10T00:00:00Z');
const facts={id:'reservation-1',orderId:'order-1',customerId:'customer-1',appId:'app-1',segmentMonths:2,expiresAt:cutoff,
 packageSnapshot:{depositFen:7046800,monthlyFen:3523400}};
function bill(type:string,sequence:number,amount:number){
 const id=`${type}-${sequence}`;
 return {id,orderId:'order-1',customerId:'customer-1',type,sequence,amount,paidAmount:amount,status:'PAID',payments:[{
  id:'pay-'+id,billId:id,customerId:'customer-1',amount,status:'SUCCEEDED',succeededAt,providerTransactionId:'provider-'+id,
  reconciliationRequired:false,appId:'app-1',merchantId:'merchant-1',payerOpenId:'openid-1',refunds:[],
 }]};
}
const bills=()=>[bill('DEPOSIT',0,7046800),bill('SUBSCRIPTION',1,3523400),bill('SUBSCRIPTION',2,3523400)];

test('initial funding binds provider receipts to the exact deposit and each initial service month',()=>{
 const paid=readBlindBoxInitialFunds(facts,bills(),'openid-1',contractEffectiveAt);
 assert.deepEqual(paid,{
  paidBillIds:['DEPOSIT-0','SUBSCRIPTION-1','SUBSCRIPTION-2'],
  paymentIds:['pay-DEPOSIT-0','pay-SUBSCRIPTION-1','pay-SUBSCRIPTION-2'],
 });
});

test('paid bill labels and unrelated money cannot prove initial funding',()=>{
 const initial=bills();
 initial[0].payments=[];
 assert.equal(readBlindBoxInitialFunds(facts,initial,'openid-1',contractEffectiveAt),null);
 assert.equal(readBlindBoxInitialFunds(facts,[bill('EXTRA_FEE',0,7046800),...bills().slice(1)],'openid-1',contractEffectiveAt),null);
 assert.equal(readBlindBoxInitialFunds(facts,bills().slice(0,2),'openid-1',contractEffectiveAt),null);
});

test('captured money from another app, payer, or after the hold cutoff cannot advance to opening',()=>{
 const initial=bills();
 const mutations=[
  {appId:'other-app'}, {payerOpenId:'different-openid'}, {merchantId:''}, {succeededAt:cutoff},
  {reconciliationRequired:true}, {providerTransactionId:''}, {customerId:'other-customer'},
 ];
 for(const mutation of mutations){
  const changed={...initial[0],payments:[{...initial[0].payments[0],...mutation}]};
  assert.equal(readBlindBoxInitialFunds(facts,[changed,...initial.slice(1)],'openid-1',contractEffectiveAt),null,JSON.stringify(mutation));
 }
});

test('a pending refund keeps the funding unsettled',()=>{
 const initial=bills(),payment=initial[0].payments[0];
 const refund={id:'refund-1',paymentId:payment.id,customerId:payment.customerId,amount:1,status:'PROCESSING'};
 assert.equal(readBlindBoxInitialFunds(facts,[{...initial[0],payments:[{...payment,refunds:[refund]}]},...initial.slice(1)],'openid-1',contractEffectiveAt),null);
});

test('an unresolved payment attempt on an already paid bill keeps allocation blocked',()=>{
 const initial=bills(),payment=initial[0].payments[0];
 for(const status of ['CREATING','PENDING']){
  const unresolved={...payment,id:'second-attempt',status,providerTransactionId:''};
  assert.equal(readBlindBoxInitialFunds(facts,[{...initial[0],payments:[payment,unresolved]},...initial.slice(1)],'openid-1',contractEffectiveAt),null);
 }
});

test('payment timestamps must follow the verified contract effective time',()=>{
 const signedAt=new Date(+succeededAt+1);
 assert.equal(readBlindBoxInitialFunds(facts,bills(),'openid-1',signedAt),null);
});
