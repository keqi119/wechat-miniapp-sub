import type {LuxuryDrawMaturityEvent,Prisma} from '@prisma/client';
import {z} from 'zod';
import {ensure} from '../common/errors';
import {canonicalHash} from '../customers/types';
import {drawMaturityAmounts,type MaturityAmounts} from './maturity-policy';
import type {DrawMaturityBasis} from './maturity-source';

type Tx=Prisma.TransactionClient;
const text=z.string().trim().min(1).max(800);
const code=z.string().regex(/^[a-f0-9]{64}$/);
const key=z.string().regex(/^[\w-]{1,128}$/);
const cause=z.enum(['CUSTOMER','SUPPLIER','RELEASED','FULFILLED']);
const action=z.object({revision:z.number().int().nonnegative(),sourceHash:code,idempotencyKey:z.string().min(8).max(128)});
export const officeInput=z.discriminatedUnion('action',[
 action.extend({action:z.literal('PROPOSE'),cause,note:text,excludedFen:z.number().int().nonnegative(),
  evidenceFileIds:z.array(key).min(1).max(6)}).strict(),
 action.extend({action:z.literal('REVIEW')}).strict(),
 action.extend({action:z.literal('EXECUTE'),confirmed:z.literal(true)}).strict(),
 action.extend({action:z.literal('WITHDRAW'),note:text}).strict(),
]);
export const customerInput=z.discriminatedUnion('action',[
 action.extend({action:z.literal('ACCEPT'),confirmed:z.literal(true)}).strict(),
 action.extend({action:z.literal('OBJECT'),note:text}).strict(),
]);
export const proposal=z.object({cause,note:text,excludedFen:z.number().int().nonnegative(),
 evidence:z.array(z.object({id:key,sha256:code,size:z.number().int().positive()}).strict()).min(1).max(6)}).strict();
export type MaturityProposal=z.infer<typeof proposal>;
export function adjustedAmounts(ctx:DrawMaturityBasis,p?:MaturityProposal){
 const a=drawMaturityAmounts(ctx.basis.facts,p?.excludedFen??0);
 if(p){
  ensure(a.outstandingFen===0?p.cause==='FULFILLED':p.cause==='CUSTOMER'?a.excludedFen===0&&!ctx.basis.risk:
   p.cause==='SUPPLIER'||p.cause==='RELEASED'?a.excludedFen>0:false,
   409,'DRAW_MATURITY_EXCLUSION','请明确核对供给、解除和免计原因，已结清的部分不重复计收');
 }
 return a;
}

type Snap={basisHash:string;settlementId?:string;settlementHash?:string;proposal?:MaturityProposal;amounts?:MaturityAmounts;note?:string;basis?:DrawMaturityBasis['basis']};
function hashFor(row:Omit<LuxuryDrawMaturityEvent,'id'|'eventHash'|'source'>){
 return canonicalHash({reservationId:row.reservationId,orderId:row.orderId,appId:row.appId,customerId:row.customerId,
  action:row.action,actorType:row.actorType,actorId:row.actorId,revision:row.revision,priorHash:row.priorHash,
  sourceHash:row.sourceHash,happenedAt:+row.happenedAt});
}
export async function maturityEvents(tx:Tx,ctx:DrawMaturityBasis){
 const {reservationId,orderId,customerId,appId}=ctx.basis;
 const rows=await tx.luxuryDrawMaturityEvent.findMany({where:{reservationId},orderBy:{revision:'asc'}});
 let offer:LuxuryDrawMaturityEvent|undefined,terms:MaturityProposal|undefined,reviewer:string|undefined;
 let review:LuxuryDrawMaturityEvent|undefined,accepted:LuxuryDrawMaturityEvent|undefined;
 const allowed:Record<string,string[]>={OPEN:['PROPOSE'],PROPOSE:['REVIEW','WITHDRAW'],REVIEW:['OBJECT','ACCEPT','WITHDRAW'],
  WITHDRAW:['PROPOSE'],OBJECT:['PROPOSE'],ACCEPT:['EXECUTE'],EXECUTE:[]};
 for(const [i,row] of rows.entries()){
  const prev=rows[i-1],s=row.source as unknown as Snap;
  ensure(row.orderId===orderId&&row.customerId===customerId&&row.appId===appId&&row.revision===i+1&&
   row.priorHash===(prev?.eventHash??null)&&(!prev||prev.happenedAt<=row.happenedAt)&&
   allowed[prev?.action??'OPEN']?.includes(row.action)&&s&&canonicalHash(s)===row.sourceHash&&hashFor(row)===row.eventHash&&
   (row.action==='ACCEPT'||row.action==='OBJECT'?row.actorType==='CUSTOMER'&&row.actorId===customerId:row.actorType==='ADMIN'),
   409,'DRAW_MATURITY_CHAIN','请核对原始到期结算记录');
  if(row.action==='PROPOSE'){
   const checked=proposal.safeParse(s.proposal);
   ensure(checked.success&&s.basis&&s.basisHash===canonicalHash(s.basis)&&s.basis.reservationId===reservationId,
    409,'DRAW_MATURITY_CHAIN','核定依据与原订单不一致');
   offer=row;terms=checked.data;reviewer=undefined;review=undefined;
   const exact=adjustedAmounts({...ctx,basis:s.basis},terms);
   ensure(s.amounts&&canonicalHash(s.amounts)===canonicalHash(exact),409,'DRAW_MATURITY_CHAIN');
  }else{
   ensure(offer&&s.basisHash===(offer.source as unknown as Snap).basisHash,409,'DRAW_MATURITY_CHAIN');
   if(row.action==='REVIEW'){reviewer=row.actorId;review=row;}
   if(row.action==='ACCEPT')accepted=row;
   if(row.action==='EXECUTE')ensure(accepted&&s.settlementId&&code.safeParse(s.settlementHash).success,409,'DRAW_MATURITY_CHAIN');
  }
 }
 const last=rows.at(-1);
 const stale=offer&&ctx.basisHash!==(offer.source as unknown as Snap).basisHash;
 return {last,offer,terms,reviewer,review,accepted,stale,revision:last?.revision??0,priorHash:last?.eventHash??null,
  sourceHash:canonicalHash({basisHash:ctx.basisHash,head:last?.eventHash??null}),note:(last?.source as unknown as Snap)?.note??''};
}
export type MaturityHistory=Awaited<ReturnType<typeof maturityEvents>>;
export async function appendMaturity(tx:Tx,ctx:DrawMaturityBasis,log:MaturityHistory,
 actor:{id:string;role:string},kind:string,at:Date,data:Snap){
 const {reservationId,orderId,customerId,appId}=ctx.basis;
 const fields={reservationId,orderId,customerId,appId,action:kind,happenedAt:at,
  actorType:actor.role==='CUSTOMER'?'CUSTOMER':'ADMIN',actorId:actor.id,revision:log.revision+1,
  priorHash:log.priorHash,sourceHash:canonicalHash(data)};
 return tx.luxuryDrawMaturityEvent.create({data:{...fields,source:data as unknown as Prisma.InputJsonValue,eventHash:hashFor(fields)}});
}
