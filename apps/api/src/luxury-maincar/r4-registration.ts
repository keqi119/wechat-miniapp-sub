import type {Prisma} from '@prisma/client';
import {z} from 'zod';
import {audit,key} from '../common/data';
import {archiveCommand} from '../offline-documents/command';
import {requireCurrentStaff} from '../auth/staff-session';
import type {StaffActor} from '../auth/staff.types';
import {mainCarR4Documents} from './r4-documents';

const registration=z.object({idempotencyKey:key}).strict();
type Result={items:{id:string;code:string;title:string;type:string;version:number;status:string}[]};

export async function registerMainCarR4Drafts(tx:Prisma.TransactionClient,actor:StaffActor,raw:unknown):Promise<Result>{
 const input=registration.parse(raw);
 await requireCurrentStaff(tx,actor,'legal-documents',true);
 return archiveCommand(tx,actor,'maincar-r4','REGISTER_TEMPLATES',input,async()=>{
  const items:Result['items']=[];
  for(const {code,type,title,content,docxSha256} of Object.values(mainCarR4Documents)){
   await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${'legal-template:'+type}))`;
   const existing=await tx.legalDocument.findMany({where:{type},orderBy:{version:'desc'}});
   const same=(doc:typeof existing[number])=>doc.title===title&&doc.content===content;
   const found=existing.find(doc=>doc.status==='PUBLISHED'&&same(doc))??existing.find(doc=>doc.status==='DRAFT'&&same(doc));
   const row=found??await tx.legalDocument.create({data:{type,title,content,version:(existing[0]?.version??0)+1,status:'DRAFT'}});
   if(!found)await audit(tx,actor.id,'REGISTER_R4_TEMPLATE','legal-documents',row.id,{code,docxSha256,version:row.version});
   items.push({id:row.id,code,type,title,version:row.version,status:row.status});
  }
  return {items};
 });
}
