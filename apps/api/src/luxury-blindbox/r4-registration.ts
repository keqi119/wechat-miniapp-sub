import type {Prisma} from '@prisma/client';
import {z} from 'zod';
import type {StaffActor} from '../auth/staff.types';
import {requireCurrentStaff} from '../auth/staff-session';
import {audit,key} from '../common/data';
import {archiveCommand} from '../offline-documents/command';
import {blindBoxDocumentRoles} from './package-policy';
import {blindBoxR4RuleVersion} from './r4-documents';
import {drawRelease,blindBoxR5Texts} from './draw-release';
import {flexRule} from './flex-policy';
import {luxuryDrawApplicationType} from '../luxury-maincar/application-notices';

const registration=z.object({idempotencyKey:key}).strict();
export async function registerBlindBoxR4Drafts(tx:Prisma.TransactionClient,actor:StaffActor,raw:unknown){
 return register(tx,actor,raw,blindBoxR4RuleVersion);
}
export async function registerDrawFlexDrafts(tx:Prisma.TransactionClient,actor:StaffActor,raw:unknown){
 return register(tx,actor,raw,flexRule);
}
async function register(tx:Prisma.TransactionClient,actor:StaffActor,raw:unknown,rule:typeof flexRule|typeof blindBoxR4RuleVersion){
 const input=registration.parse(raw);
 await requireCurrentStaff(tx,actor,'legal-documents',true);
 const current=drawRelease(rule),flex=rule===flexRule;
 return archiveCommand(tx,actor,flex?'blind-box-r5':'blind-box-r4','REGISTER_TEMPLATES',input,async()=>{
  const items=[];
  const roles=flex?[...blindBoxDocumentRoles,'notice' as const]:blindBoxDocumentRoles;
  for(const role of roles){
   const type=role==='notice'?luxuryDrawApplicationType:current.types[role];
   const source=role==='notice'?blindBoxR5Texts.notice:current.texts[role];
   await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${'legal-template:'+type}))`;
   const versions=await tx.legalDocument.findMany({where:{type},orderBy:{version:'desc'}});
   const existing=versions.find(doc=>(doc.status==='DRAFT'||doc.status==='PUBLISHED')&&source.title===doc.title&&source.content===doc.content);
   const record=existing??await tx.legalDocument.create({data:{type,version:(versions[0]?.version??0)+1,title:source.title,content:source.content,status:'DRAFT'}});
   if(!existing)await audit(tx,actor.id,flex?'REGISTER_R5_TEMPLATE':'REGISTER_R4_TEMPLATE','legal-documents',record.id,{code:source.code,docxSha256:source.docxSha256,version:record.version});
   items.push({id:record.id,role,version:record.version,status:record.status});
  }
  return {items};
 }) as Promise<{items:{id:string;role:string;version:number;status:string}[]}>;
}
