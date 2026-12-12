const test=require('node:test'),assert=require('node:assert/strict');
const {retentionRow,retentionConfirmation}=require('../src/services/blind-box-retention');
const row={id:'b04_local',orderId:'ord',vin:'VIN1',model:'Urus',year:2018,ownerName:'出租方',revision:0,status:'OFFERED',sourceHash:'a'.repeat(64),
 startsAt:'2027-01-01T04:00:00Z',endsAt:'2027-01-01T16:00:00Z',estimatedFen:49950,monthlyFen:1200000,handoverLocation:'上海',returnPlan:'段末还车'};
test('B04 estimate shows local time, recognizes own order, retries same quote without confirming unsigned use',()=>{
 const view=retentionRow(row,'ord');assert.equal(view.estimate,'499.50');assert.match(view.startsText,/12:00/);
 assert.deepEqual(retentionConfirmation(view),retentionConfirmation({...view}));
 assert.throws(()=>retentionRow({...row,orderId:'other'},'ord'));
 assert.throws(()=>retentionConfirmation({...view,status:'EFFECTIVE'}));
});
