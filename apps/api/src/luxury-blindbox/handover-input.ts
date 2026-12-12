import {z} from 'zod';
import {ensure} from '../common/errors';
import {initialId} from './initial-input';
export const proofCommand=z.object({
 direction:z.enum(['DELIVERY','ROTATION_RETURN','SEGMENT_RETURN']),allocationId:initialId,
 actualAt:z.iso.datetime({offset:true}),readingKm:z.number().int().min(0).max(2147483647),
 fileIds:z.array(initialId).min(1).max(20).refine(ids=>new Set(ids).size===ids.length),
 inspection:z.string().trim().min(1).max(1000),location:z.string().trim().min(1).max(300),
 idempotencyKey:z.string().min(8).max(128),
 previousRevision:z.number().int().positive().optional(),
}).strict();
type Document={archiveVersionId:string;contractId:string;signedFileId:string};
export function deliveryPartyScope(actualLessorId:string,originalLessorId:string,documents:{allocation:Document;crossLessor:Document|null}){
 const main=documents.allocation,extra=documents.crossLessor;
 ensure(actualLessorId&&originalLessorId&&main?.archiveVersionId&&main.contractId&&main.signedFileId&&
  (actualLessorId===originalLessorId||extra?.archiveVersionId&&extra.contractId&&extra.signedFileId&&
   extra.archiveVersionId!==main.archiveVersionId&&extra.contractId!==main.contractId&&extra.signedFileId!==main.signedFileId),
  409,'BLIND_BOX_DELIVERY_DOCUMENTS_REQUIRED','请核对本车 B02 签署档案；跨出租方另须已签 B03 档案');
}
