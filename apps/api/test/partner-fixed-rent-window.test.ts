import test from 'node:test';
import {partnerRouteAllowed} from '../src/auth/partner-route-access';
test('fixed rent preview is limited to the same staff as the underlying signed terms',()=>{
 const url='/admin/partners/A/fixed-rent/preview';
 for(const role of ['OPERATIONS','ADMIN','FINANCE','SALES'])assert.equal(partnerRouteAllowed({role},url,'POST'),['OPERATIONS','ADMIN'].includes(role));
});
import assert from 'node:assert/strict';
import {measureFixedRent, type SupplyInput, type AvailabilityEvent} from '../src/partners/fixed-rent-window';

const hour=3600000, day=24*hour, start=Date.parse('2028-04-01T00:00:00+08:00');
const instant=(at:number)=>new Date(start+at+8*hour).toISOString().replace('Z','+08:00');
const setup=(extra:Partial<SupplyInput>={}):SupplyInput=>({
 month:'2028-04',monthlyAmountFen:3000000,partialDay:'ELAPSED_TIME',
 startsAt:start-day,endsAt:start+32*day,through:start+31*day,
 deployments:[{id:'D1',startsAt:instant(-day),endsAt:null}],events:[],...extra});
function event(id:string,kind:AvailabilityEvent['kind'],a:number,b:number|null):AvailabilityEvent{
 return {id,kind,startsAt:instant(a),endsAt:b===null?null:instant(b),reason:'合成事由',
  evidenceRef:'E-'+id,...(kind!=='VACANT'?{noticeRef:'N-'+id}:{}),
  ...(kind==='SUPPLIER'||kind==='PAYABLE'?{decisionRef:'A-'+id}:{}),
  ...(b!==null&&kind!=='VACANT'?{restoredRef:'R-'+id}:{})};
}
function balance(r:ReturnType<typeof measureFixedRent>){
 assert.equal(r.coveredMs,r.payableMs+r.reviewMs+r.suspendedMs);
 assert.equal(r.coveredMs,r.slices.reduce((a,v)=>a+v.durationMs,0));
 assert.ok(r.coveredMs<=day*r.daysInMonth);
 assert.ok(r.payableFen+r.reviewCeilingFen<=r.monthlyAmountFen);
 for(let i=1;i<r.slices.length;i++) assert.ok(r.slices[i-1].endsAt<=r.slices[i].startsAt);
}

test('C02 covers vacant days, merges overlapping supplier events and clips to actual deployment',()=>{
 const events=[event('A','SUPPLIER',12*day,15*day),event('B','SUPPLIER',13*day,16*day),
  event('C','VACANT',20*day,27*day),event('D','SUPPLIER',30*day,31*day)];
 const all=measureFixedRent(setup({events}));
 assert.equal(all.payableFen,2600000);assert.equal(all.suspendedMs,4*day);
 assert.equal(all.reviewMs,0);assert.equal(all.vacantMs,7*day);balance(all);
 assert.deepEqual(all.slices.filter(s=>s.sourceIds.length>1).map(s=>s.sourceIds),[['A','B'],['A','B']]);
 assert.deepEqual(all,measureFixedRent(setup({events:[...events].reverse()})));
 const mid=measureFixedRent(setup({deployments:[{id:'D1',startsAt:instant(10*day),endsAt:null}],events}));
 assert.equal(mid.payableFen,1600000);assert.equal(mid.coveredMs,20*day);balance(mid);
});

test('C02 Beijing month boundaries include leap February, no 30-day denominator or UTC-day truncation',()=>{
 for(const [month,days] of [['2028-02',29],['2027-02',28],['2028-01',31],['2028-12',31]] as const){
  const t=Date.parse(month+'-01T00:00:00+08:00');
  const r=measureFixedRent(setup({month,monthlyAmountFen:days*100,startsAt:t,endsAt:t+days*day,through:t+days*day,
   deployments:[{id:'D',startsAt:instant(t-start+60*1000),endsAt:instant(t-start+day+60*1000),exitRef:'X'}]}));
  assert.equal(r.daysInMonth,days);assert.equal(Date.parse(r.periodStartAt),t);
  assert.equal(r.payableMs,day);assert.equal(r.payableFen,100);balance(r);
 }
});

test('C02 partial days use exact contract/archive/exit instants and round only once, including disjoint use',()=>{
 const deployments=[{id:'first',startsAt:instant(0),endsAt:instant(12*hour),exitRef:'X'},{id:'second',startsAt:instant(2*day),endsAt:null}];
 const r=measureFixedRent(setup({monthlyAmountFen:30,deployments,startsAt:start+1,endsAt:start+2*day+1}));
 assert.equal(r.payableMs,12*hour);assert.equal(r.payableFen,1);balance(r);
 const low=measureFixedRent(setup({monthlyAmountFen:30,deployments,startsAt:start+2,endsAt:start+2*day+1}));
 assert.equal(low.payableFen,0);
 const high=measureFixedRent(setup({monthlyAmountFen:2147483647,startsAt:start+1,endsAt:start+30*day-1}));
 assert.equal(high.payableFen,2147483645);balance(high);
});

