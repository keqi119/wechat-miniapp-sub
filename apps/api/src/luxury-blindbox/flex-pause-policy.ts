import {z} from 'zod';
import {key} from '../common/data';
import {ensure} from '../common/errors';
import {flexCanPause,flexMillis,type FlexBalance,type FlexEvent} from './flex-policy';

const moment=z.number().int().positive().max(8e15);
const common=z.object({revision:z.number().int().min(0).max(2147483646),sourceHash:z.string().regex(/^[a-f0-9]{64}$/),
 idempotencyKey:key.trim().min(8)}).strict();
const staff=z.discriminatedUnion('action',[
 common.extend({action:z.literal('APPROVE'),location:z.string().trim().min(1).max(120),receiver:z.string().trim().min(1).max(80)}),
 common.extend({action:z.literal('DECLINE'),reason:z.string().trim().min(1).max(320)}),
 common.extend({action:z.literal('EXCUSE'),reason:z.string().trim().min(1).max(320),
  cause:z.enum(['SUPPLIER','REFUSED_RETURN']),fileIds:z.array(z.string().trim().min(1).max(128)).min(1).max(6)})]);
const customer=z.discriminatedUnion('action',[
 common.extend({action:z.literal('REQUEST'),plannedAt:moment}),
 common.extend({action:z.literal('WITHDRAW')})]);
export function flexPauseBody(raw:unknown,operator:boolean){
 return operator?staff.parse(raw):customer.parse(raw);
}

export function pauseWindow(s:FlexBalance){
 if(s.state!=='ACTIVE'||!s.earliestPauseAt||!s.expiresAt)return null;
 const from=Math.max(s.asOf+72*flexMillis.hour,s.earliestPauseAt);
 const through=Math.min(s.expiresAt,s.asOf+s.totalLeftMs)-1;
 return from<=through?{from,through}:null;
}

export function proposal(s:FlexBalance,plannedAt:number){
 ensure(flexCanPause(s,plannedAt),409,'DRAW_PAUSE_WINDOW','请至少提前 72 小时预约，交还时本次连续用车须满 30 天且仍有剩余权益');
 return {requestedAt:s.asOf,plannedAt};
}
export type Proposal=ReturnType<typeof proposal>;
export function pausePlan(proposal:Proposal,approvedAt:number,location:string,receiver:string){
 ensure(approvedAt>=proposal.requestedAt&&approvedAt<=proposal.plannedAt&&location.trim()&&receiver.trim(),
  409,'DRAW_PAUSE_PLAN','请在约定时间前确认交还地点和接收服务点');
 return {...proposal,approvedAt,location,receiver};
}
export type Plan=ReturnType<typeof pausePlan>;
export type ReturnProof={receivedAt:number;proof:string;id:string};
export function pausedEvent(plan:Plan,receipt:ReturnProof|null):Extract<FlexEvent,{kind:'PAUSE'}>|null{
 if(!receipt||receipt.receivedAt<plan.plannedAt||!receipt.id||!receipt.proof)return null;
 return {kind:'PAUSE',requestedAt:plan.requestedAt,plannedAt:plan.plannedAt,at:receipt.receivedAt,approval:receipt.id};
}
