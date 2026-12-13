import assert from 'node:assert/strict';
import {test} from 'node:test';
import {canonicalHash} from '../src/customers/types';
import {evidenceFor,summarizePerformance,reviewRequest,overlaps,type RentDrive} from '../src/partners/rent-performance-policy';

const at=(day:string)=>Date.parse('2026-'+day+':00+08:00');
const day=86400000;
const start=at('10-01T00:00'),exit=at('12-04T16:05');
const term={mode:'REVENUE_SHARE',number:'C03-A',version:'A',vin:'TEST0000000000001',plateNumber:'合成 A',
 vehicleId:'V1',partnerRateBps:5500,rounding:'LARGEST_REMAINDER'};
const proof={agreementId:'c',agreementVersionId:'c1',contentHash:'e'.repeat(64),ownerId:'o',term,archiveVersionId:'arc',
 startsAt:new Date(start),endsAt:new Date(exit),signedSha256:'a'.repeat(64)} as any;
const snapshot={schema:'LUXURY_COOPERATION_R4',mode:term.mode,number:term.number,version:term.version,vin:term.vin,
 termHash:canonicalHash(term),archiveVersionId:'arc',signedSha256:proof.signedSha256,
 startsAt:new Date(start).toISOString(),endsAt:new Date(exit+7*day).toISOString()};
const supply={assignmentId:'a',ownerId:'o',agreementVersionId:'c1',vehicleId:'V1',vin:term.vin,contentHash:proof.contentHash,
 source:'MAIN' as const,archiveIds:['contract-1'],segmentId:'seg',term:snapshot,rate:5500};
const order={id:'ord',customerId:'client-confidential'};
const s=at('10-28T15:12'),e=at('11-04T15:12');
const assignment={id:'a',orderId:'ord',customerId:order.customerId,vehicleId:'V1',status:'CLOSED',startAt:new Date(s),endAt:new Date(e),
 deliveryHandoverId:'d-a',returnHandoverId:'r-a',startReadingKm:2,endReadingKm:10};
const d={id:'d-a',orderId:'ord',customerId:order.customerId,assignmentId:'a',vehicleId:'V1',type:'DELIVERY',actualAt:new Date(s),readingKm:2,
 manifestHash:'b'.repeat(64),status:'COMPLETED',completedAt:new Date(s+5000)};
const r={...d,id:'r-a',type:'RETURN',readingKm:10,actualAt:new Date(e),completedAt:new Date(e+5000)};
const receipt={receiptId:'physical-return',receiptHash:'c'.repeat(64)};
const result=(fields:Record<string,unknown>={})=>evidenceFor({assignment,order,delivery:d,returned:r,receipt,supply,proof,now:exit+200*day,...fields} as any);
const valid=()=>result() as RentDrive;
const code=(e:any)=>e.getResponse?.().error?.code==='C03_DRIVE_SOURCE';

test('换车收回以已复核的实收记录为准，未复核的里程变化不可替换原交接',()=>{
 const returned={...r,type:'SWAP_RETURN',actualAt:new Date(e-300000),readingKm:9};
 assert.throws(()=>result({returned}),code);
 assert.equal(result({returned,receipt:{...receipt,correctedSwap:true}}).endAt,e);
 assert.throws(()=>result({returned:{...returned,type:'RETURN'},receipt:{...receipt,correctedSwap:true}}),code);
});

test('只接受约定、实车和自然月，不允许传入比例、时段或应得金额',()=>{
 const req={vehicleId:'V1',agreementVersionId:'c1',month:'2026-11'};
 assert.deepEqual(reviewRequest.parse(req),req);
 for(const delta of [{amount:1},{month:'2026-13'},{ownerId:'o'},{rate:5},{from:new Date()},{assignmentId:'a'}])
  assert.equal(reviewRequest.safeParse({...req,...delta}).success,false);
});

