import test from 'node:test';
import {missingDocuments} from './private-documents';
import {exerciseCustomerExit} from './maincar-exit-journey';

for(const cause of ['PERSONAL','STATUTORY','EXPIRED'] as const){
 test('主驾独立结清 · 用车 10 天 697 公里 · '+({PERSONAL:'自愿退订',STATUTORY:'依法解除',EXPIRED:'暂停至到期'})[cause],
  {skip:process.env.NODE_ENV!=='test'||missingDocuments('maincar','maincarR7')},t=>exerciseCustomerExit(t,cause,697,'CUSTOMER'));
}
