import test from 'node:test';
import assert from 'node:assert/strict';
import {recordLocation,listLocation} from './process-navigation.ts';

test('月结列表和明细往返保留合作商与页码，不把合作商条件带入其他业务',()=>{
 const list='#partner-settlements?ownerId=owner-b&page=2';
 const detail=recordLocation(list,'st-88','details');
 assert.equal(detail,list+'&record=st-88&view=details');
 assert.equal(listLocation(detail),list);
 assert.equal(recordLocation(detail,''),list);
 for(const hash of ['#orders?ownerId=owner-b','#partner-settlements?ownerId=','#partner-settlements?ownerId=owner-b&ownerId=owner-c',
   '#partner-settlements?ownerId=owner%2Fb','#partner-settlements?ownerId='+('s'.repeat(129))]){
  assert.equal(recordLocation(hash,'st-88','details'),hash);
 }
 const standalone='#partner-settlements?record=owner-b&view=accounts';
 assert.equal(recordLocation(standalone,'owner-b','accounts'),standalone);
});
