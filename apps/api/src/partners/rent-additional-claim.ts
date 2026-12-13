import {z} from 'zod';
import {canonicalHash} from '../customers/types';
import {commandFields} from './revenue-types';

const id=z.string().trim().min(1).max(128);
const item=z.object({vehicleId:id,agreementVersionId:id,assignmentId:id,
 kind:z.enum(['DESIGNATION','RETENTION']),sourceHash:z.string().regex(/^[a-f0-9]{64}$/)}).strict();
export type AdditionalItem=z.infer<typeof item>;
export const additionalDraftInput=z.object({...commandFields,accountVersionId:id,items:z.array(item).min(1).max(20)}).strict();
export const additionalClaimType='C03_ADDITIONAL';

// Each B07 prepayment or retention bill has exactly one rent line and
// one actual receiving vehicle. Revisions cannot create a second claim.
export function additionalClaimKey(billId:string){
 return canonicalHash({kind:additionalClaimType,billId,line:'rent'});
}
