import {z} from 'zod';
import {canonicalHash} from '../customers/types';
import {commandFields} from './revenue-types';

const id=z.string().trim().min(1).max(128);
const item=z.object({vehicleId:id,agreementVersionId:id,assignmentId:id,
 quoteId:id,sourceHash:z.string().regex(/^[a-f0-9]{64}$/)}).strict();
export type SceneItem=z.infer<typeof item>;
export const sceneDraftInput=z.object({...commandFields,accountVersionId:id,items:z.array(item).min(1).max(20)}).strict();
export const sceneClaimType='C03_SCENE';

// A quote selects one fee. A claim remains unique even after a cash refund.
export function sceneClaimKey(billId:string){
 return canonicalHash({kind:sceneClaimType,billId,line:'upgrade'});
}
