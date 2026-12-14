import {test} from 'node:test';
import assert from 'node:assert/strict';
import {flexBalance,flexMillis,type FlexEvent} from '../src/luxury-blindbox/flex-policy';
import {resumeWindow,resumeLead,resumeInput,requireResumeTime} from '../src/luxury-blindbox/flex-resume-policy';
import {schedulingType} from '../src/luxury-scenarios/scheduling-policy';

const {period,day}=flexMillis;
const t=Date.parse('2026-12-11T02:10:00Z');
const calendar={fromDate:'2026-01-01',throughDate:'2027-12-31',workingDates:['2026-12-12'],closedDates:['2026-12-14']};
const doc={type:schedulingType,status:'PUBLISHED',id:'accepted',version:1,confirmedBy:'op',confirmedAt:new Date(1),publishedAt:new Date(2),
 content:JSON.stringify({schema:'LUXURY_SCENE_SCHEDULING_V1',calendar,scarcityByOfferVersion:{car:true}})};

function paused(days:number,at=t,excused=false){
 const start=t-days*day;
 const events:FlexEvent[]=[{kind:'PAY',billId:'m1',sequence:1,at:start-1},{kind:'DELIVER',proof:'first',vin:'same',at:start}];
 for(let i=1;i*30<days;i++)events.push({kind:'PAY',at:start+i*period,billId:'m'+(i+1),sequence:i+1});
 events.push({kind:'RETURN',proof:'last',at:t},excused?{kind:'EXCUSED',at:t,approval:'ok',reason:'SUPPLIER'}:
  {kind:'PAUSE',at:t,requestedAt:t-3*day,plannedAt:t,approval:'ok'});
 return flexBalance(3,events,at);
}

test('pausing and three published working days are concurrent constraints, not consecutive charges',()=>{
 const s=paused(40);
 const lead=resumeLead(s,doc,false,false);
 assert.equal(lead.leadAt,t+5*day);
 assert.equal(lead.from,t+7*day);
 assert.equal(lead.calendar?.sourceId,doc.id);
 assert.equal(lead.scarce,false);
 assert.equal(lead.through,s.expiresAt!-1);
 assert.throws(()=>requireResumeTime(lead,t+7*day-1));
 assert.throws(()=>requireResumeTime(lead,s.expiresAt!));
 assert.doesNotThrow(()=>requireResumeTime(lead,t+7*day));
 assert.throws(()=>resumeLead(s,null,false,false));
 assert.throws(()=>resumeLead(s,{...doc,status:'RETIRED'},false,false));
 assert.throws(()=>resumeLead(paused(40,s.expiresAt!),doc,false,false));
 const later=paused(40,t+6*day);
 assert.equal(resumeLead(later,doc,true,false).from,t+13*day);
 assert.equal(resumeLead(later,doc,false,false).from,t+11*day);
});

test('supplier interruption is independent of personal time gates and cannot be asserted by a caller',()=>{
 const s=paused(4,t,true);
 assert.equal(resumeLead(s,null,false,true).from,t+1);
 const base={revision:0,sourceHash:'a'.repeat(64),idempotencyKey:'resume-one',action:'REQUEST',plannedAt:t+1000,location:'提车点',scarce:false};
 assert.doesNotThrow(()=>resumeInput(base,false));
 for(const body of [{...base,excused:true},{...base,paid:true},{...base,location:' '},{...base,fee:0},{...base,vehicleId:'A'}])
  assert.throws(()=>resumeInput(body,false));
 assert.throws(()=>resumeInput(base,true));
 assert.throws(()=>resumeInput({...base,action:'APPROVE'},false));
});

