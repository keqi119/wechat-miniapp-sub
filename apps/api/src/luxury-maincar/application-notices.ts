import type {Prisma} from '@prisma/client';
import {z} from 'zod';
import {requireCurrentConsents} from '../auth/consents';
import {requireCurrentStaff} from '../auth/staff-session';
import type {StaffActor} from '../auth/staff.types';
import {audit,hash,key} from '../common/data';
import {ensure} from '../common/errors';
import {archiveCommand} from '../offline-documents/command';
import notices from './application-notices.json';
import {mainCarOrderNotice} from './order-notice';

export const luxuryApplicationType=notices.application.type;
export const luxuryCreditType=notices.credit.type;
export const luxuryDrawApplicationType='luxury-draw-application';
export const luxuryNoticeTypes=[luxuryApplicationType,luxuryCreditType,luxuryDrawApplicationType];

export function creditDocumentType(app:{businessKind?:string|null}){
 return ['LUXURY_LEGACY','LUXURY_MAINCAR','LUXURY_BLIND_BOX'].includes(app.businessKind??'')
  ? luxuryCreditType : 'credit-verification';
}

// Only a previously persisted request may refer to the historical shared type.
// New commands accept the current luxury notice exclusively, never a client-selected type.
export async function requireRequestConsents(tx:Prisma.TransactionClient,customerId:string,stored:unknown){
 const refs=z.array(z.object({documentId:z.string().min(1),version:z.number().int().positive()})).safeParse(stored);
 ensure(refs.success&&refs.data.length===1,409,'CONSENT_REQUIRED','请核对本次订阅申请须知记录');
 const [ref]=refs.data;
 const doc=await tx.legalDocument.findUnique({where:{id:ref.documentId},select:{type:true,version:true,confirmedAt:true,status:true}});
 ensure(doc && doc.confirmedAt && doc.version===ref.version && ['application',luxuryApplicationType].includes(doc.type) &&
  doc.status==='PUBLISHED',409,'CONSENT_VERSION','申请须知版本已变化，请重新核对');
 await requireCurrentConsents(tx,customerId,['terms','privacy',doc.type]);
}

const inputSchema=z.object({idempotencyKey:key}).strict();
export function registerMainCarOrderNotice(tx:Prisma.TransactionClient,actor:StaffActor,raw:unknown){
 return registerNotices(tx,actor,raw,'order');
}
export function registerMainCarNotice(tx:Prisma.TransactionClient,actor:StaffActor,raw:unknown){
 return registerNotices(tx,actor,raw,true);
}
export function registerApplicationNotices(tx:Prisma.TransactionClient,actor:StaffActor,raw:unknown){
 return registerNotices(tx,actor,raw,false);
}
async function registerNotices(tx:Prisma.TransactionClient,actor:StaffActor,raw:unknown,maincarOnly:boolean|'order'){
 const input=inputSchema.parse(raw);
 await requireCurrentStaff(tx,actor,'legal-documents',true);
 return archiveCommand(tx,actor,'luxury-application-notices',maincarOnly==='order'?'REGISTER_ORDER_NOTICE':maincarOnly?'REGISTER_MAINCAR_NOTICE':'REGISTER_TEMPLATES',input,async()=>{
  const items=[];
  for(const {type,title,content} of maincarOnly==='order'?[mainCarOrderNotice()]:maincarOnly?[notices.application]:Object.values(notices)){
   await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${'legal-template:'+type}))`;
   const existing=await tx.legalDocument.findMany({where:{type},orderBy:{version:'desc'}});
   const same=(d:typeof existing[number])=>d.title===title&&d.content===content;
   const match=existing.find(d=>d.status==='PUBLISHED'&&d.confirmedAt&&same(d))??existing.find(d=>d.status==='DRAFT'&&same(d));
   const row=match??await tx.legalDocument.create({data:{title,type,content,status:'DRAFT',version:(existing[0]?.version??0)+1}});
   if(!match)await audit(tx,actor.id,'REGISTER_LUXURY_NOTICE','legal-documents',row.id,{type,version:row.version,contentHash:hash(content)});
   items.push({id:row.id,type,title,version:row.version,status:row.status});
  }
  return {items};
 });
}
