import {z} from 'zod';
import type {StaffActor} from '../auth/staff.types';
import {audit,hash} from '../common/data';
import {ensure} from '../common/errors';
import {requireCurrentStaff} from '../auth/staff-session';
import {commandInput} from '../luxury-maincar/types';
import {luxuryApplicationType,luxuryCreditType} from '../luxury-maincar/application-notices';
import {approvedOrderNotice} from '../luxury-maincar/order-notice';
import {archiveCommand} from '../offline-documents/command';

const hours=z.number().int().min(1).max(720);
const settingsInput=commandInput.extend({reviewHours:hours,signingHours:hours,
 noticeId:z.string().min(1).max(200),noticeHash:z.string().regex(/^[0-9a-f]{64}$/)}).strict();
const id='MAINCAR';
export const noticeRef=(d:any)=>({id:d.id,version:d.version,title:d.title,contentHash:hash(d.content)});
export async function orderDocuments(tx:any){
 const current=async(type:string)=>{
  const rows=await tx.legalDocument.findMany({where:{type,status:'PUBLISHED'},take:2});
  const doc=rows[0];
  return rows.length===1&&doc.confirmedBy?.trim()&&doc.confirmedAt&&doc.publishedAt&&doc.publishedAt>=doc.confirmedAt?doc:null;
 };
 const [notice,credit,settings]=await Promise.all([current(luxuryApplicationType),current(luxuryCreditType),
  tx.mainCarOrderSettings.findUnique({where:{id}})]);
 const compatible=approvedOrderNotice(notice);
 const currentBinding=compatible&&settings&&settings.noticeId===notice.id&&settings.noticeHash===hash(notice.content);
 return {notice,credit,settings,compatible,bound:!!currentBinding,ready:!!(currentBinding&&credit)};
}
// This is the order-entry gate, separate from a date's available stock and from permission to sign.
export function checkoutReadiness(snapshot:any,documentsReady:boolean,sourceReady:boolean){
 const blockers:{code:string;message:string}[]=[];
 if(!documentsReady)blockers.push({code:'MAINCAR_ORDER_NOTICE',message:'订阅须知和预留规则正在更新，暂不能提交订单。'});
 if(snapshot.documentRelease!=='R8'||!snapshot.scenePolicy?.pricingRule)
  blockers.push({code:'MAINCAR_ORDER_PRODUCT',message:'本车型的合同和换用规则正在更新，暂不能提交订单。'});
 if(!sourceReady)blockers.push({code:'MAINCAR_ORDER_SOURCE',message:'车型方案已变化，请稍后重新选择。'});
 return {ready:!blockers.length,blockers};
}
export async function readOrderSettings(tx:any){
 const {notice,settings,compatible,ready}=await orderDocuments(tx);
 return {revision:settings?.revision??0,reviewHours:settings?.reviewHours??24,signingHours:settings?.signingHours??24,
  ready,compatible,notice:notice?noticeRef(notice):null};
}
export async function writeOrderSettings(tx:any,actor:StaffActor,raw:unknown) {
 const admin=await requireCurrentStaff(tx,actor,'luxury',true);
 ensure(admin.role==='ADMIN',403,'FORBIDDEN','仅管理员可配置订单预留');
 const input=settingsInput.parse(raw);
 await tx.$queryRaw`SELECT id FROM "MainCarOrderSettings" WHERE id='MAINCAR' FOR UPDATE`;
 return archiveCommand(tx,actor,'maincar-order-settings','CONFIGURE',input,async()=>{
  const prev=await readOrderSettings(tx);
  ensure(prev.revision===input.revision,409,'REVISION_CONFLICT','配置已更新，请重新读取');
  ensure(prev.compatible&&prev.notice?.id===input.noticeId&&prev.notice.contentHash===input.noticeHash,
   409,'ORDER_NOTICE_REQUIRED','请先核对已启用的主驾下单须知及预留条款');
  const {idempotencyKey,...fields}=input;
  const data={...fields,revision:prev.revision+1,updatedBy:admin.id};
  if(!prev.revision)await tx.mainCarOrderSettings.create({data:{id,...data}});
  else await tx.mainCarOrderSettings.update({where:{id,revision:prev.revision},data});
  await audit(tx,actor.id,'CONFIGURE','maincar-order-settings',id,data);
  return readOrderSettings(tx);
 });
}
