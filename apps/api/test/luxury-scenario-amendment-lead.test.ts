import test from 'node:test';
import assert from 'node:assert/strict';
import {amendmentLeadRequestedAt} from '../src/luxury-scenarios/scheduling-policy';
test('changing only return date keeps the accepted start lead time',()=>{
 const requestedAt=new Date('2026-11-16T10:00:00+08:00'),startAt=new Date('2026-11-26T10:00:00+08:00'),now=new Date('2026-11-25T10:00:00+08:00');
 assert.equal(+amendmentLeadRequestedAt(requestedAt,startAt,startAt,requestedAt,now),+requestedAt);
 const priorAmendment=new Date('2026-11-20T10:00:00+08:00');
 assert.equal(+amendmentLeadRequestedAt(requestedAt,startAt,startAt,priorAmendment,now),+priorAmendment);
 assert.equal(+amendmentLeadRequestedAt(requestedAt,startAt,new Date(+startAt+86400000),priorAmendment,now),+now);
});
