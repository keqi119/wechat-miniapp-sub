import {z} from 'zod';
import {key} from '../common/data';
import {ensure} from '../common/errors';
import {scenarioEarliestStart} from '../luxury-scenarios/business-calendar';
import {parseLiveSchedulingSource} from '../luxury-scenarios/scheduling-policy';
import {flexMillis,type FlexBalance} from './flex-policy';
import {drawPosition} from './flex-position';
import {rotationProof} from './rotation-policy';

const stamp=z.number().int().positive().max(8e15);
const id=z.string().trim().min(1).max(128);
const hash=z.string().regex(/^[a-f0-9]{64}$/);
const common=z.object({revision:z.number().int().min(0).max(2147483646),sourceHash:hash,idempotencyKey:key.trim().min(8)}).strict();
const place=z.string().trim().min(1).max(120);
const reason=z.string().trim().min(1).max(320);
const staff=z.discriminatedUnion('action',[
 common.extend({action:z.literal('APPROVE'),receiver:z.string().trim().min(1).max(80),returnLocation:place}),
 common.extend({action:z.literal('DECLINE'),reason}),
 common.extend({action:z.literal('CANCEL'),reason})]);
const mine=z.discriminatedUnion('action',[
 common.extend({action:z.literal('REQUEST'),plannedAt:stamp,location:place,scarce:z.boolean()}),
 common.extend({action:z.literal('WITHDRAW')})]);
export function resumeInput(raw:unknown,admin:boolean){
 return admin?staff.parse(raw):mine.parse(raw);
}

function paused(s:FlexBalance):asserts s is FlexBalance&{expiresAt:number;earliestResumeAt:number}{
 ensure(s.state==='PAUSED'&&s.expiresAt&&s.earliestResumeAt&&s.totalLeftMs>0,409,'DRAW_RESUME_STATE','请核对实车收回、已生效暂停和剩余权益');
}

// Apply the longer constraint once. A rare arrangement is an explicit
// request to check availability, never a promise of a particular car.
export function resumeLead(s:FlexBalance,doc:unknown,scarce:boolean,excused:boolean){
 paused(s);
 const calendar=excused||scarce?null:parseLiveSchedulingSource(doc,{offerVersionId:'draw-resume',scarceVehicle:false}).calendar;
 const leadAt=excused?s.asOf+1:scarce?s.asOf+7*flexMillis.day:+scenarioEarliestStart(new Date(s.asOf),false,calendar!);
 const from=Math.max(leadAt,s.earliestResumeAt);
 return {from,through:s.expiresAt-1,leadAt,scarce,excused,calendar};
}
export function requireResumeTime(w:{from:number;through:number},at:number){
 ensure(Number.isSafeInteger(at)&&at>=w.from&&at<=w.through,409,'DRAW_RESUME_WINDOW','请核对最早可交付时间和本单有效期');
}
export function resumeWindow(s:FlexBalance,at:number){
 paused(s);
 requireResumeTime({from:s.earliestResumeAt,through:s.expiresAt-1},at);
 const segmentEndAt=Math.min(s.expiresAt,at+s.totalLeftMs);
 return {startsAt:new Date(at),endsAt:new Date(Math.min(at+flexMillis.period,segmentEndAt)),segmentEndAt};
}

export const resumeProof=z.object({
 kind:z.literal('R5_RESUME'),custodyId:id,segmentReservationId:id,packageHash:hash,approvalHash:hash,
 pauseHash:hash,receiptId:id,handoverLocation:place,returnLocation:place,receiver:id,
 segmentEndAt:stamp,scarce:z.boolean(),position:drawPosition.optional(),fallback:rotationProof.shape.fallback,
}).strict();
export type ResumeProof=z.infer<typeof resumeProof>;
export type ResumeBridge={custodyId:string;sourceKey:string;reservationId:string;from:number;until:number;
 designated?:{vehicleId:string;receivedAt:number}};
