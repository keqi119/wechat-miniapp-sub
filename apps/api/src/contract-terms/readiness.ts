import {requireSimplePartnerOperator} from '../partners/simple-access';
import {ensure} from '../common/errors';
import {resolveV31Sources,freezeV31Sources} from './sources';
import type {PartnerActor} from '../partners/types';
import {isSimpleElectronicCooperation} from '../electronic-documents/simple-cooperation-files';
import {electronicCooperationMissingFields} from '../electronic-documents/cooperation';
import {resolveElectronicPreparation} from '../electronic-documents/prepare';
import {preparationSigningParties} from '../electronic-documents/identities';
export async function readV31Readiness(tx:any,actor:PartnerActor,ownerId:string,cooperationVersionId:string){
 await requireSimplePartnerOperator(tx,actor);
 const version=await tx.partnerAgreementVersion.findUnique({where:{id:cooperationVersionId}});
 ensure(version?.ownerId===ownerId,404,'NOT_FOUND','合作版本不存在');
 const agreement=await tx.partnerAgreement.findUnique({where:{id:version.agreementId}});
 if(isSimpleElectronicCooperation(version)){
  const route=`#partners/${ownerId}/cooperation`,missing=electronicCooperationMissingFields(version).map(field=>({field,reason:'请补齐登记资料',maintenancePath:route,route,sourceResource:{type:'VEHICLE_OWNER',id:ownerId},maintenanceKey:field}));
  if(!missing.length)try{const source=await resolveElectronicPreparation(tx,'COOPERATION',version.id);if(process.env.OWNER_AUTHORIZATION_SCOPE_VERSION==='3')source.context.autoSigningPolicyVersion=3;await preparationSigningParties(tx,source);}catch(error:any){if(![400,403,404,409].includes(error.getStatus?.()))throw error;const detail=error.getResponse?.()?.error,subjectId=detail?.subjectId??ownerId,path=`#partners/${subjectId}/electronic-sign`;missing.push({field:detail?.code??'cooperation.preparation',reason:detail?.message??'请核对企业实名、车辆归属及签署资料',maintenancePath:path,route:path,sourceResource:{type:'VEHICLE_OWNER',id:subjectId},maintenanceKey:detail?.code??'cooperation.preparation'});}
  const snapshot={schema:version.electronicTerms.schema,versionId:version.id,contentHash:version.contentHash};return{ready:!missing.length,missing,snapshot,hash:freezeV31Sources(snapshot).hash};
 }
 const result=await resolveV31Sources(tx,{kind:version.electronicTerms?.kind||'COOPERATION',resourceId:version.id,revision:agreement.revision,businessHash:version.contentHash});
 return{ready:result.missing.length===0,...result,hash:freezeV31Sources(result.snapshot).hash};
}
