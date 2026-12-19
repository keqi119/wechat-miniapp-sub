import assert from 'node:assert/strict';
import test from 'node:test';
import {luxuryAppId} from '../src/business-scope/policy';
import {flexRule} from '../src/luxury-blindbox/flex-policy';
import {drawMileageBill,guardDrawMileage} from '../src/luxury-blindbox/mileage-payment';
import {segmentEvidence} from '../src/vehicle-changes/segment-evidence';
import {hash} from '../src/common/data';

const at=new Date('2026-11-01T12:00:00Z');
const order:any={id:'order',customerId:'buyer',originAppId:luxuryAppId,businessKind:'LUXURY_BLIND_BOX',
 contractMode:'ELECTRONIC',status:'ACTIVE',finalPlanSnapshot:{blindBoxPackageSnapshot:{ruleVersionId:flexRule}}};
const bill:any={orderId:'order',customerId:'buyer',type:'MILEAGE_EXCESS',sequence:3,status:'PENDING',
 createdBy:'operator',reviewedBy:'finance',reviewedAt:at,amount:45000,paidAmount:0};
const isCode=(code:string)=>(error:any)=>error?.getResponse?.().error?.code===code;
test('only a signed-policy R5 excess line takes this payment route',()=>{
 assert.ok(drawMileageBill(bill,order));
 for(const type of ['SUBSCRIPTION','DEPOSIT','EXTRA_FEE','BLIND_BOX_MINIMUM'])assert.ok(!drawMileageBill({type},order));
 for(const alt of [{businessKind:'STANDARD_SUBSCRIPTION'},{businessKind:'LUXURY_MAINCAR'},{finalPlanSnapshot:null},
  {finalPlanSnapshot:{blindBoxPackageSnapshot:{ruleVersionId:'R4'}}}])assert.ok(!drawMileageBill(bill,{...order,...alt}));
});
test('closed checkout blocks a new request but a captured payment must still be reconciled',async()=>{
 const key='LUXURY_BLIND_BOX_CHECKOUT_ENABLED',old=process.env[key];
 try{
  process.env[key]='false';
  await assert.rejects(guardDrawMileage({} as any,bill,order,at,'PAY'),isCode('DRAW_MILEAGE_DISABLED'));
  let read=false;
  const tx:any={usagePeriod:{findMany:async()=>{read=true;return [];}}};
  await assert.rejects(guardDrawMileage(tx,bill,order,at,'CAPTURE',at),isCode('DRAW_MILEAGE_SOURCE'));
  assert.equal(read,true);
 }finally{if(old===undefined)delete process.env[key];else process.env[key]=old;}
});
test('a fee cannot be collected using another party, unreviewed revision, unrelated stage or missing capture time',async()=>{
 const reject=(line:any,source:any,time?:Date)=>assert.rejects(
  guardDrawMileage({} as any,{...bill,...line},{...order,...source},at,'CAPTURE',time),isCode('DRAW_MILEAGE_SOURCE'));
 for(const alt of [{originAppId:'other'},{contractMode:'OFFLINE'},{customerId:'else'},{status:'COMPLETED'},{id:'else'}])
  await reject({},alt,at);
 for(const alt of [{paidAmount:1},{amount:0},{reviewedBy:bill.createdBy},{status:'REVIEWED'},
   {serviceStageId:'other'},{luxurySegmentId:'other'},{reviewedAt:null},{createdBy:null}])await reject(alt,{},at);
 for(const time of [undefined,new Date(+at-1),new Date(+at+1)])await reject({},{},time);
});
test('a historical meter hash remains byte-for-byte stable when rechecked for payment',async()=>{
 const s:any={assignmentId:'a',vehicleId:'v',startAt:at,endAt:null,startReadingKm:null,endReadingKm:900,
  readingId:'r',endHandoverId:null};
 const tx:any={mileage:{findUniqueOrThrow:async()=>({fileIds:['one','two']})}};
 const proof=await segmentEvidence(tx,s,800);
 assert.equal(proof.frozenHash,hash({...s,startReadingKm:800,fileIds:['one','two']}));
 assert.notEqual((await segmentEvidence(tx,s,801)).frozenHash,proof.frozenHash);
 assert.notEqual((await segmentEvidence(tx,{...s,vehicleId:'w'},800)).frozenHash,proof.frozenHash);
});
