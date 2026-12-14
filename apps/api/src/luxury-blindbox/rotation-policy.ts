import {z} from 'zod';
import {drawPosition} from './flex-position';
import {ensure} from '../common/errors';

const id=z.string().trim().min(1).max(128);
export const rotationAction=z.object({
 custodyId:id,exchangeAt:z.iso.datetime({offset:true}).transform(value=>new Date(value)),
 handoverLocation:z.string().trim().min(1).max(300),
 expectedRevision:z.number().int().nonnegative().optional(),
}).strict();
export type RotationAction=z.infer<typeof rotationAction>;
export const rotationProof=z.object({
 kind:z.literal('R4_ROTATION'),position:drawPosition.optional(),custodyId:id,vehicleId:id,segmentReservationId:id,packageHash:z.string().regex(/^[a-f0-9]{64}$/),
 handoverLocation:z.string().min(1),deadlineAt:z.iso.datetime().optional(),fallback:z.object({
  id,modelId:id,agreementVersionId:id,agreementHash:z.string().regex(/^[a-f0-9]{64}$/),lessorId:id,lessorName:z.string().min(1),
 }),
 notice:z.object({
  receiptId:id.optional(),receiptHash:z.string().regex(/^[a-f0-9]{64}$/).optional(),
  receivedAt:z.iso.datetime(),noticeDueAt:z.iso.datetime(),timely:z.boolean(),revision:z.number().int().nonnegative(),
  candidateFingerprint:z.string().regex(/^[a-f0-9]{64}$/),items:z.array(z.object({
   key:z.string(),label:z.string(),years:z.array(z.number()),probability:z.object({numerator:z.number(),denominator:z.number()}),
  })),
 }).optional(),
}).strict();
export type RotationProof=z.infer<typeof rotationProof>;

export function requireReschedulableRotation(status:string,revision:number,expectedRevision?:number){
 ensure(status==='READY'&&revision===expectedRevision,409,'BLIND_BOX_ROTATION_EXISTS',
  '本次交付已有轮换安排。未抽取时可核对当前版本后重新安排');
}

export function rotationNoticeReceipt(now:Date,noticeDueAt:Date,handoverAt:Date,rotationDueAt:Date){
 ensure(now<=handoverAt,409,'BLIND_BOX_ROTATION_NOTICE_STALE','本次交接时点已过，请重新安排轮换');
 return {receivedAt:now.toISOString(),noticeDueAt:noticeDueAt.toISOString(),
  timely:now<=noticeDueAt&&handoverAt<=rotationDueAt};
}

/** Different VINs get their own custody clock when physically delivered. This is just a supply window. */
export function rotationWindow(deliveredAt:Date,startsAt:Date,segmentEnd:Date){
 const cycleMs=720*3_600_000;
 ensure(+deliveredAt+cycleMs<+segmentEnd&&startsAt>deliveredAt&&startsAt<segmentEnd,
  409,'BLIND_BOX_ROTATION_WINDOW','当前用车段无下一轮换档期，请核对交接时间及用车段止期');
 return {startsAt,endsAt:new Date(Math.min(+startsAt+cycleMs,+segmentEnd))};
}
