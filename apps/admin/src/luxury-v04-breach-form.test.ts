import test from 'node:test';
import assert from 'node:assert/strict';
import {breachTerminationBody} from './luxury/breach-termination-model.ts';
test('serious breach notice uses verified parties and preserves exact cause without duplicate penalty inputs',()=>{
 const view={orderRevision:4,sourceHash:'a'.repeat(64),breachSources:{holderId:'owner',recipients:[{id:'customer'},{id:'platform'}],bills:[{id:'bill'}]}};
 const v:any={category:'OVERDUE_PAYMENT',billId:'bill',reason:'default',clause:'14.1',cureMode:'DEMAND',authorityFrom:'2026-11-01T00:00:00Z',authorityUntil:'2027-01-01T00:00:00Z',groundOccurredAt:'2026-12-01T00:00:00Z',effectAt:'2026-12-05T00:00:00Z',cureArrivedAt:'2026-12-01T00:00:00Z',cureDeadline:'2026-12-04T00:00:00Z',unremediedAt:'2026-12-05T00:00:00Z'};
 for(let i=0;i<2;i++){v['notice'+i+'_arrivedAt']='2026-12-05T00:00:00Z';v['notice'+i+'_promptArrivedAt']='2026-12-05T00:00:00Z';}
 const b=breachTerminationBody(view,v);
 assert.equal(b.ground,'UNCURED_RENT_DEFAULT');assert.equal(b.holderId,'owner');assert.deepEqual(b.notices.map((n:any)=>n.recipientId),['customer','platform']);assert.equal(b.breach.billId,'bill');assert.equal('compensationAmount' in b,false);
 assert.throws(()=>breachTerminationBody(view,{...v,billId:'other-order'}));
 assert.throws(()=>breachTerminationBody(view,{...v,cureMode:'IMMEDIATE'}));
});

const r4={orderRevision:7,sourceHash:'b'.repeat(64),breachSources:{documentRelease:'R4',holderId:'owner',recipients:[{id:'customer'},{id:'platform'}],assignments:[{id:'use',vehicleId:'vehicle',startAt:'2026-10-01T00:00:00Z',endAt:null}]}};
const at='2026-12-12T00:00:00Z';
const facts={clause:'14.1',authorityFrom:'2026-10-01T00:00:00Z',authorityUntil:'2027-01-01T00:00:00Z',cureMode:'IMMEDIATE',groundOccurredAt:'2026-12-11T00:01:00Z',effectAt:at,groundEvidenceFileIds:['one','two'],notice0_arrivedAt:at,notice1_arrivedAt:at,notice0_promptArrivedAt:at,notice1_promptArrivedAt:at};
test('R4 speed needs actual speed at least 180 above the limit and evidence from this delivery',()=>{
 const speed={category:'EXCESS_SPEED',assignmentId:'use',actualKmh:'180',limitKmh:'120.5',speedEvidenceFileId:'one',limitEvidenceFileId:'two'};
 const body=breachTerminationBody(r4,{...facts,...speed});
 assert.deepEqual(body.breach,{...speed,clause:'14.1',actualKmh:180,limitKmh:120.5});
 assert.throws(()=>breachTerminationBody({...r4,breachSources:{...r4.breachSources,documentRelease:'V0.4'}},{...facts,...speed}));
 for(const change of [{actualKmh:'179.99'},{limitKmh:'180'},{assignmentId:'absent'},{limitEvidenceFileId:'not-uploaded'},{groundOccurredAt:'2026-09-30T23:59:00Z'},{notice0_arrivedAt:'2026-12-10T00:00:00Z'}])assert.throws(()=>breachTerminationBody(r4,{...facts,...speed,...change}));
});
test('R4 neglect counts only attributable unresolved records after seven days and keeps fines in cents',()=>{
 const record={reference:'first',assignmentId:'use',occurredAt:'2026-12-01T04:00:00Z',points:7,fineAmount:25035,officialEvidenceFileId:'one',reviewEvidenceFileId:'two',status:'UNRESOLVED_ATTRIBUTABLE'};
 const other={...record,reference:'second',points:6,status:'JUSTIFIED'};
 const notice={category:'TRAFFIC_NEGLECT',noticeArrivedAt:'2026-12-04T00:00:00Z',arrivalEvidenceFileId:'two',noticeEvidenceFileId:'two',requirements:'处理通知所列违法记录',records:[record,other]};
 assert.deepEqual(breachTerminationBody(r4,{...facts,...notice}).breach,{...notice,clause:'14.1'});
 for(const change of [{groundOccurredAt:'2026-12-11T00:00:00Z'},{records:[record,record]},{records:[{...record,points:6},other]},{records:[{...record,occurredAt:at}]},{records:[{...record,fineAmount:2.5}]},{records:[]}])assert.throws(()=>breachTerminationBody(r4,{...facts,...notice,...change}));
});
