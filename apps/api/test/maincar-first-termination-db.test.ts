import {missingDocuments} from './private-documents';
import test from 'node:test';
import {exerciseCustomerExit} from './maincar-exit-journey';

for(const [cause,km] of [['PERSONAL',697],['STATUTORY',697],['PERSONAL',20],['STATUTORY',20],['EXPIRED',697]] as const)
test('主驾首单 • 实用 10 天 '+km+' 公里 • '+(cause==='EXPIRED'?'暂停至到期，最低承诺和实车分成分开核对':cause==='STATUTORY'?
 '依法解除不折算额度，不扣普通解约补偿':'暂停保留整月里程，另行解除才折算，不重收最低承诺'),
 {skip:process.env.NODE_ENV!=='test'||missingDocuments('maincar','maincarR7')},t=>exerciseCustomerExit(t,cause,km,'WITH_PARTNER'));
