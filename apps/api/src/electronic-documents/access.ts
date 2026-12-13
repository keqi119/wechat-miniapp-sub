import {requireCurrentStaff} from '../auth/staff-session';
import {ensure} from '../common/errors';
import {requireElectronicOwnerActor} from './identities';
import {luxuryAppId} from '../business-scope/policy';
import {designationKind,crossDesignation} from '../luxury-blindbox/designation-document-kinds';
import {allocationDocumentKind,isFourPartyAllocation} from '../luxury-blindbox/allocation-document-kinds';
export type ElectronicActor={kind:'ADMIN'|'CUSTOMER'|'OWNER';id:string;ownerId?:string;role?:string;authVersion?:number;appId?:string};
function companyRole(task:any,ownerId?:string){
 if(!ownerId)return null;
 return ownerId===task.platformSubjectId?'PLATFORM':ownerId===task.ownerId?'OWNER':
  (isFourPartyAllocation(task.kind)||crossDesignation(task.kind)||task.kind==='BLIND_BOX_CROSS_RETENTION')&&task.parties.some((p:any)=>p.role==='ACTUAL_OWNER'&&p.subjectId===ownerId)?'ACTUAL_OWNER':null;
}

// Dedicated R4 tasks have no V3.1 party map. Only project this authenticated company's own role.
export function companySigningReference(task:any,actor?:ElectronicActor){
 if(actor?.kind!=='OWNER'||!actor.ownerId||!(designationKind(task.kind)||allocationDocumentKind(task.kind)||
  task.snapshot?.context?.blindBoxSubscription||task.snapshot?.context?.blindBoxRetention))return {};
 const role=companyRole(task,actor.ownerId);
 if(!role||task.parties.filter((p:any)=>p.role===role&&p.subjectId===actor.ownerId).length!==1)return {};
 return {[role]:{id:actor.ownerId}};
}
export async function electronicAccess(tx:any,actor:ElectronicActor,task:any,write=false,ownerCheck= requireElectronicOwnerActor){
 if(actor.kind==='ADMIN'){
  const staff=await tx.adminUser.findUnique({where:{id:actor.id}});
  if(actor.role!==undefined)await requireCurrentStaff(tx,{id:actor.id,role:actor.role,authVersion:actor.authVersion},'electronic-documents',write);
  ensure(staff?.active&&(write?['ADMIN','OPERATIONS']:['ADMIN','OPERATIONS','FINANCE','SUPPORT']).includes(staff.role),403,'FORBIDDEN','当前岗位无电子合同办理权限');return{role:null,staff};
 }
 if(actor.kind==='CUSTOMER'){
  ensure(task.customerId===actor.id&&task.parties.some((p:any)=>p.role==='CUSTOMER'&&p.subjectId===actor.id)&&
   ((!task.snapshot?.context?.blindBoxSubscription&&!task.snapshot?.context?.blindBoxRetention&&!allocationDocumentKind(task.kind)&&!designationKind(task.kind))||actor.appId===luxuryAppId),404,'NOT_FOUND','本人的电子合同不存在');return{role:'CUSTOMER' as const};
 }
 const role=companyRole(task,actor.ownerId);
 ensure(actor.kind==='OWNER'&&actor.ownerId&&role,404,'NOT_FOUND','本企业的电子合同不存在');
 await ownerCheck(tx,actor.id,actor.ownerId);return{role};
}
