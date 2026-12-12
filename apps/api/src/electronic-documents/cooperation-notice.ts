import type {Prisma} from '@prisma/client';
import {hash} from '../common/data';
import {aliyunCooperationNoticeConfigured,sendAliyunCooperationNotice,type CooperationSmsResult} from '../integrations/aliyun-sms';
import {ownerH5Enabled} from '../owner-h5/config';

export type CooperationNoticeRole='OWNER'|'PLATFORM';
type StoredState='QUEUED'|'SENT'|'RETRYING'|'FAILED'|'UNKNOWN';
type StoredNotice={state:StoredState;attempt:number;updatedAt:string};
export type CooperationNotice={role:CooperationNoticeRole;state:StoredState|'NOT_SENT'|'UNCONFIGURED';sentAt:string|null};
export type CooperationSmsGateway={configured:()=>boolean;send:(mobile:string)=>Promise<CooperationSmsResult>};
export const cooperationSms:CooperationSmsGateway={
 configured:()=>ownerH5Enabled()&&aliyunCooperationNoticeConfigured(),
 send:mobile=>sendAliyunCooperationNotice(mobile),
};

const action='COOPERATION_SIGNING_SMS', enrollment='COOPERATION_SIGNING_SMS_ENROLLED';
const retryDelay=120000, maxAttempts=3;
const key=(resourceId:string,action:string,key:string)=>({actorId:'SYSTEM',resourceId,action,key});
const where=(resourceId:string,action:string,name:string)=>({actorId_resourceId_action_key:key(resourceId,action,name)});

export async function enrollCooperationNotice(tx:Prisma.TransactionClient,taskId:string){
 await tx.archiveCommand.create({data:{...key(taskId,enrollment,'v1'),requestHash:hash({kind:enrollment}),resultSnapshot:{enrolled:true}}});
}

export async function cooperationNoticeEnrolled(tx:Prisma.TransactionClient,taskId:string){
 return !!await tx.archiveCommand.findUnique({where:where(taskId,enrollment,'v1'),select:{id:true}});
}

export function cooperationNoticeRole(role:string):role is CooperationNoticeRole{return role==='OWNER'||role==='PLATFORM';}

// The caller holds the signing task row lock and has validated the current signer.
export async function reserveCooperationNotice(tx:Prisma.TransactionClient,taskId:string,role:CooperationNoticeRole,now:Date){
 const selector=where(taskId,action,role);
 const previous=await tx.archiveCommand.findUnique({where:selector});
 const state=previous?.resultSnapshot as StoredNotice|undefined;
 if(state&&(state.state!=='RETRYING'||Date.parse(state.updatedAt)+retryDelay>now.getTime()))return null;
 const attempt=(state?.attempt??0)+1;
 const resultSnapshot:StoredNotice={state:'QUEUED',attempt,updatedAt:now.toISOString()};
 if(previous)await tx.archiveCommand.update({where:selector,data:{resultSnapshot}});
 else await tx.archiveCommand.create({data:{...key(taskId,action,role),requestHash:hash({role}),resultSnapshot}});
 return {selector,attempt};
}

export async function settleCooperationNotice(db:Pick<Prisma.TransactionClient,'archiveCommand'>,reservation:NonNullable<Awaited<ReturnType<typeof reserveCooperationNotice>>>,result:CooperationSmsResult,now:Date){
 const {selector,attempt}=reservation;
 // Retry only a definite non-delivery. A crash or timeout may already have sent the message.
 const state=result==='SENT'?'SENT':result==='UNKNOWN'?'UNKNOWN':attempt<maxAttempts?'RETRYING':'FAILED';
 const snapshot:StoredNotice={state,attempt,updatedAt:now.toISOString()};
 await db.archiveCommand.update({where:selector,data:{resultSnapshot:snapshot}});
}

export async function readCooperationNotices(tx:Prisma.TransactionClient,task:{id:string;parties:{role:string;mode:string}[]},configured:boolean,now:Date):Promise<CooperationNotice[]|undefined>{
 if(!await cooperationNoticeEnrolled(tx,task.id))return undefined;
 const roles=task.parties.filter(party=>party.mode==='MANUAL').map(party=>party.role).filter(cooperationNoticeRole);
 return Promise.all(roles.map(async role=>{
  const receipt=await tx.archiveCommand.findUnique({where:where(task.id,action,role)});
  const source=receipt?.resultSnapshot as StoredNotice|undefined;
  // An unsettled request past its bounded channel call may have reached the carrier.
  const expired=source?.state==='QUEUED'&&Date.parse(source.updatedAt)+30000<=now.getTime();
  return {role,state:expired?'UNKNOWN':source?.state??(configured?'NOT_SENT':'UNCONFIGURED'),sentAt:source?.state==='SENT'?source.updatedAt:null};
 }));
}
