import test from 'node:test';
import assert from 'node:assert/strict';
import {hash} from '../src/common/data';
import {offlineSwapHandoverHash,assertOfflineSwapHandoverSource} from '../src/vehicle-changes/offline-physical-source';

test('segment identity is frozen in a scene physical source before online publication',()=>{
 const data={luxurySegmentId:'segment',orderId:'o',customerId:'c',changeId:'change',type:'SWAP_RETURN',vehicleId:'v',assignmentId:'a',actualAt:new Date('2026-12-20T10:00:00+08:00'),readingKm:600,fileIds:['proof'],checklist:[]};
 const q={id:'q',changeId:'change',commercialHash:'commercial',snapshot:{schema:'LUXURY_SCENE_V1',executionMode:'ELECTRONIC',serviceScope:'SEGMENT',termsSourceId:'segment'}},change={id:'change',orderId:'o',customerId:'c',activeQuoteId:'q'},h={...data,executionMode:'ELECTRONIC',manifestHash:hash({...data,quoteId:q.id,commercialHash:q.commercialHash})};
 assert.equal(offlineSwapHandoverHash(h,q),h.manifestHash);assert.doesNotThrow(()=>assertOfflineSwapHandoverSource(h,change,q));assert.throws(()=>assertOfflineSwapHandoverSource({...h,luxurySegmentId:'another'},change,q));
 const {luxurySegmentId,...legacy}=data,old={...q,snapshot:{executionMode:'ELECTRONIC'}},oldH={...legacy,executionMode:'ELECTRONIC',manifestHash:hash({...legacy,quoteId:q.id,commercialHash:q.commercialHash})};assert.equal(offlineSwapHandoverHash(oldH,old),oldH.manifestHash);
});
