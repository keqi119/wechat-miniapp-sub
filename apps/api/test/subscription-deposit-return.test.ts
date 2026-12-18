import assert from 'node:assert/strict';
import test from 'node:test';
import {canonicalHash} from '../src/customers/types';
import {balanceFromBill,projectBillBalance} from '../src/billing/bill-balance';
import {billPublicationView} from '../src/billing/publication-view';
import {billStatusFilter,displayBalance} from '../src/billing/display';
import {billFundsReady} from '../src/billing/receipt-state';
import {collectionBillFact} from '../src/collections/facts';

test('admin status filters use the same verified refund as the detail screen before paging',async()=>{
 const {bill}=example(),mismatch=example();
 mismatch.refund.obligation.sourceHash='changed';
 const other={...mismatch.bill,id:'hold'};
 const db={bill:{findMany:async()=>[bill,other]}};
 assert.deepEqual(await billStatusFilter(db,'PENDING'),{status:'PENDING',id:{notIn:[bill.id]}});
 assert.deepEqual(await billStatusFilter(db,'PAID'),{OR:[{status:'PAID'},{status:'PENDING',id:{in:[bill.id]}}]});
 const view=await billPublicationView(db,{...bill,...displayBalance(bill)});
 assert.match(view.message,/保证金已退还.*77998\.00/);
});
const scope={id:'order',customerId:'customer'};
function example(amount=7799800,draw=false){
 const gross=7799800;
 const source={settlementId:'s',settlementHash:canonicalHash({order:'order'}),billId:'deposit',paymentId:'receipt',
  originalPaymentAmount:gross,refs:{baselineRefundIds:[]},...(draw?{amount,acceptanceHash:canonicalHash({settlement:'s'})}:{})};
 const hash=canonicalHash(source);
 const obligation={id:'o',paymentId:'receipt',customerId:scope.customerId,orderId:scope.id,amount,sourceKind:'SUBSCRIPTION_DEPOSIT',sourceId:'s',
  source,sourceHash:hash,sourceKey:hash,debtKey:hash,policyVersion:draw?'BLIND_BOX_FLEX_30D_V1':'LUXURY_MAINCAR_SEGMENTED_V1'};
 const refund:any={id:'r',paymentId:'receipt',customerId:scope.customerId,status:'SUCCEEDED',succeededAt:new Date(),amount,providerRefundId:'refund1',obligationId:'o',obligation};
 const payment={id:'receipt',billId:'deposit',customerId:scope.customerId,amount:gross,status:'SUCCEEDED',providerTransactionId:'original',revision:1,reconciliationRequired:false,refunds:[refund]};
 const bill={id:'deposit',customerId:scope.customerId,orderId:scope.id,type:'DEPOSIT',amount:gross,status:'PENDING',dueDate:'2026-12-01',paidAmount:gross-amount,payments:[payment],adjustments:[],credits:[],segmentReductions:[],depositApplications:[]};
 return {bill,payment,refund,obligation};
}

test('terminal return reconciles net cash, customer balance, collection history and delivery eligibility',()=>{
 for(const draw of [false,true]){
  const {bill}=example(undefined,draw);
  const display:any=displayBalance(bill);
  assert.equal(display.payableAmount,0);
  assert.equal(display.depositReturnedAmount,7799800);
  assert.equal(display.serviceReductionAmount,0);
  assert.equal(display.netCashAppliedAmount,0);
  assert.equal(display.status,'PAID');
  assert.equal(display.depositReturnText,'保证金已退还');
  assert.equal(display.balanceCanPay,false);
  const historical=collectionBillFact(bill,scope,'2026-12-17');
  assert.equal(historical.outstandingAmount,0);
  assert.equal(historical.overdueDays,0);
  assert.equal(historical.settled,true);
  assert.deepEqual(historical.blockers,[]);
  bill.status='PAID';
  assert.equal(billFundsReady(bill),false);
  const live=collectionBillFact(bill,scope,'2026-12-17');
  assert.deepEqual(live.blockers,[]);
  assert.equal(live.settled,true);
 }
});
test('only the attributable return discharges the original obligation',()=>{
 const {bill,payment,refund}=example(6000000);
 assert.equal((displayBalance(bill) as any).depositReturnText,'保证金已部分退还');
 assert.equal(balanceFromBill(bill).payableAmount,0);
 payment.refunds.push({...refund,id:'other',providerRefundId:'other',obligation:null,obligationId:null,amount:12000});
 bill.paidAmount-=12000;
 assert.equal(balanceFromBill(bill).payableAmount,12000);
 assert.equal(collectionBillFact(bill,scope,'2026-12-17').outstandingAmount,12000);
 assert.notEqual((displayBalance(bill) as any).status,'PAID');
 refund.obligation=refund.obligationId=null;
 assert.equal(balanceFromBill(bill).payableAmount,6012000);
});
test('processing, failed, unrelated and older ordinary refunds do not discharge a deposit',()=>{
 for(const status of ['PROCESSING','REJECTED','FAILED']){
  const {bill,refund}=example();
  refund.status=status;bill.paidAmount=bill.amount;
  assert.equal(balanceFromBill(bill).effectiveReceivableAmount,bill.amount);
  assert.equal((displayBalance(bill) as any).depositReturnText,undefined);
 }
 const {bill,refund}=example();
 refund.obligation.sourceKind='OTHER';
 assert.equal(balanceFromBill(bill).payableAmount,bill.amount);
});
test('disputed or inconsistent deposit evidence goes to review without a payment action',()=>{
 for(const damage of [
  (r:any)=>r.obligation.sourceHash='broken',(r:any)=>r.obligation.orderId='other',
  (r:any)=>r.obligation.source.billId='other',(r:any)=>r.obligationId='missing',
  (r:any)=>r.obligation.customerId='different',(r:any)=>r.obligation.amount--,
  (r:any)=>r.providerRefundId=null,(r:any)=>r.duplicateReceipt={normalRefundId:'other'},
  (r:any)=>r.obligation.source.refs.baselineRefundIds.push(r.id),
 ]){
  const {bill,refund}=example();damage(refund);
  assert.equal(displayBalance(bill).balanceReview,true);
  assert.equal(collectionBillFact(bill,scope,'2026-12-17').confirmedOverdueAmount,null);
 }
 const {bill,payment,refund}=example(3000000);
 payment.refunds.push({...refund,id:'r2',providerRefundId:'refund2'});
 assert.equal(displayBalance(bill).balanceReview,true);
 for(const depositReturnedAmount of [-1,0.5,50001])assert.throws(()=>projectBillBalance({grossAmount:50000,netCashAppliedAmount:0,serviceReductionAmount:0,creditAmount:0,depositReturnedAmount}));
});
