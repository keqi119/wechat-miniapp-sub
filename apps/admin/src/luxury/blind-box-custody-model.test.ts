import test from 'node:test';
import assert from 'node:assert/strict';
import {beijingInstant,beijingField,rotationNoticeLabel} from './blind-box-custody-model.ts';

test('Beijing exchange and retention inputs preserve the exact deadline, including seconds',()=>{
 const stamp='2026-12-30T18:04:37.123Z';
 assert.equal(beijingField(stamp),'2026-12-31T02:04:37.123');
 assert.equal(beijingInstant(beijingField(stamp)),stamp);
 assert.equal(beijingInstant('2027-01-01T08:30'),'2027-01-01T00:30:00.000Z');
 assert.throws(()=>beijingInstant(''));
});
test('a prepared rotation and a verified customer receipt have different statuses',()=>{
 assert.equal(rotationNoticeLabel(null),'待安排');
 assert.equal(rotationNoticeLabel({receivedAt:null,timely:null,status:'READY'}),'已安排 · 待客户接收');
 assert.equal(rotationNoticeLabel({receivedAt:'2026-12-20',timely:false,status:'DRAWN'}),'已接收 · 未满足提前通知时限');
 assert.equal(rotationNoticeLabel({receivedAt:'2026-12-20',timely:true,status:'CONFIRMED'}),'已接收 · 符合通知时限');
 assert.equal(rotationNoticeLabel({receivedAt:null,timely:null,status:'CANCELLED'}),'轮换已取消');
});
