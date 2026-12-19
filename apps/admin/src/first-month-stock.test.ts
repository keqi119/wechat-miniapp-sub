import {test} from 'node:test';
import assert from 'node:assert/strict';
import {applicationStatus} from './luxury/application-status.ts';
import {stockLines,vehicleStatus,coverageRange,beijingSecond} from './luxury/stock-status.ts';

const offer:any={status:'PUBLISHED',id:'offer',canApply:false,catalogState:'VISIBLE',termMonthlyFees:{3:3899900,6:3599900,12:3299900},
 checkoutMode:'MAINCAR_ORDER_V1',checkoutReadiness:{ready:true,blockers:[]},applicationCheck:{billingPolicy:'MAINCAR_30D_PREPAID_V1',
 noticeVersion:2,sourceReady:true,transactionsEnabled:false,asOfDate:'2026-12-19'}};
const available={checked:1,free:1,occupied:0,maintenance:0,issues:[],currentValid:1};
const missing={code:'INSURANCE_COMMERCIAL_DISCLOSURE',target:'insurance',message:'商业险缺少可向客户披露的单车附件'};
test('free vehicle with a disclosure issue is not a schedule conflict; signing remains independent',()=>{
 const row=applicationStatus({...offer,stockReview:{...available,issues:[missing]}});
 assert.equal(row.ready,false);assert.match(row.detail,/车辆空闲/);assert.match(row.detail,/商业险.*单车附件/);
 assert.match(row.detail,/签约未开放/);assert.doesNotMatch(row.detail,/档期|占用/);
 const good=applicationStatus({...offer,stockReview:available,canApply:true});
 assert.equal(good.ready,true);
 assert.match(good.detail,/车辆空闲.*当前保险有效.*签约未开放/);
 assert.doesNotMatch(good.detail,/占用|冲突/);
});
test('show independent contract, insurance and actual occupation problems without inventing missing facts',()=>{
 const row=applicationStatus({...offer,stockReview:{...available,occupied:1,free:0,issues:[missing,{code:'OCCUPIED',message:'车辆已占用'}]},
  checkoutReadiness:{ready:false,blockers:[{code:'MAINCAR_ORDER_PRODUCT',message:'商品未匹配 R8'}]}});
 assert.match(row.detail,/R8/);assert.match(row.detail,/单车附件/);assert.match(row.detail,/占用/);
 assert.match(applicationStatus(offer).detail,/未核实/);
 assert.match(stockLines(null).join(''),/未核实/);
 assert.match(stockLines({...available,free:2}).join(''),/未核实/);
 assert.doesNotMatch(stockLines(available).join(''),/冲突|未核实/);
});
test('current coverage, maintenance and half-open future timestamps are distinct',()=>{
 const now='2026-12-19T14:34:29.000Z';
 assert.equal(beijingSecond(now),'2026-12-19 22:34:29');
 assert.match(coverageRange({startsAt:now,endsAt:'2027-01-18T14:34:29.000Z'}),/2026-12-19 22:34:29.*2027-01-18 22:34:29.*截止.*不含/);
 assert.match(coverageRange({startsAt:now,endsAt:'invalid'}),/未核实/);
 assert.match(vehicleStatus({occupancy:'FREE',currentValid:true}),/车辆空闲.*当前保险有效/);
 assert.match(vehicleStatus({occupancy:'MAINTENANCE',currentValid:true}),/维修/);
 assert.doesNotMatch(vehicleStatus({occupancy:'FREE',currentValid:false}),/当前保险有效/);
 assert.match(stockLines({...available,checked:2,occupied:1}).join(''),/1 台空闲/);
});
