import type {Prisma} from '@prisma/client';
import type {StaffActor} from '../auth/staff.types';
import {requireCurrentStaff} from '../auth/staff-session';
import {orderDocuments} from '../maincar-orders/settings';
import {mainCarDocuments} from './r4-documents';
import {mainCarOrderNotice} from './order-notice';

// Use the exact release, not the fact that some document of this type is active.
// Shared R7/R8 texts can remain published and are never copied for display.
export async function orderDocumentStatus(tx:Prisma.TransactionClient,actor:StaffActor){
 await requireCurrentStaff(tx,actor,'legal-documents',false);
 const templates=Object.values(mainCarDocuments('R8'));
 const notice=mainCarOrderNotice();
 const sources=[...templates,notice];
 const rows=await tx.legalDocument.findMany({
  where:{type:{in:sources.map(s=>s.type)},status:{in:['PUBLISHED','DRAFT']}},
  select:{id:true,type:true,status:true,title:true,content:true,confirmedBy:true,confirmedAt:true,publishedAt:true},
  orderBy:{version:'desc'}
 });
 const items=sources.map(source=>{
  const group=rows.filter(r=>r.type===source.type);
  const live=group.filter(r=>r.status==='PUBLISHED'),active=live[0];
  const same=(row:typeof active)=>row.content===source.content&&row.title===source.title;
  const match=live.length===1&&same(active)&&active.confirmedBy?.trim()&&active.confirmedAt&&
    active.publishedAt&&active.publishedAt>=active.confirmedAt;
  return {type:source.type,activeId:match?active.id:null,
   draftId:group.find(r=>r.status==='DRAFT'&&same(r))?.id??null};
 });
 const current=await orderDocuments(tx);
 const noticeReady=items.some(d=>d.type===notice.type&&d.activeId!==null&&current.notice?.id===d.activeId);
 return {edition:'R8' as const,items,noticeReady,noticeBound:noticeReady&&current.bound,
  contractsReady:items.filter(d=>d.type!==notice.type).every(d=>d.activeId!==null)};
}
