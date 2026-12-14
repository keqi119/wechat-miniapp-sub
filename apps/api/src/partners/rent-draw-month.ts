import {serviceBounds} from '../luxury-blindbox/segment-policy';
import type {RentDrive} from './rent-performance-policy';
import {monthSource,type BaseRentFunds} from './rent-service-funds';
import {projectServiceMonth,type ServiceSupply} from './rent-service-month';

type SignedMonth={reservationId:string;month:number;anchor:number;start:number;end:number;limit:number};
// The original signed R4 package uses a Shanghai calendar. A 720-hour
// custody deadline never changes this anchor, including around February.
export function signedMonths(reservationId:string,startsAt:Date,endsAt:Date,count:number,deliveredAt=startsAt):SignedMonth[]{
 monthSource(reservationId&&startsAt<endsAt&&Number.isInteger(count)&&count>=1&&count<=12);
 monthSource(startsAt<=deliveredAt&&deliveredAt<endsAt&&serviceBounds(+startsAt,count).at(-1)!.end===+endsAt);
 const anchor=+deliveredAt;
 return serviceBounds(anchor,count).map(({month,start,end})=>({month,reservationId,anchor,start,end,limit:+endsAt}));
}
export function drawPeriodsTouched(calendar:SignedMonth[],d:RentDrive){
 monthSource(calendar[0]&&d.segmentId===calendar[0].reservationId&&d.startAt>=calendar[0].anchor&&
  d.endAt>d.startAt&&['DRAW','DESIGNATED'].includes(d.source));
 return calendar.filter(p=>d.startAt<Math.min(p.end,p.limit)&&p.start<p.limit&&d.endAt>p.start);
}
type Input={orderId:string;customerId:string;slot:SignedMonth;supplies:ServiceSupply[];funds:BaseRentFunds;now:number};
export function drawMonth({orderId,customerId,slot,supplies,funds,now}:Input){
 const {reservationId,month,anchor,start,end}=slot;
 monthSource(now>=start&&funds.billSequence===month&&start>=anchor&&end>start&&supplies.every(({drive:d})=>
  d.segmentId===reservationId&&d.startAt>=anchor&&d.endAt<=now&&['DRAW','DESIGNATED'].includes(d.source)));
 const clock=[{segmentId:reservationId,offset:0,start:anchor,end:Math.min(now,end,slot.limit),returned:false}];
 const basis={rule:'R4_DRAW_CALENDAR' as const,from:new Date(start).toISOString(),to:new Date(end).toISOString(),billingMs:end-start};
 const projected=projectServiceMonth({orderId,customerId,subscriptionId:reservationId,month,supplies,clock,funds},
  {offset:start-anchor,basis});
 return {...projected,...basis};
}
