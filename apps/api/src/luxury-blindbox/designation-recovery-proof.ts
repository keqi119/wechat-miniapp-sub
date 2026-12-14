import {drawPosition} from './flex-position';
import {z} from 'zod';
const digest=z.string().regex(/^[a-f0-9]{64}$/);
const id=z.string().min(1);
export const recoveryProof=z.object({
 kind:z.literal('R4_DESIGNATION_RETURN'),position:drawPosition.optional(),designationId:id,checkoutId:id,custodyId:id,vehicleId:id,priorAllocationId:id,priorModelKey:id,
 segmentReservationId:id,packageHash:digest,handoverLocation:id,offerHash:digest,transferHash:digest,originalHoldId:id,
 mechanism:z.enum(['ORIGINAL_MODEL','PACKAGE_REDRAW']),commandHash:digest,createdBy:id,preparedAfterReceipt:z.boolean(),
 fallback:z.object({id,modelId:id,agreementVersionId:id,agreementHash:digest,lessorId:id,lessorName:id}).strict(),
}).strict();
