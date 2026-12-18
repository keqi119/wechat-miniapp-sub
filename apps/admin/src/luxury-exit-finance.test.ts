import test from 'node:test';
import assert from 'node:assert/strict';
import {readSubscriptionFinance,amountLabels} from './luxury/segmented-finance-model.ts';
test('独立显示解除时的实用月费、预付款退回和保证金余额',()=>{
 const amounts={minimumShortfallAmount:7799800,existingDebtAmount:0,compensationAmount:3899900,chargeAmount:3899900,
  depositAppliedAmount:3899900,additionalPaymentAmount:0,refundAmount:3899900,performedRentAmount:1299967,rentRefundAmount:2599933};
 const row={orderId:'o',id:'s',kind:'VOLUNTARY_TERMINATION',revision:1,status:'REVIEWED',sourceHash:'a'.repeat(64),amounts};
 const body={orderId:'o',financials:{paidRentAmount:3899900,paidMonths:1,minimumUnpaidMonths:2,
  minimumShortfallAmount:7799800,depositAvailableAmount:7799800},settlements:[row],previewBlockers:[]};
 assert.equal(readSubscriptionFinance(body,'o'),body);
 const adjusted={...amounts,exitMileageAmount:45000,exitMileageAddedKm:30,exitMileagePriceAmount:1500,
  exitMileageAllowanceKm:667,exitMileageBilledKm:0,exitMileageUsedKm:697,chargeAmount:3944900,
  depositAppliedAmount:3944900,refundAmount:3854900};
 const verified={...body,settlements:[{...row,amounts:adjusted}]};
 assert.equal(readSubscriptionFinance(verified,'o'),verified);
 assert.equal(amountLabels(adjusted,row.kind).exitMileageAmount,'末月新增超里程费');
 for(const m of [{exitMileageAmount:0},{exitMileageAmount:undefined},{exitMileageAllowanceKm:668},
  {exitMileageUsedKm:-1},{exitMileageBilledKm:30},{exitMileageAddedKm:30.5},{exitMileagePriceAmount:1501},
  {chargeAmount:3899900},{performedRentAmount:undefined,rentRefundAmount:undefined}]){
  assert.throws(()=>readSubscriptionFinance({...body,settlements:[{...row,amounts:{...adjusted,...m}}]},'o'));
 }
 const labels=amountLabels(amounts,row.kind);
 assert.equal(labels.performedRentAmount,'已用订阅费');
 assert.equal(labels.rentRefundAmount,'应退订阅费');
 assert.equal(labels.refundAmount,'应退保证金余额');
 assert.ok(!('minimumShortfallAmount' in labels)&&!('chargeAmount' in labels));
 for(const change of [{rentRefundAmount:0.3},{rentRefundAmount:-1},{performedRentAmount:undefined},{performedRentAmount:2147483648}]){
  const v={...body,settlements:[{...row,amounts:{...amounts,...change}}]};
  assert.throws(()=>readSubscriptionFinance(v,'o'));
 }
 assert.throws(()=>readSubscriptionFinance({...body,settlements:[{...row,kind:'MATURITY'}]},'o'));
});
