import {test} from 'node:test';
import assert from 'node:assert/strict';
import {addPublicationFacts} from './publish-readiness-fixture';
import {supplyWindow,selectedStockHash} from '../src/luxury-maincar/model-supply';
import {inspectCustomerCoverage,firstDeliveryCoverageAt} from '../src/insurance/delivery-coverage';
import {stockMessages,stockSummary} from '../src/luxury-maincar/stock-diagnosis';

const at=(s:string)=>new Date(s+'+08:00');
const day='2026-12-19', now=at(day+'T22:55:00'), month=30*86400000;
const start=at(day+'T22:34:29'), end=new Date(+now+month);
function fixture(){
 const vehicle={id:'vehicle',modelDefinitionId:'model',vin:'L'+'S'.repeat(16),plateNumber:'沪'+'A'+'0'.repeat(5)};
 const tx:any={vehicle:{findUnique:async()=>vehicle}};
 const {policies,files,bindings}=addPublicationFacts(tx,vehicle);
 const commercial=policies.find(p=>p.versions[0].policyType==='COMMERCIAL').versions[0];
 tx.insurancePolicyVersion={findMany:async({where}:any)=>policies.flatMap(p=>p.versions).filter(v=>where.id.in.includes(v.id))};
 const dates=(v:any,a:Date,b:Date)=>{
  v.startAt=a;v.endAt=b;
  Object.assign(v.registrationSnapshot.policy,{startAt:a.toISOString(),endAt:b.toISOString()});
 };
 dates(commercial,start,end);
 const inspect=(a:Date,b:Date,clock=a)=>inspectCustomerCoverage(tx,vehicle.id,a,b,clock);
 return {tx,inspect,commercial,policies,files,bindings,dates};
}
test('same-day GT starts at the server clock, with an uninterrupted 720 hours even past midnight',async()=>{
 const w=supplyWindow(day,now);
 assert.equal(+w.startsAt,+now);assert.equal(+w.endsAt,+end);
 assert.equal(supplyWindow('2026-12-20',now).startsAt.toISOString(),'2026-12-19T16:00:00.000Z');
 const planned=at('2026-12-20T15:05:01');
 assert.equal(+supplyWindow('2026-12-20',now,planned).startsAt,+planned);
 assert.throws(()=>supplyWindow('2026-12-20',now,start));
 const {inspect,commercial}=fixture();
 commercial.effectiveAt=at(day+'T22:35:16');
 assert.equal((await inspect(w.startsAt,w.endsAt)).ready,true);
 const morning=await inspect(at(day+'T00:00:00'),end,now);
 assert.equal(morning.currentValid,true);
 assert.equal(morning.issues[0].until,commercial.effectiveAt.toISOString());
});
test('inclusive inception and exclusive expiry to the second, for both actual and planned delivery',async()=>{
 const {inspect}=fixture();
 for(const [ms,ok] of [[+start-1000,false],[+start,true],[+end-1000,true],[+end,false]] as const){
  const r=await inspect(new Date(ms),new Date(ms+1000));assert.equal(r.ready,ok);assert.equal(r.currentValid,ok);
 }
 const shifted=new Date(+now+1000),r=await inspect(shifted,new Date(+shifted+month));
 assert.equal(r.ready,false); assert.equal(r.currentValid,true);
 assert.deepEqual(r.issues.map(i=>[i.code,i.from,i.until]),[['INSURANCE_COMMERCIAL_GAP',end.toISOString(),new Date(+end+1000).toISOString()]]);
 assert.match(r.issues[0].message,/商业险.*2027-01-18 22:55:00.*22:55:01/);
});
test('continuous renewals cover adjacent half-open windows, one missing second is a real gap',async()=>{
 const {inspect,commercial,dates,policies,bindings}=fixture();
 const cut=new Date(+now+60000);
 const v=structuredClone(commercial);
 v.id='second-version';v.policyId='next';v.registrationSnapshot.policy.policyNumber=v.policyNumberSnapshot='next';
 policies.push({id:'next',versions:[v]});bindings.push({...bindings.find(b=>b.policyId===commercial.policyId),policyId:'next'});
 dates(commercial,start,cut);dates(v,cut,end);
 const ok=await inspect(now,end);assert.equal(ok.ready,true);assert.equal(ok.policyVersionIds.length,3);
 dates(v,new Date(+cut+1000),end);
 const fail=await inspect(now,end);
 assert.equal(fail.currentValid,true);assert.deepEqual(fail.issues.map(i=>[i.code,i.from,i.until]),[['INSURANCE_COMMERCIAL_GAP',cut.toISOString(),new Date(+cut+1000).toISOString()]]);
});
test('file, disclosure and missing cover remain independent; public messages do not expose staff evidence',async()=>{
 const f=fixture();
 f.bindings.find(b=>b.policyId===f.commercial.policyId).vehicleIds.push('another');
 const disclosure=await f.inspect(now,end);
 assert.equal(disclosure.currentValid,true);assert.equal(disclosure.ready,false);
 assert.deepEqual(disclosure.issues.map(i=>i.code),['INSURANCE_COMMERCIAL_DISCLOSURE']);
 f.files.splice(f.files.findIndex(v=>v.id===f.commercial.fileIds[0]),1);f.policies.splice(f.policies.findIndex(p=>p.versions[0].policyType==='COMPULSORY_TRAFFIC'),1);
 const r=await f.inspect(now,end);
 assert.deepEqual(r.issues.map(i=>i.code).sort(),['INSURANCE_COMMERCIAL_ORIGINAL','INSURANCE_COMPULSORY_TRAFFIC_GAP']);
 const publicText=stockMessages(r.issues);
 assert.match(publicText.join(''),/保险/);
 assert.doesNotMatch(publicText.join(''),/商业险|交强险|2026|缺口|档期冲突|vehicle|原件|保单/);
});
test('diagnostics distinguish free but uninsured, maintenance, actual overlap and unknown',()=>{
 const free={occupancy:'FREE',blockers:[{code:'AUTHORITY',message:'合作授权未覆盖所选期间',target:'documents'}]} as const;
 const occupied={occupancy:'OCCUPIED',blockers:[{code:'OCCUPIED',message:'车辆已占用',target:'schedule'}]} as const;
 const service={occupancy:'MAINTENANCE',blockers:[{code:'MAINTENANCE',message:'车辆维修',target:'schedule'}]} as const;
 const r=stockSummary([free,occupied,service]);
 assert.equal(r.free,1);assert.equal(r.occupied,1);assert.equal(r.maintenance,1);
 assert.equal(stockSummary([]).checked,0);
 assert.doesNotMatch(stockMessages(free.blockers).join(''),/档期|占用/);
});
test('stable stock comparison over a moving window still detects a new day or a changed document',()=>{
 const facts={id:'vehicle',vehicleRevision:4};
 const hash=(clock:Date,ids=['a'])=>selectedStockHash(facts,supplyWindow(day,clock),ids);
 assert.equal(hash(now),hash(new Date(+now+3000)));
 assert.notEqual(hash(now),hash(now,['b']));
 assert.notEqual(hash(now),selectedStockHash(facts,supplyWindow('2026-12-20',now),['a']));
});

test('only the actual handover instant starts the first 720 hours, including a never-delivered rebooking',async()=>{
 const {tx}=fixture();
 tx.productVersion={findUnique:async()=>({id:'product'})};
 const check=(actual:Date)=>firstDeliveryCoverageAt(tx,'vehicle','product',actual);
 const ok=await check(now);
 assert.equal(ok.ready,true);assert.ok(ok.policyVersionIds.length);
 const short=await check(new Date(+now+1000));
 assert.equal(short.ready,false);assert.deepEqual(short.blockers.map(b=>b.code),['INSURANCE_COMMERCIAL_GAP']);
 assert.match(short.blockers[0].label,/商业险.*22:55:00.*22:55:01/);
 assert.equal((await check(new Date(+start-1000))).ready,false);
});
