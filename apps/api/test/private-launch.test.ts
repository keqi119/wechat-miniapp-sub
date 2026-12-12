import {test} from 'node:test';
import assert from 'node:assert/strict';
import {hash} from '../src/common/data';
import {approvedLaunch,buildBlindBoxLaunchReview} from '../src/luxury-blindbox/launch';
import {packageFees} from '../src/luxury-blindbox/package-policy';
import {missingDocuments} from './private-documents';

const source={
 launchRoster:[[1,'PERFORMANCE','SPORT','法拉利',2018,'城市示例甲'],[2,'BUSINESS','TOUR','宾利',2019,'城市示例乙']],
 packages:[{key:'PERFORMANCE',monthlyFen:1200000,name:'示例一'},{key:'BUSINESS',monthlyFen:1350000,name:'示例二'}],
};
const blocked=(e:any)=>e.getResponse?.().error?.code==='BLIND_BOX_LAUNCH_UNAVAILABLE'&&!e.message.includes('internal-operator-path');
test('pricing release is lazy, immutable and distinct from package calculations',()=>{
 let count=0;
 const load=approvedLaunch(hash(source),()=>{count++;return JSON.stringify(source);});
 assert.equal(count,0);
 assert.ok(packageFees(1200000));
 assert.deepEqual(load(),source);
 assert.ok(Object.isFrozen(load().packages[0]));
 assert.ok(Object.isFrozen(load().launchRoster[0]));
 assert.equal(count,1);
});
test('absent, malformed or stale launch files never supply guessed terms',()=>{
 for(const read of [()=>{throw Error('internal-operator-path');},()=>'{',()=>JSON.stringify({...source,packages:[]})]){
  assert.throws(approvedLaunch(hash(source),read),blocked);
 }
});
test('missing launch files leave unrelated services importable but block new launch review',{skip:!missingDocuments('launch')},()=>{
 assert.throws(()=>buildBlindBoxLaunchReview([]),blocked);
});
