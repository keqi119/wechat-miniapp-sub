import {z} from 'zod';
import {ensure} from '../common/errors';
import {initialId} from './initial-input';

export const legs=['ORIGINAL_RETURN','DESIGNATED_DELIVERY','DESIGNATED_RETURN'] as const;
export type Leg=typeof legs[number];
export const transferLabel={ORIGINAL_RETURN:'收回原车',DESIGNATED_DELIVERY:'交付指定车',DESIGNATED_RETURN:'收回指定车'};
const note=(n:number)=>z.string().trim().min(1).max(n).refine(s=>!s.includes('\0'));
export const transferCommand=z.object({
 leg:z.enum(legs),actualAt:z.iso.datetime({offset:true}),readingKm:z.number().int().min(0).max(2147483647),
 location:note(300),agent:note(120),energy:note(100),inspection:note(1000),accessories:note(500),opinion:note(500),
 fileIds:z.array(initialId).min(1).max(20).refine(ids=>new Set(ids).size===ids.length),
 authorityChecked:z.literal(true),qualificationChecked:z.literal(true).optional(),
 previousRevision:z.number().int().positive().optional(),version:z.string().regex(/^[a-f0-9]{64}$/),idempotencyKey:note(128).refine(s=>s.length>=8),
}).strict().refine(c=>c.leg==='DESIGNATED_DELIVERY'?c.qualificationChecked===true:
 c.qualificationChecked===undefined&&c.previousRevision===undefined);
export type TransferInput=z.infer<typeof transferCommand>;
export function validTransfer(ok:unknown):asserts ok{
 ensure(ok,409,'BLIND_BOX_TRANSFER_CHANGED','交接记录或办理顺序已变化，请刷新本次指定换车记录');
}
export function nextTransfer(active:{leg:string;status:string}[]):Leg|null{
 validTransfer(active.length<=legs.length);
 for(const [index,item] of active.entries()){
  validTransfer(item.leg===legs[index]);
  if(item.status==='COMPLETED')continue;
  validTransfer(item.leg==='DESIGNATED_DELIVERY'&&index===active.length-1&&
   ['PUBLISHED','CUSTOMER_CONFIRMED','OBJECTION_SUBMITTED'].includes(item.status));
  return item.status==='OBJECTION_SUBMITTED'?'DESIGNATED_DELIVERY':null;
 }
 return legs[active.length]??null;
}
export function checkTransferWindow(a:{leg:Leg;actualAt:Date;startsAt:Date;endsAt:Date;now:Date;paidAt:Date;priorAt:Date|null}){
 ensure(a.actualAt<=a.now&&a.actualAt>=a.paidAt&&(a.leg==='ORIGINAL_RETURN'?a.priorAt===null:a.priorAt&&a.actualAt>=a.priorAt),
  409,'BLIND_BOX_TRANSFER_TIME','请核对到账、上次交接及本次实物交接的先后时间');
 if(a.leg==='DESIGNATED_DELIVERY')ensure(a.actualAt>=a.startsAt&&a.actualAt<a.endsAt,
  409,'BLIND_BOX_TRANSFER_WINDOW','实际交付须在签订的指定换车时段内，请核对交付和归还时间');
}
