import {test} from 'node:test';
import assert from 'node:assert/strict';
import {selectRecoveryInventory,returnWindow,requireRecoveryBridge} from '../src/luxury-blindbox/designation-recovery-policy';
import {buildCandidateSnapshot} from '../src/luxury-blindbox/candidates';

const scope=[
 {key:'a',label:'原车型',years:[{modelId:'a18',year:2018},{modelId:'a19',year:2019}]},
 {key:'b',label:'同类车型',years:[{modelId:'b20',year:2020}]},
 {key:'c',label:'其他车型',years:[{modelId:'c21',year:2021}]},
];
const stock=(id:string,modelId:string)=>({id,modelId,agreementVersionId:id,agreementHash:'1'.repeat(64),lessorId:'owner',lessorName:'出租人'});
const a=stock('A','a18'),sibling=stock('A2','a19'),current=stock('B','b20'),other=stock('B2','b20'),c=stock('C','c21');
const at=new Date('2026-12-23T01:00:00Z'),hour=3600000,end=new Date(+at+50*24*hour);
test('R4 B05 priority matches the original model group across years, never a fixed VIN or a car outside this package',()=>{
 const result=selectRecoveryInventory(scope,[current,sibling,a,c,other,stock('X','no')],'a','B');
 assert.equal(result.kind,'ORIGINAL_MODEL');assert.deepEqual(result.vehicles,[sibling,a]);
 assert.deepEqual(selectRecoveryInventory(scope,[sibling,current,other],'a','B').vehicles,[sibling]);
 assert.throws(()=>selectRecoveryInventory(scope,[current],'a','B'));
 assert.throws(()=>selectRecoveryInventory(scope,[a,other],'bad','B'));
});
test('a missing original model admits the same model as the designated car under another VIN with equal model weights',()=>{
 const result=selectRecoveryInventory(scope,[current,c,other,stock('B3','b20')],'a','B');
 assert.equal(result.kind,'PACKAGE_REDRAW');
 const items=buildCandidateSnapshot(scope,result.vehicles,at).items;
 assert.equal(items.length,2);assert.ok(items.every(m=>m.probability.denominator===2));
 assert.ok(items.some(m=>m.vehicles.length===2)&&items.every(m=>m.vehicles.every(v=>v.vehicleId!=='B')));
});
test('scheduled recovery coverage is bounded by the segment, a late return uses the actual receipt and never creates extra time',()=>{
 assert.equal(+returnWindow(at,end,null).endsAt,+at+720*hour);
 assert.equal(+returnWindow(at,end,new Date(+at-hour)).startsAt,+at);
 const late=new Date(+at+3*hour);
 assert.equal(+returnWindow(at,end,late).startsAt,+late);
 assert.equal(+returnWindow(at,new Date(+at+2*hour),null).endsAt,+at+2*hour);
 assert.throws(()=>returnWindow(at,at,null));
 assert.throws(()=>returnWindow(at,end,end));
});
test('a valid physical A→B→A bridge requires both receipts, the same segment and an explicit recovery allocation',()=>{
 const previous={id:'original',segmentReservationId:'seg',vehicleId:'A',returnedAt:new Date(+at-6*hour),returnKind:'EXCHANGE_RETURN'};
 const middle={vehicleId:'B',returnedAt:at,count:1,assignmentId:null};
 const target={vehicleId:'A',segmentId:'seg',at,sourceKey:'recovery:original'};
 requireRecoveryBridge(previous,middle,target);
 for(const bad of [{vehicleId:'B'},{sourceKey:'rotation:original'},{segmentId:'other'},{at:new Date(+at-1)}])
  assert.throws(()=>requireRecoveryBridge(previous,middle,{...target,...bad}));
 for(const bad of [{vehicleId:'A'},{count:0},{returnedAt:null},{assignmentId:'still-driving'}])
  assert.throws(()=>requireRecoveryBridge(previous,{...middle,...bad},target));
});
