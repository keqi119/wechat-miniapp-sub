import {flexRule} from './flex-policy';
import {z} from 'zod';
import {consentInput} from '../auth/consents';
import {ensure} from '../common/errors';
import {key} from '../common/data';
import {dateOnly} from '../billing/rules';
import {blindBoxR4TermsSchema} from './r4-order-terms';

export const blindBoxInitialStatuses=['SUBMITTED','IN_REVIEW','NEEDS_INFO','QUOTED','CONFIRMED','REJECTED','CANCELLED'] as const;
export const openBlindBoxInitialStatuses=['SUBMITTED','IN_REVIEW','NEEDS_INFO','QUOTED'];

export function requireBlindBoxInitialEnabled(){
 ensure(process.env.LUXURY_BLIND_BOX_TRANSACTIONS_ENABLED==='true',503,'BLIND_BOX_TRANSACTIONS_DISABLED','盲盒订阅办理暂未开放');
}

export const initialId=z.string().trim().min(1).max(128).refine(value=>!value.includes('\0'));
const digest=z.string().regex(/^[a-f0-9]{64}$/);
const revision=z.number().int().nonnegative().max(2147483647);
const command=z.object({revision,idempotencyKey:key.trim()}).strict();
const localDay=z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine(value=>{
 try{return dateOnly(value).toISOString().slice(0,10)===value;}catch{return false;}
});
const initialApplication=z.object({
 idempotencyKey:key.trim(),poolVersionId:initialId,packageHash:digest,requestedStartDate:localDay,
 consents:consentInput.length(1),
}).strict();
export const submitInitialBlindBoxInput=z.union([
 initialApplication.extend({segmentMonths:z.number().int().min(1).max(12)}),
 initialApplication.extend({subscriptionMonths:z.union([z.literal(3),z.literal(6),z.literal(12)]),ruleVersionId:z.literal(flexRule)}),
]);
export const listInitialBlindBoxInput=z.object({
 page:z.coerce.number().int().min(1).max(1000000).default(1),pageSize:z.coerce.number().int().min(1).max(100).default(20),
 status:z.enum(blindBoxInitialStatuses).optional(),
}).strict();
export const reviewInitialBlindBoxInput=command.extend({
 decision:z.enum(['IN_REVIEW','NEEDS_INFO','REJECTED']),note:z.string().trim().max(500),
}).refine(input=>input.decision==='IN_REVIEW'||input.note.length>0);
export const reserveInitialBlindBoxInput=command.extend({reservationId:initialId,reservationRevision:revision});
export const candidateInitialBlindBoxInput=command.extend({orderTerms:blindBoxR4TermsSchema.optional()});
export const quoteInitialBlindBoxInput=command;
export const confirmInitialBlindBoxInput=command.extend({
 quoteHash:digest,ownerSharing:z.object({accepted:z.literal(true),noticeHash:digest}).strict(),
});
export const cancelInitialBlindBoxInput=command.extend({reason:z.string().trim().min(1).max(1000)});
