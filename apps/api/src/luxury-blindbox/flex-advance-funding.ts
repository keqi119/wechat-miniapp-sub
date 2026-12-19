import type {LuxuryDrawAdvance,Prisma} from '@prisma/client';
import {ensure} from '../common/errors';
import {canonicalHash} from '../customers/types';
import {advanceIntent,advancePayment,type AdvanceIntent} from './flex-advance-policy';
import {flexRule,type FlexEvent} from './flex-policy';
import {parseBlindBoxPackageSnapshot} from './package-policy';
import {blindBoxFundingInclude} from './reservations-funding';
import type {DrawUse} from './segment-source';

type Tx=Prisma.TransactionClient;
export function advanceScope(proof:DrawUse){
 const {signed,r}=proof;
 const pkg=parseBlindBoxPackageSnapshot(r.packageSnapshot);
 ensure(r.status==='PROMOTED'&&r.ruleVersionId===flexRule&&signed.ruleVersionId===flexRule&&
   pkg.ruleVersionId===flexRule&&pkg.snapshotHash===signed.packageHash&&r.packageHash===signed.packageHash,
   409,'DRAW_ADVANCE_SOURCE','请选择本人已正式启用的新版抽卡订阅');
 const {customerId,appId,contractId,orderId,packageHash,ruleVersionId}=signed;
 return {customerId,appId,contractId,orderId,packageHash,ruleVersionId,reservationId:r.id,amountFen:pkg.monthlyFen};
}

export function verifiedIntent(proof:DrawUse,row:LuxuryDrawAdvance){
 const raw=row.source as unknown as AdvanceIntent;
 ensure(raw&&typeof raw==='object',409,'DRAW_ADVANCE_SOURCE','续月记录缺少原始凭据');
 const frozen=advanceIntent(advanceScope(proof),raw);
 ensure(row.orderId===frozen.orderId&&row.appId===frozen.appId&&row.customerId===frozen.customerId&&
  row.reservationId===frozen.reservationId&&row.amountFen===frozen.amountFen&&row.sequence===frozen.sequence&&
  row.sourceHash===frozen.sourceHash&&canonicalHash(raw)===canonicalHash(frozen)&&
  row.sequence<=proof.r.segmentMonths&&frozen.from<=+row.requestedAt&&+row.requestedAt<frozen.until,
  409,'DRAW_ADVANCE_SOURCE','续月凭据和签约信息不相符，请核对原单');
 return {...frozen,billId:row.billId,requestedAt:row.requestedAt};
}

// Reconstruct historical funding only for an already returned order. The
// customer's net cash and the service reduction stay on the original bill.
type Funded=Prisma.BillGetPayload<{include:typeof blindBoxFundingInclude}>;
export function historicalFunds<T extends Funded>(b:T,due:ReadonlyMap<string,string>):T{
 if(!due.size)return b;
 let returned=0;
 const payments=b.payments.map(p=>({...p,refunds:p.refunds.filter(f=>{
  if(!f.obligationId||due.get(f.obligationId)!==p.id||f.paymentId!==p.id||f.customerId!==b.customerId)return true;
  if(f.status==='SUCCEEDED')returned+=f.amount;
  return false;
 })}));
 if(b.type==='SUBSCRIPTION'&&returned){
  ensure(b.paidAmount+returned===b.amount,409,'DRAW_EXIT_RENT_SOURCE');
  return {...b,payments,paidAmount:b.amount};
 }
 return {...b,payments};
}

export async function paidAdvances(tx:Tx,proof:DrawUse,payer:string,due:ReadonlyMap<string,string>=new Map()){
 const bills=await tx.bill.findMany({where:{orderId:proof.order.id,type:'SUBSCRIPTION',sequence:{gt:1}},
  include:{...blindBoxFundingInclude,drawAdvance:true},orderBy:{sequence:'asc'}});
 const events:FlexEvent[]=[];
 for(const b of bills){
  const row=b.drawAdvance;
  ensure(row&&b.sequence===events.length+2&&b.id===row.billId&&b.amount===row.amountFen&&b.customerId===row.customerId,
   409,'DRAW_ADVANCE_SOURCE','续月账单顺序或来源发生变化');
  const frozen=verifiedIntent(proof,row);
  if(b.status==='PENDING'&&!b.paidAmount&&!b.payments.some(p=>p.status==='SUCCEEDED'))continue;
  const pay=advancePayment(frozen,historicalFunds(b,due),payer);
  ensure(pay,409,'DRAW_ADVANCE_FUNDS','续月收款正在核对，请勿重复付款');
  events.push(pay);
 }
 return events;
}
