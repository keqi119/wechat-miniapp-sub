import {test} from 'node:test';
import assert from 'node:assert/strict';
import {cooperationLabel,termDates} from './cooperation-label.ts';

test('逐车约定显示保底月额或逐车比例，缺失字段不参与算术',()=>{
 const period={number:'C-22',version:'A',startsAt:'2026-11-30T17:15:02.000Z',endsAt:'2027-12-01T16:00:00.000Z'};
 const fixed={...period,mode:'FIXED_RENT' as const,monthlyAmountFen:3099901};
 const share={...period,mode:'REVENUE_SHARE' as const};
 assert.deepEqual(cooperationLabel({partnerRateBps:null,luxuryTerm:fixed}),{title:'固定保底租金',text:'¥30,999.01 / 自然月'});
 assert.equal(cooperationLabel({partnerRateBps:null,luxuryTerm:{...fixed,monthlyAmountFen:undefined}}).text,'待核对');
 assert.deepEqual(cooperationLabel({partnerRateBps:7750,luxuryTerm:share}),{title:'收入分成',text:'合作商 77.50% · 平台 22.50%'});
 assert.equal(cooperationLabel({partnerRateBps:null,luxuryTerm:share}).text,'待核对');
 assert.equal(cooperationLabel({partnerRateBps:0}).text,'合作商 0.00% · 平台 100.00%');
 assert.equal(cooperationLabel({partnerRateBps:10000,luxuryTerm:fixed}).text,'待核对');
 assert.equal(termDates(fixed),'2026-12-01 01:15:02 至 2027-12-02 00:00:00 前');
});
