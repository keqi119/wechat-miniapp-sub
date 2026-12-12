const test=require('node:test'),assert=require('node:assert/strict');
const {pairedApplication,dashboardView}=require('../src/utils/maincar');
const terms={snapshotHash:'s',months:3,monthlyFeeAmount:100,depositAmount:6000000,excessMileagePriceAmount:200,mileagePolicy:{document:{documentId:'d',version:2,contentHash:'a'.repeat(64)}}};
const policy={policyVersion:'LUXURY_MAINCAR_QUARTER_V1',packageSnapshotHash:'s',quarterMonths:3,quarterAllowanceKm:4500,documentId:'d',documentVersion:2,templateHash:'a'.repeat(64),hash:'d'.repeat(64),content:'季度规则',excessPriceAmount:200};
const plan={id:'p',revision:1,contractMode:'ELECTRONIC',months:3,product:{months:3,minimumTermMonths:3},monthlyFeeAmount:100,depositAmount:6000000,excessMileagePriceAmount:200,termsComplete:true,commercialHash:'a'.repeat(64),benefits:[],startDateText:'2027-01-01',notes:'约定',energyText:'自理',usagePolicyVersion:policy.policyVersion,usagePolicy:policy};
const app={id:'a',revision:3,status:'AWAITING_CONFIRMATION',finalPlan:plan};
const row={id:'r',applicationId:'a',application:app,terms,orderReadiness:{ready:true,blockers:[]}};
test('主驾本单公开披露只用当前方案的六项，缺项可退回但不能确认，旧合同无需补录',()=>{
 const info={platformContact:'平台联系',collectionChannel:'收款渠道',refundPayer:'退款方',insuranceDetails:'本单保险',insuranceReference:'附件编号',explanationReference:'说明编号',internalNote:'内部备注'};
 const from=data=>pairedApplication({...app,finalPlan:{...plan,commercialTerms:{mainCarR4:data}}},{...row,terms:{...terms,documentRelease:'R4'}});
 const visible=from(info);
 assert.deepEqual(visible.disclosure.rows.map(r=>r.value),Object.values(info).slice(0,6));
 assert.doesNotMatch(JSON.stringify(visible),/内部备注/);
 assert.equal(visible.canConfirmFinalPlan,true);
 for(const missing of [undefined,{}, {...info,insuranceReference:' '}]) {
   const entry=from(missing);
   assert.equal(entry.canConfirmFinalPlan,false);
   assert.equal(entry.canRejectFinalPlan,true);
   assert.match(entry.orderBlockers[0].message,/披露/);
 }
 assert.equal(pairedApplication(app,row).disclosure,null);
});
test('paired maincar plan uses quarter source, own monthly fee and per-order readiness',()=>{
  assert.equal(pairedApplication(app,row).finalPlan.complete,true);
  assert.equal(pairedApplication(app,{...row,orderReadiness:{ready:false,blockers:[{code:'x',message:'待核定'}]}}).canConfirmFinalPlan,false);
  assert.throws(()=>pairedApplication({...app,revision:4},row));
  assert.equal(pairedApplication({...app,finalPlan:{...plan,usagePolicy:{...policy,packageSnapshotHash:'changed'}}},row).finalPlan.complete,false);
});
test('dashboard requires matching order and application, only delivered assignment identifies current car',()=>{
 const pair={...row,application:{...app,order:{id:'o',applicationId:'a'}}};
 const sub={id:'o',applicationId:'a',status:'AWAITING_HANDOVER',statusText:'待交车',vehicleName:'预定车',currentAssignment:null};
 assert.equal(dashboardView(pair,sub).currentVehicle,'尚无已核实的在用车辆');
 assert.throws(()=>dashboardView(pair,{...sub,applicationId:'b'}));
});
