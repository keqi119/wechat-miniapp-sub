import {z} from 'zod';
import {key,text} from '../common/data';
import {consentInput} from '../auth/consents';
import {luxuryCommercialRevision} from './segmented-policy';

const id=z.string().trim().min(1).max(200).refine(v=>!v.includes('\0'));
export const offerModelIds=z.array(id).max(100).refine(v=>new Set(v).size===v.length);
const revision=z.number().int().nonnegative().max(2147483647);
export const commandInput=z.object({revision,idempotencyKey:key}).strict();
export const conditionLimits=z.object({allowFireDamage:z.boolean(),allowFloodDamage:z.boolean(),allowStructuralDamage:z.boolean()}).strict();
export const policyDraft=z.object({stockMode:z.literal('MODEL').optional(),commercialRevision:z.literal(luxuryCommercialRevision).optional(),quarterPolicyDocumentId:id.optional(),monthlyPolicyDocumentId:id.optional(),scenePolicyDocumentId:id.optional(),sceneModelDefinitionIds:offerModelIds.optional(),scarce:z.boolean().optional(),specialRestrictions:text.optional(),conditionLimits:conditionLimits.optional()}).strict();
export const category=z.enum(['PERFORMANCE','BUSINESS']);
const year=z.number().int().min(1900).max(2100);
export const draftInput=commandInput.extend({
 title:text,description:z.string().trim().min(1).max(2000),category,productVersionId:id,modelDefinitionIds:offerModelIds.refine(ids=>ids.length>0),
 yearMin:year,yearMax:year,conditionStandard:text,vehicleIds:offerModelIds,policyDraft,previousVersionId:id.optional()
}).strict().refine(value=>value.yearMax>=value.yearMin);
export const sceneScopeInput=commandInput.extend({
 productVersionId:id,mode:z.enum(['MAINCAR_ONLY','SELECTED']),sceneModelDefinitionIds:offerModelIds,
}).strict().refine(value=>(value.mode==='MAINCAR_ONLY')===(value.sceneModelDefinitionIds.length===0));
export const publishInput=commandInput.extend({offerVersionId:id}).strict();
const dateOnly=z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine(value=>{
 const date=new Date(value+'T00:00:00Z');
 return Number.isFinite(date.valueOf())&&date.toISOString().slice(0,10)===value;
});
const offerSnapshotHash=z.string().regex(/^[0-9a-f]{64}$/);
export const firstUseQuery=z.object({requestedStartDate:dateOnly,offerSnapshotHash}).strict();
const submission=commandInput.extend({revision:z.literal(0),offerVersionId:id,requestedStartDate:dateOnly,consents:consentInput.length(1)});
export const submitInput=z.union([
 submission.extend({requestedMonths:z.number().int().min(1).max(12).optional(),billingPolicy:z.never().optional(),subscriptionMonths:z.never().optional(),offerSnapshotHash:z.never().optional()}).strict(),
 submission.extend({billingPolicy:z.literal('MAINCAR_30D_PREPAID_V1'),subscriptionMonths:z.union([z.literal(3),z.literal(6),z.literal(12)]),offerSnapshotHash,requestedMonths:z.never().optional()}).strict()
]);
const selection=commandInput.extend({vehicleId:id,vehicleRevision:revision});
export const confirmInput=z.union([
 selection.extend({subscriptionPlanId:id}).strict(),
 selection.extend({stockHash:z.string().regex(/^[0-9a-f]{64}$/)}).strict(),
]);
export const reviewInput=commandInput.extend({decision:z.enum(['IN_REVIEW','REJECTED']),note:text}).strict();
export const cancelInput=commandInput.extend({reason:text}).strict();
const page=z.object({page:z.coerce.number().int().min(1).max(1000000).default(1),pageSize:z.coerce.number().int().min(1).max(100).default(20)}).strict();
export const offerQuery=page.extend({category:category.optional(),modelDefinitionId:id.optional(),status:z.enum(['PUBLISHED','DRAFT','VOIDED']).optional()});
export const requestQuery=page.extend({status:z.enum(['SUBMITTED','IN_REVIEW','REJECTED','CANCELLED','FIRST_VEHICLE_CONFIRMED']).optional()});
