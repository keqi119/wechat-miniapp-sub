const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),vm=require('node:vm'),path=require('node:path');
const {rotationRow}=require('../src/services/blind-box-retention');
const dueAt=Date.parse('2027-01-01T00:00:00Z'),endAt=dueAt+180*60000;
const row={orderId:'ord',custodyId:'c',vin:'VIN-A',billId:'bill',dailyFen:99900,amountFen:4163,
 deliveredAt:new Date(dueAt-720*3600000).toISOString(),returnedAt:new Date(endAt).toISOString(),
 events:[{dueAt,endAt,attributableMinutes:120,excludedMinutes:60,graceMinutes:60,billableMinutes:60,amountFen:4163}]};
test('B08 renders only the supplied customer bill, verified minutes and Beijing return time',()=>{
 const result=rotationRow({...row,reason:'private'},'ord');
 assert.equal(result.amount,'41.63');assert.equal(result.billId,'bill');assert.equal(result.events[0].charge,'60');
 assert.match(result.events[0].start,/08:00/);assert.match(result.events[0].end,/11:00/);
 assert.equal(result.reason,undefined);
 assert.throws(()=>rotationRow(row,'other'));
 assert.throws(()=>rotationRow({...row,billId:null},'ord'));
 assert.throws(()=>rotationRow({...row,amountFen:4164},'ord'));
 assert.throws(()=>rotationRow({...row,events:[{...row.events[0],graceMinutes:120}]},'ord'));
 assert.throws(()=>rotationRow({...row,events:[row.events[0],row.events[0]],amountFen:8326},'ord'));
 const zero=rotationRow({...row,events:[{...row.events[0],attributableMinutes:0,excludedMinutes:180,graceMinutes:0,billableMinutes:0,amountFen:0}],billId:null,amountFen:0},'ord');
 assert.equal(zero.amount,'0.00');assert.equal(zero.billId,null);
});
test('B08 separates verified notice and physical return, shows excluded intervals without internal notes',()=>{
 const at=n=>new Date(dueAt+n*60000).toISOString();
 const proof={deadlineAt:at(0),receivedAt:at(-72*60),exchangeAt:at(0),endsAt:at(200),timely:true,receiptHash:'private'};
 const span={kind:'CANNOT_RECEIVE',startsAt:at(30),endsAt:at(90),reason:'private'};
 const detail={...row,notices:[proof],exclusions:[span]};
 const v=rotationRow(detail,'ord');
 assert.match(v.returned,/11:00:00/);
 assert.equal(v.events[0].notices[0].timely,true);
 assert.match(v.events[0].notices[0].received,/2026-12-29 08:00:00/);
 assert.match(v.events[0].exclusions[0].label,/无法接车/);
 assert.doesNotMatch(JSON.stringify(v),/private/);
 for(const invalid of [
  {exclusions:[{...span,endsAt:at(181)}]},
  {exclusions:[{...span,kind:'CUSTOMER'}]},
  {notices:[{...proof,receivedAt:at(-71*60)}]},
  {notices:[]},{notices:[{...proof,timely:false}]},
  {events:[{...row.events[0],amountFen:4869}],amountFen:4869}
 ])assert.throws(()=>rotationRow({...detail,...invalid},'ord'));
});
function fixture(){
 let page,owner='customer-1';const nav=[];
 const services={blindBoxRequestOwner:()=>owner,getRetentionOffers:async()=>[{id:'retention'}],getRotationSettlements:async()=>[row]};
 const file=path.join(__dirname,'../src/pages/blind-box-retention/index.js');
 vm.runInNewContext(fs.readFileSync(file,'utf8'),{Page:p=>page=p,require:id=>id.endsWith('/services/index')?services:{go:id=>nav.push(id)}});
 page.setData=patch=>Object.assign(page.data,patch);page.onLoad({orderId:'ord'});
 return {page,services,nav,switchOwner:()=>owner='customer-2'};
}
test('cross-account and out-of-date B08 results cannot restore a bill shortcut',async()=>{
 const {page,services,nav,switchOwner}=fixture();
 await page.onShow();const tap=id=>page.openBill({currentTarget:{dataset:{id}}});
 tap('unknown');tap('bill');assert.deepEqual(nav,['/pages/record/index?type=bills&id=bill']);
 page.onHide();assert.equal(page.data.settlements.length,0);
 let answer;services.getRotationSettlements=()=>new Promise(r=>answer=r);
 const pending=page.onShow();switchOwner();answer([row]);await pending;
 assert.equal(page.data.settlements.length,0);tap('bill');assert.equal(nav.length,1);
});
test('B08 read failures do not prevent B04 quotes or substitute an empty settlement',async()=>{
 const {page,services}=fixture();
 services.getRotationSettlements=async()=>{throw Error('未取得轮换核算');};
 await page.onShow();
 assert.match(page.data.reviewError,/轮换/);
 assert.equal(page.data.items[0].id,'retention');assert.equal(page.data.loading,false);
});
