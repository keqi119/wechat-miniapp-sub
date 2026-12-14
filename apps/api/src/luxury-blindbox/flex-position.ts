import {z} from 'zod';
import type {Prisma} from '@prisma/client';
import {ensure} from '../common/errors';
import {flexMillis,flexRule} from './flex-policy';

const count=z.number().int().nonnegative();
export const drawPosition=z.object({
 asOf:count,expiresAt:count,totalLeftMs:count,paidLeftMs:count,continuousMs:count,month:count,
 monthUsedMs:count,verifiedKm:count,readingPending:z.boolean(),
}).strict();
export type DrawPosition=z.infer<typeof drawPosition>;

// Freeze the customer's balance with the confirmation. A later payment or
// return must not silently change what B02 and B03 said at that point.
export async function freezeDrawPosition(tx:Prisma.TransactionClient,orderId:string,at:Date){
 const {verifiedDrawUse}=await import('./segment-source');
 const {flexAccount}=await import('./flex-account');
 const proof=await verifiedDrawUse(tx,orderId,at);
 const {balance:b}=await flexAccount(tx,proof,at,false);
 ensure(proof.signed.ruleVersionId===flexRule&&b.firstAt&&b.expiresAt&&b.totalLeftMs>0,
  409,'DRAW_BALANCE_SOURCE','请核对原签订阅、实车交还及累计用量');
 const month=Math.max(1,Math.ceil(b.usedMs/flexMillis.period));
 const period=await tx.usagePeriod.findUnique({where:{orderId_sequence:{orderId,sequence:month}},
  include:{segments:{orderBy:{startAt:'asc'}}}});
 ensure(period&&period.status!=='CANCELLED',409,'DRAW_BALANCE_SOURCE','请先核对此订阅月实际用量');
 let verifiedKm=0,readingPending=false;
 for(const s of period.segments){
  if(s.startReadingKm===null||s.endReadingKm===null||!['READY','FROZEN'].includes(s.status)){
   readingPending=true;
  }else{
   ensure(s.endReadingKm>=s.startReadingKm,409,'DRAW_BALANCE_SOURCE','里程记录需核对');
   verifiedKm+=s.endReadingKm-s.startReadingKm;
  }
 }
 return drawPosition.parse({month,monthUsedMs:b.usedMs-(month-1)*flexMillis.period,asOf:b.asOf,expiresAt:b.expiresAt,
  totalLeftMs:b.totalLeftMs,paidLeftMs:b.paidLeftMs,continuousMs:b.continuousMs,verifiedKm,readingPending});
}

const cn=new Intl.DateTimeFormat('zh-CN',{timeZone:'Asia/Shanghai',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit',hourCycle:'h23'});
export function duration(ms:number){
 const days=Math.floor(ms/flexMillis.day),hours=Math.floor(ms%flexMillis.day/flexMillis.hour);
 const minutes=Math.floor(ms%flexMillis.hour/60000);
 return [days&&days+'天',hours&&hours+'小时',minutes&&minutes+'分钟'].filter(Boolean).join('')||(ms?'不足1分钟':'0天');
}
export function positionText(row:DrawPosition,km:number){
 const stamp='截至北京时间'+cn.format(new Date(row.asOf));
 return {balance:stamp+'剩余'+duration(row.totalLeftMs)+'，有效至北京时间'+cn.format(new Date(row.expiresAt)),
  paid:'已付余量'+duration(row.paidLeftMs),use:'第'+row.month+'个月，已用'+duration(row.monthUsedMs),
  active:duration(row.continuousMs),mileage:km+' / '+row.verifiedKm+' / '+Math.max(0,km-row.verifiedKm)+' 公里'+
   (row.readingPending?'（按已核对读数，尚未结算部分待实车核对）':'')};
}
