import {receivableCash} from '../billing/receivable-cash';
import {luxuryAppId} from '../business-scope/policy';
import {ensure} from '../common/errors';
import {canonicalHash} from '../customers/types';
import {flexDue,flexMillis,flexRule,type FlexBalance,type FlexEvent} from './flex-policy';

const purposes={
 ROTATION:'RETURNED',RESUME:'PAUSED',ACTIVE:'ACTIVE',
 OUTBOUND:'RETURNED',DESIGNATED:'ACTIVE',RECOVERY:'RETURNED',
} as const;
export type NextUse={kind:keyof typeof purposes;proof:string;allocationId:string;from:number;until:number};
type Scope={orderId:string;customerId:string;appId:string;contractId:string;ruleVersionId:string;
 reservationId:string;packageHash:string;amountFen:number};
type Slot=NextUse&{sequence:number};
const validTime=(n:number)=>Number.isSafeInteger(n)&&n>0;

// A due subscription month is not by itself permission to collect money.
// A return requires a fresh confirmed car. An overdue VIN is not a continuation.
export function advanceSlot(s:FlexBalance,choice:NextUse|null):Slot|null{
 if(!choice||!s.paidMonths||!s.firstAt||!s.expiresAt||!['ACTIVE','RETURNED','PAUSED'].includes(s.state)||
  purposes[choice.kind]!==s.state||!choice.proof||!choice.allocationId||
  !validTime(choice.from)||!validTime(choice.until)||s.asOf<choice.from||s.asOf>=choice.until||
  s.unpaidUsedMs>=flexMillis.period)return null;
 const sequence=flexDue(s,true);
 if(!sequence||sequence<2||sequence>s.subscriptionMonths)return null;
 return {...choice,sequence,until:Math.min(s.expiresAt,choice.until)};
}

export function advanceIntent(scope:Scope,slot:Slot){
 const {orderId,customerId,appId,contractId,ruleVersionId,reservationId,packageHash,amountFen}=scope;
 const {sequence,from,until,kind,allocationId,proof}=slot;
 ensure(ruleVersionId===flexRule&&appId===luxuryAppId&&orderId&&customerId&&contractId&&reservationId&&allocationId&&proof&&
  /^[a-f0-9]{64}$/.test(packageHash)&&Number.isSafeInteger(amountFen)&&amountFen>0&&amountFen<=2147483647&&
  Number.isInteger(sequence)&&sequence>=2&&sequence<=12&&validTime(from)&&validTime(until)&&until>from&&
  Object.hasOwn(purposes,kind),409,'DRAW_ADVANCE_SOURCE','请核对续月用途及原签约依据');
 const body={orderId,customerId,appId,contractId,ruleVersionId,reservationId,packageHash,amountFen,
  sequence,kind,proof,allocationId,from,until};
 return {...body,sourceHash:canonicalHash(body)};
}

export type AdvanceIntent=ReturnType<typeof advanceIntent>;
type Cash={id:string;billId:string;customerId:string;appId:string|null;merchantId:string|null;payerOpenId:string|null;
 status:string;amount:number;reconciliationRequired:boolean;succeededAt:Date|null;providerTransactionId:string|null;refunds:unknown[]};
type Rent={id:string;customerId:string;orderId:string;type:string;sequence:number;serviceStageId:string|null;
 luxurySegmentId:string|null;amount:number;paidAmount:number;status:string;payments:Cash[]};

export function advancePayment(s:AdvanceIntent&{billId:string;requestedAt:Date},b:Rent,payer:string):FlexEvent|null{
 if(s.sourceHash!==advanceIntent(s,s).sourceHash||s.billId!==b.id||s.orderId!==b.orderId||s.customerId!==b.customerId||
  b.type!=='SUBSCRIPTION'||b.sequence!==s.sequence||b.status!=='PAID'||b.serviceStageId||b.luxurySegmentId||
  b.amount!==s.amountFen||b.paidAmount!==b.amount||!payer||b.payments.some(p=>['PENDING','CREATING'].includes(p.status)))return null;
 const cash=receivableCash(b);
 const success=b.payments.filter(p=>p.status==='SUCCEEDED');
 const p=success[0];
 if(!cash.valid||cash.refundPending||cash.net!==b.amount||success.length!==1||p.payerOpenId!==payer||
  p.appId!==s.appId||!p.merchantId?.trim()||!p.providerTransactionId?.trim()||!p.succeededAt||
  !(s.from<=+s.requestedAt&&s.requestedAt<=p.succeededAt&&+p.succeededAt<s.until))return null;
 return {kind:'PAY',sequence:s.sequence,billId:b.id,at:+p.succeededAt};
}

const priority={RETURN:0,PAUSE:1,EXCUSED:1,PAY:2,DELIVER:3};
export function orderFlexEvents(history:readonly FlexEvent[],receipts:readonly FlexEvent[]){
 return [...history,...receipts].sort((a,b)=>a.at-b.at||priority[a.kind]-priority[b.kind]);
}