test('coverage is limited by total balance, the original expiry and a fresh 720 hours, never by prepaid credit',()=>{
 const s=paused(40),start=t+15*day;
 assert.equal(s.paidLeftMs,20*day);
 const w=resumeWindow(s,start);
 assert.equal(+w.endsAt,start+period);
 assert.equal(w.segmentEndAt,start+50*day);
 assert.equal(+resumeWindow(paused(70),start).endsAt,start+20*day);
 assert.equal(+resumeWindow(s,s.expiresAt!-day).endsAt,s.expiresAt);
 assert.throws(()=>resumeWindow(s,s.expiresAt!));
 assert.throws(()=>resumeWindow(s,t+7*day-1));
 assert.throws(()=>resumeWindow({...s,state:'RETURNED'},start));
});

import {drawUsageBoundary,drawReceiptReady,flexClockRow} from '../src/luxury-blindbox/usage-clock';
import {flexRule} from '../src/luxury-blindbox/flex-policy';
import {monthlyGaps} from '../src/luxury-blindbox/flex-gaps';
test('interrupted mileage month preserves its original price and extends only for physical gaps inside this month',()=>{
 const previous={id:'a',startAt:new Date(t-period),endAt:new Date(t-1)};
 const a={id:'b',startAt:new Date(t),endAt:new Date(t+10*day)};
 const b={id:'c',startAt:new Date(t+25*day),endAt:new Date(t+50*day)};
 const later={id:'d',startAt:new Date(t+52*day),endAt:null};
 const gaps=monthlyGaps([previous,a,b,later],t);
 assert.deepEqual(gaps,[{out:'b',back:'c',from:t+10*day,to:t+25*day}]);
 assert.deepEqual(monthlyGaps([previous,a,b,later],t+45*day),[{out:'c',back:'d',from:t+50*day,to:t+52*day}]);
 const slot=flexClockRow('s','d',t,2,{policyVersion:flexRule});
 const p={...slot,drawGaps:gaps,endDate:new Date(t+45*day-130*60000),effectiveEndDate:new Date(t+45*day-130*60000)};
 assert.equal(drawUsageBoundary(p)!.end,t+45*day);
 assert.equal(drawUsageBoundary(p)!.nominalEnd,t+period);
 const rows=[{...a,assignmentId:'b',status:'READY',endReadingKm:735},
  {...b,assignmentId:'c',endAt:null,status:'READY',endReadingKm:865,readingId:'boundary'}];
 assert.equal(drawReceiptReady(p,rows),true);
 assert.equal(drawReceiptReady(p,rows.slice(1)),false);
 assert.equal(drawReceiptReady(p,[rows[0],{...rows[1],assignmentId:'other'}]),false);
 assert.equal(drawReceiptReady({...slot},rows),false);
 assert.throws(()=>drawUsageBoundary({...p,drawGaps:[...gaps,...gaps]}));
 assert.throws(()=>drawUsageBoundary({...p,drawGaps:null}));
});

import {assertPriorCustody} from '../src/luxury-blindbox/custody-facts';
test('reopening the same physical car requires the actual prior receipt and a matching active resume proof',()=>{
 const p={id:'c',vehicleId:'A',segmentReservationId:'s',returnedAt:new Date(t),returnKind:'SEGMENT_RETURN'};
 const b={sourceKey:'resume:'+'a'.repeat(64),custodyId:'c',reservationId:'s',from:t+7*day,until:t+37*day};
 const when=new Date(b.from);
 assert.throws(()=>assertPriorCustody(p,'A','s',b.sourceKey,when));
 assert.doesNotThrow(()=>assertPriorCustody(p,'A','s',b.sourceKey,when,null,b));
 assert.throws(()=>assertPriorCustody({...p,returnedAt:null},'A','s',b.sourceKey,when,null,b));
 assert.throws(()=>assertPriorCustody({...p,returnKind:'ROTATION'},'A','s',b.sourceKey,when,null,b));
 assert.throws(()=>assertPriorCustody(p,'B','s','resume:other',when,null,b));
 assert.throws(()=>assertPriorCustody(p,'B','s',b.sourceKey,new Date(b.from-1),null,b));
 assert.throws(()=>assertPriorCustody(p,'B','s',b.sourceKey,new Date(b.until),null,b));
});
