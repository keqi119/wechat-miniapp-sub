import test from 'node:test';
import assert from 'node:assert/strict';
import {designatedPeriod,designatedQuery,readDesignatedOptions,readDesignatedPreview} from './blind-box-designated-model.ts';

const startsAt='2031-03-01T00:00:00.000Z',endsAt='2031-03-04T00:00:00.000Z';
const row={orderId:'order',id:'current',deliveredAt:'2031-02-20T00:00:00Z',segmentEndAt:endsAt,returnedAt:null};
const dates={startsAt,days:3};
const choice={modelId:'model',year:2020,label:'指定车型',availabilityHash:'a'.repeat(64)};
const scope={orderId:row.orderId,custodyId:row.id,startsAt,endsAt,checkedAt:'2031-02-22T00:00:00Z',locked:false,canPay:false};
const preview={...scope,kind:'R4_DESIGNATED_PREVIEW',sourceHash:'b'.repeat(64),target:{modelId:'model',year:2020,label:'指定车型',vehicleId:'car',lessorId:'lessor',lessorName:'出租方',requiresB03:true},
 returnPlan:{kind:'END_SEGMENT'},quote:{chargeDays:3,dailyDesignatedFen:99900,designatedFeeFen:299700,serviceFeeFen:80000,transportFen:0,totalFen:379700}};
test('designated quote filters use full days and Beijing time even for a short segment without rotation',()=>{
 assert.deepEqual(designatedPeriod(row,'2031-03-01T08:00','3'),dates);
 for(const days of ['2','15','3.2','4'])assert.throws(()=>designatedPeriod(row,'2031-03-01T08:00',days));
 assert.throws(()=>designatedPeriod({...row,returnedAt:startsAt},'2031-03-01T08:00','3'));
 assert.throws(()=>designatedPeriod(row,'2031-02-01T08:00','3'));
});
test('designated options and estimates reject foreign records, changed inventory and unexpected transaction states',()=>{
 assert.deepEqual(readDesignatedOptions({...scope,items:[choice]},row,dates).items,[choice]);
 assert.equal(readDesignatedPreview(preview,row,dates,choice).quote.totalFen,379700);
 for(const unknown of [{locked:true},{canPay:true},{orderId:'other'},{custodyId:'other'},{startsAt:endsAt},{endsAt:startsAt},{checkedAt:null}]){
  assert.throws(()=>readDesignatedOptions({...scope,...unknown,items:[choice]},row,dates));
  assert.throws(()=>readDesignatedPreview({...preview,...unknown},row,dates,choice));
 }
 assert.throws(()=>readDesignatedOptions({...scope,items:[{...choice,availabilityHash:'old'}]},row,dates));
 assert.throws(()=>readDesignatedPreview(preview,row,dates,{...choice,modelId:'different'}));
 assert.throws(()=>readDesignatedPreview({...preview,quote:{...preview.quote,totalFen:0}},row,dates,choice));
});
test('return coverage can restore the same model or redraw in the original package without promising a specific car',()=>{
 const segment={...row,segmentEndAt:'2031-05-01T00:00:00Z'};
 const back={kind:'ORIGINAL_MODEL',startsAt:endsAt,endsAt:'2031-04-03T00:00:00Z',modelCount:1};
 for(const kind of ['ORIGINAL_MODEL','PACKAGE_REDRAW']){
  assert.equal(readDesignatedPreview({...preview,returnPlan:{...back,kind}},segment,dates,choice).returnPlan.kind,kind);
 }
 for(const plan of [{kind:'END_SEGMENT'},{...back,startsAt},{...back,modelCount:0},{...back,endsAt:'2031-06-01T00:00:00Z'}]){
  assert.throws(()=>readDesignatedPreview({...preview,returnPlan:plan},segment,dates,choice));
 }
});
test('transport quote requires evidence even for zero distance and uses only the selected availability hash',()=>{
 const query=designatedQuery(dates,choice,'INSIDE_OUTER_RING','0','proof');
 assert.equal(query.get('distanceMeters'),'0');assert.equal(query.get('availabilityHash'),choice.availabilityHash);
 assert.equal(query.get('modelId'),'model');assert.equal(query.get('distanceEvidenceId'),'proof');
 assert.throws(()=>designatedQuery(dates,choice,'INSIDE_OUTER_RING','0',''));
 for(const km of ['0','-1','0.5',''])assert.throws(()=>designatedQuery(dates,choice,'OUTSIDE_OUTER_RING',km,'proof'));
});