test('C02 only counts elapsed time including ongoing supply and interruptions, no inference from order status',()=>{
 const r=measureFixedRent(setup({through:start+7*day,events:[event('M','SUPPLIER',day,null)]}));
 assert.equal(r.coveredMs,7*day);assert.equal(r.suspendedMs,6*day);
 assert.equal(r.payableFen,100000);assert.equal(r.completeMonth,false);balance(r);
 const later=measureFixedRent(setup({through:start,deployments:[{id:'D',startsAt:instant(-day),endsAt:null}]}));
 assert.equal(later.payableMs,0);assert.equal(later.completeMonth,false);
});

test('C02 unpriced fractions and conflicting evidence are held aside without erasing undisputed amounts',()=>{
 const r=measureFixedRent(setup({partialDay:'AS_SIGNED',startsAt:start+hour,
  events:[event('A','SUPPLIER',day,3*day),event('B','SUPPLIER',3*day,3*day+hour)]}));
 assert.equal(r.payableFen,2600000);assert.equal(r.reviewMs,47*hour);
 assert.equal(r.suspendedMs,2*day);assert.equal(r.reviewCeilingFen,195833);
 assert.ok(r.slices.some(s=>s.reason==='PARTIAL_DAY'));balance(r);
 const conflict=measureFixedRent(setup({events:[event('A','REVIEW',day,2*day),event('B','PAYABLE',3*day,5*day),
  event('C','SUPPLIER',4*day,6*day),event('D','VACANT',5*day,6*day)]}));
 assert.equal(conflict.reviewMs,3*day);assert.equal(conflict.payableFen,2700000);
 assert.equal(conflict.suspendedMs,0);assert.equal(conflict.reviewCeilingFen,300000);balance(conflict);
 const full=measureFixedRent(setup({partialDay:'AS_SIGNED',events:[event('V','VACANT',hour,3*hour)]}));
 assert.equal(full.payableFen,3000000);assert.equal(full.reviewMs,0);
});

test('C02 rejects forged, unordered, duplicated or unsubstantiated periods before arithmetic',()=>{
 const m=event('A','SUPPLIER',day,2*day);
 for(const extra of [
  {month:'2028-13'},{monthlyAmountFen:0},{monthlyAmountFen:0.1},{partialDay:'DAY_UP'},
  {deployments:[]},{deployments:[{id:'D',startsAt:instant(day),endsAt:instant(day),exitRef:'X'}]},
  {deployments:[{id:'D',startsAt:instant(0),endsAt:instant(day)}]},
  {deployments:[{id:'D',startsAt:instant(0),endsAt:null},{id:'E',startsAt:instant(day),endsAt:null}]},
  {events:[m,m]},{events:[{...m,id:'D1'}]},{events:[{...m,kind:'UNKNOWN'}]},
  {events:[{...m,startsAt:'2028-04-02'}]},{events:[{...m,noticeRef:'  '}]},{events:[{...m,restoredRef:undefined}]},
  {events:[{...m,decisionRef:undefined}]},{events:[{...m,endsAt:null}]},{events:[{...m,orderAmountFen:500}]},
  {events:[m],through:start+day},{endsAt:start-day},{startsAt:NaN}
 ])assert.throws(()=>measureFixedRent(setup(extra as Partial<SupplyInput>)),JSON.stringify(extra));
});

test('C02 event union and prorating agree with independent hourly reference across 100 deterministic schedules',()=>{
 let seed=1777;
 const next=(n:number)=>{seed=(Math.imul(1664525,seed)+1013904223)>>>0;return seed%n;};
 for(let run=0;run<100;run++){
  const a=next(240),b=480+next(241);
  const events=Array.from({length:10},(_,i)=>{const t=next(720)-12;return event('S'+i,'SUPPLIER',t*hour,(t+1+next(32))*hour);});
  const r=measureFixedRent(setup({startsAt:start+a*hour,endsAt:start+b*hour,events}));
  let hours=0;for(let h=a;h<b;h++)if(!events.some(e=>Date.parse(e.startsAt)<=start+h*hour&&Date.parse(e.endsAt!)>start+h*hour))hours++;
  assert.equal(r.payableMs,hours*hour);assert.equal(r.payableFen,Math.round(hours*3000000/720));balance(r);
 }
});
