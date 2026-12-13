import assert from 'node:assert/strict';
import test from 'node:test';
import {randomUUID} from 'node:crypto';
import {checkTransferWindow,nextTransfer,transferCommand} from '../src/luxury-blindbox/designation-transfer-policy';

const startsAt=new Date('2026-12-23T10:00:00+08:00'),endsAt=new Date(+startsAt+3*86400000);
const command={leg:'DESIGNATED_DELIVERY',actualAt:startsAt.toISOString(),location:'交车区',agent:'出租方交付专员',energy:'油量 80%',
 readingKm:530,inspection:'车身完整，车内及功能正常',accessories:'随车证件、钥匙一把',opinion:'双方无异议',authorityChecked:true,
 qualificationChecked:true,fileIds:['proof-1001'],version:'a'.repeat(64),idempotencyKey:randomUUID()};
const current={startsAt,endsAt,paidAt:new Date(+startsAt-1000),now:endsAt};
const delivered={leg:'DESIGNATED_DELIVERY',status:'COMPLETED'};
const received={leg:'ORIGINAL_RETURN',status:'COMPLETED'};
const returned={leg:'DESIGNATED_RETURN',status:'COMPLETED'};

test('B08 binds the actual attestation to this offer without trusting a posted VIN, price or file list duplicates',()=>{
 assert.ok(transferCommand.safeParse(command).success);
 for(const change of [{fileIds:[]},{fileIds:['same','same']},{vehicleId:'x'},{feeFen:1},{location:'  '},{energy:''},
  {agent:''},{opinion:''},{accessories:''},{qualificationChecked:false},{authorityChecked:false},{actualAt:'2026-12-23'},
  {leg:'ROTATION'},{readingKm:1.5},{version:'x'},{leg:'DESIGNATED_RETURN',previousRevision:1}]){
  assert.equal(transferCommand.safeParse({...command,...change}).success,false,JSON.stringify(change));
 }
 const {qualificationChecked,...returnBody}=command;
 assert.equal(transferCommand.safeParse(returnBody).success,false);
 assert.ok(transferCommand.safeParse({...returnBody,leg:'DESIGNATED_RETURN'}).success);
});
test('booking, publishing, objection and acknowledgement do not transfer actual custody',()=>{
 assert.equal(nextTransfer([]),'ORIGINAL_RETURN');
 assert.equal(nextTransfer([received]),'DESIGNATED_DELIVERY');
 for(const status of ['PUBLISHED','CUSTOMER_CONFIRMED'])assert.equal(nextTransfer([received,{...delivered,status}]),null);
 assert.equal(nextTransfer([received,{...delivered,status:'OBJECTION_SUBMITTED'}]),'DESIGNATED_DELIVERY');
 assert.equal(nextTransfer([received,delivered]),'DESIGNATED_RETURN');
 assert.equal(nextTransfer([received,delivered,returned]),null);
 for(const rows of [[delivered],[received,returned],[received,received],[received,{...delivered,status:'PUBLISHED'},returned],
  [received,{...delivered,status:'SUPERSEDED'}],[{...received,status:'DRAFT'}]])assert.throws(()=>nextTransfer(rows));
});
test('approved coverage is half open, real early and late receipts are recorded and delivery cannot predate receipt',()=>{
 const run=(leg:'ORIGINAL_RETURN'|'DESIGNATED_DELIVERY'|'DESIGNATED_RETURN',time:number,prior:number|null,now=+endsAt)=>
  checkTransferWindow({...current,leg,actualAt:new Date(time),priorAt:prior===null?null:new Date(prior),now:new Date(now)});
 run('ORIGINAL_RETURN',+startsAt-1,null);
 run('DESIGNATED_DELIVERY',+startsAt,+startsAt);
 run('DESIGNATED_DELIVERY',+endsAt-1,+startsAt);
 run('DESIGNATED_RETURN',+startsAt+1,+startsAt);
 run('DESIGNATED_RETURN',+endsAt+100,+startsAt,+endsAt+100);
 assert.throws(()=>run('DESIGNATED_DELIVERY',+startsAt-1,+startsAt-2));
 assert.throws(()=>run('DESIGNATED_DELIVERY',+endsAt,+startsAt));
 assert.throws(()=>run('DESIGNATED_DELIVERY',+startsAt,+startsAt+1));
 assert.throws(()=>run('DESIGNATED_DELIVERY',+startsAt,null));
 assert.throws(()=>run('DESIGNATED_RETURN',+endsAt+1,+startsAt));
 assert.throws(()=>run('DESIGNATED_RETURN',+startsAt,+startsAt+1));
 assert.throws(()=>run('ORIGINAL_RETURN',+startsAt-1001,null));
});
