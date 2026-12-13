import {z} from 'zod';
import {ensure} from '../common/errors';
import {key} from '../common/data';

const role=z.enum(['OWNER','ACTUAL_OWNER','PLATFORM']);
const agent=z.enum(['DIRECT','PLATFORM']);
const line=z.object({creditor:role,issuer:role,refundPayer:role,collectionAgent:agent,refundAgent:agent}).strict();
const late=z.object({creditor:z.enum(['OWNER','ACTUAL_OWNER']),limitFen:z.number().int().positive().max(2147483647),
 endsAt:z.iso.datetime({offset:true})}).strict();
export type LateAuthority=z.infer<typeof late>;
export const signingTerms=z.object({
 lateAuthority:late.optional(),
 fingerprint:z.string().regex(/^[0-9a-f]{64}$/),offerRevision:z.number().int().min(0).max(2147483647),confirmed:z.literal(true),
 fees:z.object({rent:line,service:line,transport:line.nullable()}).strict(),
 authorizationEndsAt:z.iso.datetime({offset:true}).nullable(),idempotencyKey:key,
}).strict();
type Command=z.infer<typeof signingTerms>;
type Quote={requiresB03:boolean;transportFen:number;endsAt:string};

export function checkedFeeTerms({fees,authorizationEndsAt,lateAuthority}:Pick<Command,'fees'|'authorizationEndsAt'|'lateAuthority'>,d:Quote){
 if(lateAuthority)ensure(late.safeParse(lateAuthority).success&&lateAuthority.creditor===(d.requiresB03?'ACTUAL_OWNER':'OWNER')&&
  Date.parse(lateAuthority.endsAt)>Date.parse(d.endsAt),409,'BLIND_BOX_DESIGNATION_LATE_AUTHORITY',
  '请核对指定车实际出租方、迟还代收退上限及授权截止时间。授权期限须覆盖约定还车时间');
 ensure(!!fees.transport===(d.transportFen>0),409,'BLIND_BOX_DESIGNATION_FEE_SCOPE','仅有运输费时才需确认运输的收退主体');
 let delegated=false;
 for(const row of [fees.rent,fees.service,fees.transport]){
  if(!row)continue;
  ensure(d.requiresB03||![row.creditor,row.issuer,row.refundPayer].includes('ACTUAL_OWNER'),
   409,'BLIND_BOX_DESIGNATION_FEE_SCOPE','同一出租方换车请使用订阅出租方');
  ensure(!(row.creditor==='PLATFORM'&&row.collectionAgent==='PLATFORM')&&!(row.refundPayer==='PLATFORM'&&row.refundAgent==='PLATFORM'),
   409,'BLIND_BOX_DESIGNATION_FEE_SCOPE','平台直接收款或退款时请选择自行办理');
  if(row.collectionAgent==='PLATFORM'||row.refundAgent==='PLATFORM')delegated=true;
 }
 ensure(delegated?authorizationEndsAt&&Date.parse(authorizationEndsAt)>Date.parse(d.endsAt):authorizationEndsAt===null,
  409,'BLIND_BOX_DESIGNATION_AUTHORITY','委托平台办理时请核对覆盖本次用车的授权期限，无代收退时请留空');
 return {fees,authorizationEndsAt:authorizationEndsAt?new Date(authorizationEndsAt).toISOString():null,
  ...(lateAuthority?{lateAuthority:{...lateAuthority,endsAt:new Date(lateAuthority.endsAt).toISOString()}}:{})};
}

export type ConfirmedFees=ReturnType<typeof checkedFeeTerms>;
