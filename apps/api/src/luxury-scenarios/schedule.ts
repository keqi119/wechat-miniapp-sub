import {z} from 'zod';
import type {Prisma} from '@prisma/client';
import {luxuryAppId} from '../business-scope/policy';

const instant=z.string().datetime({offset:true});
export const scheduleInput=z.object({
 page:z.coerce.number().int().min(1).max(100000).default(1),
 pageSize:z.coerce.number().int().min(1).max(100).default(20),
 orderId:z.string().trim().min(1).max(200).optional(),
 fromAt:instant.optional(),toAt:instant.optional(),
}).strict().refine(v=>!!v.fromAt===!!v.toAt&&(!v.fromAt||Date.parse(v.fromAt)<Date.parse(v.toAt!)),{message:'请提供有效的完整排期范围'});

type Hold={id:string;vehicleId:string;capacityRole:string|null;status:string;quoteId:string|null;expiresAt:Date|null};
export function scheduleHold(h:Hold,now:Date){
 const exclusive=h.status==='HELD';
 return {id:h.id,vehicleId:h.vehicleId,role:h.capacityRole,status:h.status,quoteId:h.quoteId,expiresAt:h.expiresAt,
  exclusive,awaitingRelease:exclusive&&h.expiresAt!==null&&h.expiresAt<=now,availableToSell:false as const};
}

/** Conservative physical reservations, never a future-slot inventory promise. */
export async function readScenarioSchedule(tx:Prisma.TransactionClient,raw:unknown){
 const i=scheduleInput.parse(raw),now=new Date();
 const where:Prisma.LuxuryScenarioBookingWhereInput={
  order:{businessKind:'LUXURY_MAINCAR',originAppId:luxuryAppId},
  ...(i.orderId?{orderId:i.orderId}:{}),
  ...(i.fromAt?{OR:[{startAt:{lt:new Date(i.toAt!)},endAt:{gt:new Date(i.fromAt)}},{holds:{some:{status:'HELD'}}}]}:{}),
 };
 const rows=await tx.luxuryScenarioBooking.findMany({where,orderBy:[{startAt:'asc'},{id:'asc'}],skip:(i.page-1)*i.pageSize,take:i.pageSize,include:{holds:{orderBy:{id:'asc'}}}});
 const {scenarioDto}=await import('./views');
 const items=await Promise.all(rows.map(async row=>({scenario:await scenarioDto(tx,row),holds:row.holds.map(h=>scheduleHold(h,now))})));
 return {page:i.page,pageSize:i.pageSize,total:await tx.luxuryScenarioBooking.count({where}),asOf:now,capacityPolicy:'EXCLUSIVE_UNTIL_RELEASED' as const,items};
}
