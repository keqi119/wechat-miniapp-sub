import {z} from 'zod';
import {commandInput} from '../luxury-maincar/types';
import {text} from '../common/data';

const id=z.string().trim().min(1).max(200).refine(v=>!v.includes('\0'));
const instant=z.string().datetime({offset:true});
export const customerInput=commandInput.extend({orderId:id,sceneOfferVersionId:id,address:text,startAt:instant,endAt:instant}).strict();
export const replacementInput=customerInput.extend({workOrderId:id}).strict();
import {r4Disclosure} from '../luxury-maincar/r4-terms';
export const quoteInput=commandInput.extend({r4Disclosure:r4Disclosure.optional(),sceneVehicleId:id,returnVehicleId:id.optional(),expiresAt:instant,region:z.enum(['INSIDE_OUTER_RING','OUTSIDE_OUTER_RING']),distanceMeters:z.number().int().min(0).safe(),distanceEvidenceId:id,startAt:instant.optional(),endAt:instant.optional()}).strict().refine(v=>!!v.startAt===!!v.endAt);
export const confirmInput=commandInput.extend({quoteId:id,commercialHash:z.string().regex(/^[a-f0-9]{64}$/)}).strict();
export const expireInput=commandInput.extend({quoteId:id}).strict();
export const listInput=z.object({orderId:id.optional(),page:z.coerce.number().int().min(1).max(100000).default(1),pageSize:z.coerce.number().int().min(1).max(100).default(20)}).strict();
export type Reason='CUSTOMER_SCENE'|'PROVIDER_REPLACEMENT';
