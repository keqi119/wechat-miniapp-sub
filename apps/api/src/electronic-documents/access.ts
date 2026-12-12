import {requireCurrentStaff} from '../auth/staff-session';
import {ensure} from '../common/errors';
import {requireElectronicOwnerActor} from './identities';
import {luxuryAppId} from '../business-scope/policy';
import {allocationDocumentKind,isFourPartyAllocation} from '../luxury-blindbox/allocation-document-kinds';
export type ElectronicActor={kind:'ADMIN'|'CUSTOMER'|'OWNER';id:string;ownerId?:string;role?:string;authVersion?:number;appId?:string};
export async function electronicAccess(tx:any,actor:ElectronicActor,task:any,write=false,ownerCheck= requireElectronicOwnerActor){
 if(actor.kind==='ADMIN'){
  const staff=await tx.adminUser.findUnique({where:{id:actor.id}});
  if(actor.role!==undefined)await requireCurrentStaff(tx,{id:actor.id,role:actor.role,authVersion:actor.authVersion},'electronic-documents',write);
  ensure(staff?.active&&(write?['ADMIN','OPERATIONS']:['ADMIN','OPERATIONS','FINANCE','SUPPORT']).includes(staff.role),403,'FORBIDDEN','当前岗位无电子合同办理权限');return{role:null,staff};
 }
 if(actor.kind==='CUSTOMER'){
  ensure(task.customerId===actor.id&&task.parties.some((p:any)=>p.role==='CUSTOMER'&&p.subjectId===actor.id)&&
   ((!task.snapshot?.context?.blindBoxSubscription&&!task.snapshot?.context?.blindBoxRetention&&!allocationDocumentKind(task.kind))||actor.appId===luxuryAppId),404,'NOT_FOUND','本人的电子合同不存在');return{role:'CUSTOMER' as const};
 }
 const role=actor.ownerId===task.platformSubjectId?'PLATFORM':actor.ownerId===task.ownerId?'OWNER':
  isFourPartyAllocation(task.kind)&&task.parties.some((p:any)=>p.role==='ACTUAL_OWNER'&&p.subjectId===actor.ownerId)?'ACTUAL_OWNER':null;
 ensure(actor.kind==='OWNER'&&actor.ownerId&&role,404,'NOT_FOUND','本企业的电子合同不存在');
 await ownerCheck(tx,actor.id,actor.ownerId);return{role};
}
