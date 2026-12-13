import {z} from 'zod';
import {ensure} from '../common/errors';
import {canonicalHash} from '../customers/types';
import {bankReference} from './statement-transfer-receipts';
import {commandFields,evidenceIds,reviewInput} from './revenue-types';

const note=z.string().trim().min(1).max(500);
const ref=z.string().min(1).max(160).regex(/^[^\p{Cc}\p{Cf}]+$/u).refine(v=>!!v.trim());
const instant=z.iso.datetime({offset:true}).refine(s=>/T\d\d:\d\d:\d\d(?:\.\d{1,3})?\+08:00$/.test(s));
const fen=z.number().int().positive().max(2147483647);
const allocation=z.object({lineId:ref,amountFen:fen,dueOn:z.iso.date(),dueBasis:note}).strict();
export const attemptInput=z.object({...commandFields,applicant:note,requestedAt:instant,channel:note,transactionId:ref,
 allocations:z.array(allocation).min(1).max(200),evidenceFileIds:evidenceIds}).strict();
const observation={...commandFields,queriedAt:instant,queryRef:ref,note,evidenceFileIds:evidenceIds};
export const observationInput=z.discriminatedUnion('outcome',[
 z.object({...observation,outcome:z.enum(['UNKNOWN','NOT_CREDITED','FAILED'])}).strict(),
 z.object({...observation,outcome:z.literal('PAID'),paidAt:instant,amountFen:fen,receipt:ref}).strict(),
]);
export const reconcileInput=reviewInput.extend({observationId:ref}).strict();
export type Allocation=z.infer<typeof allocation>;
export type Observation=z.infer<typeof observationInput>;
export type Attempt=z.infer<typeof attemptInput>;
export function transferKey(raw:string){
 return canonicalHash(bankReference(ref.parse(raw)));
}
export function assertQuerySequence(requested:number,previous:number,input:Observation,now:number){
 const query=Date.parse(input.queriedAt),paid=input.outcome==='PAID'?Date.parse(input.paidAt):query;
 ensure(paid>=requested&&paid<=query&&query>=previous&&query<=now,
  409,'C04_QUERY_TIME','请核对申请、银行交易与历次查询的时间顺序，查询不得晚于当前时间');
}
type BalanceLine={lineId:string;totalFen:number;paidFen:number;unpaidFen:number;dueOn:string|null;dueBasis:string|null};
type Recorded={state:string;amountFen:number;allocations:Allocation[]};
const confirmed=new Set(['CONFIRMED_PAID','CONFIRMED_FAILED']);
const reported=new Set(['FAILED','PAID']);
const open=new Set(['REQUESTED','UNKNOWN','NOT_CREDITED','RETURNED']);
function intact(value:unknown):asserts value{
 ensure(value,409,'C04_LEDGER_INVALID','回单追踪与对账明细不一致，请核对原始记录');
}
export function transferPhase(totalFen:number,paidFen:number,inFlightFen:number,last?:string|null){
 if(inFlightFen)intact(last&&(open.has(last)||reported.has(last)));
 return totalFen===0?'NO_PAYMENT':paidFen===totalFen?'PAID':inFlightFen?
  reported.has(last!)?'IN_REVIEW':'IN_FLIGHT':paidFen?'PARTIAL':last==='CONFIRMED_FAILED'?'FAILED':'UNPAID';
}
export function transferSummary(lines:{id:string;payableAmount:number}[],records:Recorded[]){
 const amounts=new Map<string,BalanceLine>();
 let totalFen=0,paidFen=0,inFlightFen=0;
 for(const l of lines){
  intact(l.id&&!amounts.has(l.id)&&Number.isInteger(l.payableAmount)&&l.payableAmount>=0);
  amounts.set(l.id,{lineId:l.id,totalFen:l.payableAmount,paidFen:0,unpaidFen:l.payableAmount,dueOn:null,dueBasis:null});
  totalFen+=l.payableAmount;
 }
 intact(amounts.size&&Number.isInteger(totalFen)&&totalFen<=2147483647);
 for(const record of records){
  intact(!inFlightFen&&(confirmed.has(record.state)||reported.has(record.state)||open.has(record.state)));
  let sum=0;
  const seen=new Set<string>();
  for(const a of record.allocations){
   const line=amounts.get(a.lineId);
   intact(line&&!seen.has(a.lineId)&&Number.isInteger(a.amountFen)&&a.amountFen>0&&a.amountFen<=line.unpaidFen);
   seen.add(a.lineId);sum+=a.amountFen;
   if(record.state==='CONFIRMED_FAILED')continue;
   intact(!line.dueOn||line.dueOn===a.dueOn);
   line.dueOn=a.dueOn;line.dueBasis??=a.dueBasis;
   if(record.state==='CONFIRMED_PAID'){
    line.paidFen+=a.amountFen;line.unpaidFen-=a.amountFen;
   }
  }
  intact(sum>0&&sum===record.amountFen);
  if(record.state==='CONFIRMED_PAID')paidFen+=sum;
  if(!confirmed.has(record.state))inFlightFen=sum;
 }
 const last=records.at(-1)?.state;
 const phase=transferPhase(totalFen,paidFen,inFlightFen,last);
 return {phase,totalFen,paidFen,unpaidFen:totalFen-paidFen,inFlightFen,lines:[...amounts.values()]};
}
export type TransferBalance=ReturnType<typeof transferSummary>;
export function requestLines(balance:Omit<TransferBalance,'phase'>&{pendingOffsetFen?:number},allocations:Allocation[]){
 ensure(!balance.pendingOffsetFen,409,'C04_OFFSET_PENDING','本单有抵销待复核，请先核清余额');
 ensure(!balance.inFlightFen,409,'C04_IN_FLIGHT','上一笔付款结果尚未核实，请继续跟踪原申请');
 const seen=new Set<string>();let sum=0;
 for(const a of allocations){
  const line=balance.lines.find(l=>l.lineId===a.lineId);
  ensure(line&&!seen.has(a.lineId)&&Number.isSafeInteger(a.amountFen)&&a.amountFen>0&&a.amountFen<=line.unpaidFen&&
   (!line.dueOn||a.dueOn===line.dueOn),
   409,'C04_ALLOCATION','请逐车核对付款余额及到期日，同一明细不得重复填写');
  seen.add(a.lineId);sum+=a.amountFen;
 }
 ensure(sum>0&&sum<=balance.unpaidFen,409,'C04_ALLOCATION','申请金额须大于零且不超过本单待付余额');
 return sum;
}