test('已退出且已转绑的车辆，历史履约只核原归属、原归档和当时的约定，不按到账日或新版本判断',()=>{
 const v=valid();
 assert.equal(v.ownerId,'o');assert.equal(v.agreementVersionId,'c1');assert.equal(v.partnerRateBps,5500);
 assert.equal(v.startAt,s);assert.equal(v.endAt,e);assert.equal(v.receiptId,receipt.receiptId);
 assert.equal(v.vin,term.vin);assert.equal(v.signedSha256,proof.signedSha256);
 assert.equal(v.digest,result({now:exit+100*day}).digest);
 for(const f of [{ownerId:'else'},{agreementVersionId:'c2'},{contentHash:'x'},{vin:'alien'},{vehicleId:'V2'},{archiveIds:[]},
  {rate:4000},{assignmentId:'a2'},{term:{...snapshot,termHash:'bad'}},{term:{...snapshot,signedSha256:'bad'}},
  {term:{...snapshot,archiveVersionId:'new'}},{term:{...snapshot,endsAt:new Date(e-1).toISOString()}}])
  assert.throws(()=>result({supply:{...supply,...f}}),code);
 assert.throws(()=>result({proof:{...proof,endsAt:new Date(e-1)}}),code);
 assert.equal(result({proof:{...proof,endsAt:new Date(e)}}).endAt,e);
 assert.throws(()=>result({proof:{...proof,startsAt:new Date(s+1)}}),code);
});

test('候选、预留、未还和伪造交还来源均不可作为已完成时长；重复 VIN 可以再次真实交接',()=>{
 for(const f of [{delivery:null},{returned:null},{receipt:null},{now:e-1},{receipt:{...receipt,receiptHash:'invalid'}},
  {assignment:{...assignment,status:'ACTIVE'}},{order:{...order,customerId:'another'}},{delivery:{...d,actualAt:new Date(s+1)}},
  {delivery:{...d,readingKm:20}},{returned:{...r,orderId:'different'}},{delivery:{...d,status:'PUBLISHED'}},
  {returned:{...r,readingKm:9}},{returned:{...r,vehicleId:'other'}},{returned:{...r,assignmentId:'prev'}}])
  assert.throws(()=>result(f),code);
 const next={...valid(),id:'a2',startAt:e,endAt:e+day,deliveryId:'d2',returnId:'r2',receiptId:'p2'};
 assert.deepEqual([...overlaps([valid(),next])],[]);
 assert.deepEqual([...overlaps([valid(),{...next,startAt:e-1}])].sort(),['a','a2']);
 assert.deepEqual([...overlaps([valid(),{...next,returnId:r.id}])].sort(),['a','a2']);
});

test('北京时间按自然月截取，月底跨月只计本月；风险记录不混入实车时长，现场查阅不泄露客户',()=>{
 const first=valid();
 const out=summarizePerformance(proof,'2026-11',[first],[{status:'OPEN'},{status:'CHECK'}],exit+day);
 assert.equal(out.confirmedMs,e-at('11-01T00:00'));assert.equal(out.pendingCount,2);
 assert.equal(out.entries[0].from,'2026-10-31T16:00:00.000Z');assert.equal(out.entries[0].to,r.actualAt.toISOString());
 assert.equal(out.entries[0].deliveryId,'d-a');assert.equal(out.entries[0].receiptId,receipt.receiptId);
 assert.equal(out.entries[0].digest,first.digest);
 assert.equal(out.confirmedMs+summarizePerformance(proof,'2026-10',[first],[],exit+day).confirmedMs,e-s);
 assert.ok(!JSON.stringify(out).includes('client-confidential'));
 assert.equal(summarizePerformance(proof,'2026-12',[first],[],exit+day).entries.length,0);
 const colliding={...first,id:'dup',startAt:s+1000};
 const disputed=summarizePerformance(proof,'2026-11',[first,colliding],[],exit+day);
 assert.equal(disputed.confirmedMs,0);assert.equal(disputed.pendingCount,2);
 assert.throws(()=>summarizePerformance(proof,'2026-11',[{...first,ownerId:'else'}],[],exit+day),code);
});

test('抽卡与指定车用实际供应版本，保底车不假设为分成，签约模式不能串用',()=>{
 const t={...term,mode:'FIXED_RENT',partnerRateBps:undefined,monthlyAmountFen:1000000};
 const drive=result({delivery:{...d,type:'SWAP_DELIVERY'},supply:{...supply,source:'DESIGNATED',term:undefined,rate:undefined},proof:{...proof,term:t}});
 assert.equal(drive.mode,'FIXED_RENT');assert.equal(drive.partnerRateBps,null);
 assert.throws(()=>result({supply:{...supply,term:undefined}}),code);
 assert.throws(()=>result({supply:{...supply,source:'DRAW',term:undefined,rate:undefined,vin:'mismatch'}}),code);
});
