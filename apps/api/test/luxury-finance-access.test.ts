import test from 'node:test';
import assert from 'node:assert/strict';
import {allowed} from '../src/auth/role-policy';
import {luxuryFinanceRoute} from '../src/auth/luxury-finance-route';

test('settlement review and execution are separate from operational luxury product grants',()=>{
 assert.equal(allowed('FINANCE','luxury-settlements',true),true);
 assert.equal(allowed('FINANCE','luxury',true),false);
 assert.equal(allowed('FINANCE','products',true),false);
 assert.equal(allowed('OPERATIONS','luxury',true),true);
 assert.equal(allowed('OPERATIONS','luxury-settlements',false),true);
 assert.equal(allowed('OPERATIONS','luxury-settlements',true),false);
 assert.equal(allowed('SUPPORT','luxury-settlements',true),false);
 for(const [path,method,result]of [
  ['/admin/luxury/settlements/abc/review','POST',true],
  ['/admin/luxury/subscriptions/abc/customer-charges','GET',true],
  ['/admin/luxury/subscriptions/abc/customer-charges','POST',true],
  ['/admin/luxury/subscriptions/abc/customer-charges/x/execute','POST',true],
  ['/admin/luxury/subscriptions/abc/customer-charges/x/files/f','GET',true],
  ['/admin/luxury/subscriptions/abc/customer-charges/x/respond','POST',false],
  ['/admin/luxury/subscriptions/abc/customer-charges/x/execute/extra','POST',false],
  ['/admin/luxury/subscriptions/abc/recoveries','GET',true],
  ['/admin/luxury/subscriptions/abc/recoveries/x/complete','POST',false],
  ['/admin/luxury/subscriptions/abc/settlements/x/resolve-review','POST',true],
  ['/admin/luxury/settlements/abc/execute','POST',true],
  ['/admin/luxury/settlements/abc/payouts','POST',true],
  ['/admin/luxury/settlements/abc/unperformed','POST',true],
  ['/admin/luxury/settlements/abc/finance','GET',true],
  ['/admin/luxury/settlements/abc/finance','POST',false],
  ['/admin/luxury/settlements/abc/payouts/extra','POST',false],
  ['/admin/luxury/fulfillment-cases/abc','GET',true],
  ['/admin/luxury/fulfillment-cases','GET',true],
  ['/admin/luxury/fulfillment-cases','POST',false],
  ['/admin/luxury/fulfillment-cases/abc/responsibilities','POST',false],
  ['/admin/luxury/fulfillment-cases/abc/settlements','POST',false],
  ['/admin/luxury/maincar-offers/abc/publish','POST',false],
  ['/admin/luxury/scenarios/abc/replacement-expiry','POST',false],
  ['/admin/luxury/settlements/abc/review/extra','POST',false],
 ] as const)assert.equal(luxuryFinanceRoute(path,method),result);
});
