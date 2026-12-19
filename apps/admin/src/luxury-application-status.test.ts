import assert from 'node:assert/strict';
import test from 'node:test';
import {applicationStatus,checkedAvailability,noticeVersion,compareCustomerEntry,availableProductCount} from './luxury/application-status.ts';

const check={transactionsEnabled:false,noticeVersion:1,sourceReady:true,asOfDate:'2026-12-17',billingPolicy:'MAINCAR_30D_PREPAID_V1'};
const fees={3:3899900,6:3599900,12:3299900},deposits={3:7799800,6:7199800,12:6599800};
const row={id:'v1',status:'PUBLISHED',canApply:true,snapshotHash:'b'.repeat(64),termMonthlyFees:fees,termDepositAmounts:deposits,applicationCheck:check};
const customer={...row,applicationBillingPolicy:check.billingPolicy,firstUseDateCheck:true};
test('monthly intake and opening a real order are independent',()=>{
 assert.equal(applicationStatus(row).ready,true);
 for(const patch of [{noticeVersion:null},{sourceReady:false},{billingPolicy:null}]){
  const o={...row,applicationCheck:{...check,...patch,transactionsEnabled:true}};
  assert.equal(applicationStatus(o).ready,false);
 }
 const unknown=applicationStatus({...row,canApply:false});
 assert.match(unknown.detail,/未核实/);
 assert.doesNotMatch(unknown.detail,/档期|占用|保险/);
 const busy=applicationStatus({...row,canApply:false,stockReview:{checked:1,free:0,occupied:1,maintenance:0,currentValid:1,issues:[]}});
 assert.match(busy.detail,/车辆已占用/);
 assert.match(applicationStatus({...row,applicationCheck:{...check,sourceReady:false}}).detail,/版本|来源/);
 assert.match(applicationStatus({...row,applicationCheck:{...check,noticeVersion:null}}).detail,/须知/);
 assert.match(applicationStatus({...row,applicationCheck:undefined}).label,/待核实/);
 assert.equal(applicationStatus({...row,catalogState:'HIDDEN'}).ready,false);
 assert.equal(applicationStatus({...row,status:'DRAFT'}).ready,false);
 assert.equal(applicationStatus({...row,termMonthlyFees:{...fees,12:0}}).ready,false);
 assert.equal(applicationStatus({...row,termDepositAmounts:{...deposits,6:0}}).ready,false);
});
test('actual public monthly flag is required, including when 12 prices are present on the staff side',()=>{
 const original=compareCustomerEntry(row,customer);
 assert.equal(original.ready,true);
 const missing=compareCustomerEntry(row,{...customer,applicationBillingPolicy:undefined,canApply:false});
 assert.equal(missing.ready,false);
 assert.match(missing.detail,/月付/);
 assert.doesNotMatch(missing.detail,/保险/);
 assert.equal(compareCustomerEntry(row,{...customer,id:'other'}).ready,false);
 assert.equal(compareCustomerEntry(row,{...customer,snapshotHash:'a'.repeat(64)}).ready,false);
 assert.equal(compareCustomerEntry(row,{...customer,termMonthlyFees:{...fees,6:3399900}}).ready,false);
 assert.equal(compareCustomerEntry(row,{...customer,termDepositAmounts:{...deposits,3:8855000}}).ready,false);
 assert.equal(compareCustomerEntry(row,{...customer,canApply:false}).ready,false);
 assert.equal(compareCustomerEntry({...row,canApply:false},customer).ready,false);
});
test('the public notice must be confirmed, published and specific to main-car applications',()=>{
 const notice={type:'luxury-application',id:'doc1',version:1,status:'PUBLISHED',confirmedAt:'2026-12-16T00:00:00Z',title:'合成申请须知',content:'合成内容'};
 assert.equal(noticeVersion(notice),1);
 for(const change of [{type:'application'},{type:'luxury-draw-application'},{id:''},{version:0},{confirmedAt:null},{title:''},{content:' '},{status:'DRAFT'}])
  assert.equal(noticeVersion({...notice,...change}),null);
});
test('a date lookup binds the date, offer, hash and boolean flag exactly',()=>{
 const reply={offerVersionId:row.id,offerSnapshotHash:row.snapshotHash,requestedStartDate:'2026-12-18',available:true};
 const checkDay=(value:unknown)=>checkedAvailability(value,customer,'2026-12-18');
 assert.equal(checkDay(reply),true);
 assert.equal(checkDay({...reply,available:false}),false);
 for(const bad of [null,{...reply,offerVersionId:'other'},{...reply,offerSnapshotHash:'a'.repeat(64)},{...reply,requestedStartDate:'2026-12-17'},{...reply,available:1}])
  assert.throws(()=>checkDay(bad));
});
test('status totals count each actual product only once and ignore archived or preview-only versions',()=>{
 const rows=[{productId:'p1',ready:true},{productId:'p1',ready:true},{productId:'p1',ready:false},{productId:'p2',ready:false}];
 assert.equal(availableProductCount(rows),1);
 assert.equal(availableProductCount([]),0);
 assert.equal(applicationStatus({...row,termMonthlyFees:undefined},true).label,'仅供预览');
 assert.equal(applicationStatus({...row,termMonthlyFees:undefined,applicationCheck:undefined},false).ready,true);
});
