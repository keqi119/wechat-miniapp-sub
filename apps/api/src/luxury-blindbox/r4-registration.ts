import type {Prisma} from '@prisma/client';
import {z} from 'zod';
import type {StaffActor} from '../auth/staff.types';
import {requireCurrentStaff} from '../auth/staff-session';
import {audit,key} from '../common/data';
import {archiveCommand} from '../offline-documents/command';
import {blindBoxDocumentRoles,blindBoxDocumentTypes} from './package-policy';
import {blindBoxR4Texts,matchesBlindBoxR4Document} from './r4-documents';

const registration=z.object({idempotencyKey:key}).strict();
export async function registerBlindBoxR4Drafts(tx:Prisma.TransactionClient,actor:StaffActor,raw:unknown){
 const input=registration.parse(raw);
 await requireCurrentStaff(tx,actor,'legal-documents',true);
 return archiveCommand(tx,actor,'blind-box-r4','REGISTER_TEMPLATES',input,async()=>{
  const items=[];
  for(const role of blindBoxDocumentRoles){
   const type=blindBoxDocumentTypes[role],source=blindBoxR4Texts[role];
   await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${'legal-template:'+type}))`;
   const versions=await tx.legalDocument.findMany({where:{type},orderBy:{version:'desc'}});
   const existing=versions.find(doc=>(doc.status==='DRAFT'||doc.status==='PUBLISHED')&&matchesBlindBoxR4Document(role,doc));
   const record=existing??await tx.legalDocument.create({data:{type,version:(versions[0]?.version??0)+1,title:source.title,content:source.content,status:'DRAFT'}});
   if(!existing)await audit(tx,actor.id,'REGISTER_R4_TEMPLATE','legal-documents',record.id,{code:source.code,docxSha256:source.docxSha256,version:record.version});
   items.push({id:record.id,role,version:record.version,status:record.status});
  }
  return {items};
 }) as Promise<{items:{id:string;role:string;version:number;status:string}[]}>;
}
