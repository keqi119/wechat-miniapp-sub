import assert from 'node:assert/strict';
import test from 'node:test';
import {assessLate,lateInput,lateCollection} from '../src/luxury-blindbox/designation-late-policy';
import {checkedFeeTerms,signingTerms} from '../src/luxury-blindbox/designation-terms';

const due=Date.parse('2026-12-01T10:00:00+08:00');
const at=(min:number)=>new Date(due+min*60000).toISOString();
function row(from:number,to:number,kind='CUSTOMER'){
 return {startsAt:at(from),endsAt:at(to),kind,reason:'实际交还记录',evidenceFileId:'proof'};
}
const assess=(mins:number,...rows:ReturnType<typeof row>[])=>assessLate(due,Date.parse(at(mins)),lateInput.parse({intervals:rows}).intervals);

test('ordinary designated exchange has one continuous grace and rounds only once',()=>{
 for(const [n,amount] of [[30,0],[60,0],[61,69],[120,4167],[1500,100000],[60.5,35]]){
  const r=assess(n,row(0,n));
  assert.equal(r.amountFen,amount);
  assert.equal(r.graceMs,Math.min(60,n)*60000);
  assert.equal(r.excludedMs,0);
 }
});
test('one grace across gaps, proof intersections, duplicates and non-attributable time',()=>{
 const r=assess(210,row(0,100),row(0,100),row(120,200),row(30,40,'CANNOT_RECEIVE'),row(60,75,'SETTLED'),row(70,80,'AGREED'));
 assert.equal(r.excludedMs,60*60000);
 assert.equal(r.billableMs,90*60000);
 assert.equal(r.amountFen,6250);
 assert.equal(assess(120,row(0,120),row(0,120,'SUPPLIER')).amountFen,0);
 assert.equal(assess(180,row(0,180,'UNVERIFIED')).amountFen,0);
 assert.equal(assess(180).amountFen,0);
});
test('late records require a real post-deadline interval and a valid scope',()=>{
 for(const rec of [row(0,60),row(-1,50),row(5,4)])assert.throws(()=>assess(54,rec));
 assert.throws(()=>assess(0));assert.throws(()=>assess(-1));
 for(const value of [{intervals:[row(0,50,'ROTATION')]},{intervals:[{...row(0,50),evidenceFileId:''}]},
  {intervals:[],dailyFen:99900},{intervals:[],occupancyFen:6000}])assert.equal(lateInput.safeParse(value).success,false);
});
const fee={creditor:'PLATFORM',issuer:'PLATFORM',refundPayer:'PLATFORM',collectionAgent:'DIRECT',refundAgent:'DIRECT'} as const;
const base={authorizationEndsAt:null,fees:{rent:fee,service:fee,transport:null}};
const quote={requiresB03:true,transportFen:0,endsAt:at(0)};
const delegated={creditor:'ACTUAL_OWNER' as const,limitFen:7000,endsAt:at(200)};
test('separate late authority is opt-in, specific to the signed lessor and bounded',()=>{
 assert.deepEqual(checkedFeeTerms(base,quote),base);
 const checked=checkedFeeTerms({...base,lateAuthority:delegated},quote);
 assert.deepEqual(checked.lateAuthority,delegated);
 assert.throws(()=>checkedFeeTerms({...base,lateAuthority:delegated},{...quote,requiresB03:false}));
 assert.throws(()=>checkedFeeTerms({...base,lateAuthority:{...delegated,endsAt:at(-1)}},quote));
 const input={...base,offerRevision:0,confirmed:true,fingerprint:'1'.repeat(64),idempotencyKey:'a-valid-command-key',lateAuthority:delegated};
 assert.ok(signingTerms.safeParse(input).success);
 for(const extra of [{limitFen:-30},{creditor:'PLATFORM'},{amountFen:500},{endsAt:'bad'}]){
  assert.equal(signingTerms.safeParse({...input,lateAuthority:{...delegated,...extra}}).success,false);
 }
});
test('unverified, excessive or expired amounts never fall back to original prepayment rights',()=>{
 assert.equal(lateCollection(undefined,500,at(100)),'NO_AUTHORITY');
 assert.equal(lateCollection(delegated,0,at(100)),'ZERO');
 assert.equal(lateCollection(delegated,7001,at(100)),'OVER_LIMIT');
 assert.equal(lateCollection(delegated,7000,at(200)),'EXPIRED');
 assert.equal(lateCollection(delegated,7000,at(199)),'AUTHORIZED');
});
