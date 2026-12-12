import {ensure} from '../common/errors';
import {canonicalHash} from '../customers/types';
import {frozenMainCarSource} from '../luxury-maincar/electronic-source';
import {guardScenarioCharge} from './finance';

export async function mainCarTerminationTerms(tx:any,order:any){
 if(order.businessKind!=='LUXURY_MAINCAR')return null;
 const original=frozenMainCarSource(order);
 const active=order.effectiveTermsVersionId?await tx.orderTermsVersion.findUniqueOrThrow({where:{id:order.effectiveTermsVersionId}}):null;
 if(active)ensure(active.orderId===order.id,409,'TERMINATION_SOURCE_CHANGED');
 const contact=active?.snapshot?.commercialTerms?.customerAddress??order.finalPlanSnapshot.commercialTerms?.customerAddress;
 ensure(typeof contact==='string'&&contact.trim(),409,'V31_SOURCE_REQUIRED','须确认合同联系地址');
 const scope={orderId:order.id,customerId:order.customerId};
 const bills=await tx.bill.findMany({where:{...scope,type:{in:['LUXURY_SCENE','LUXURY_EXTENSION','LUXURY_SETTLEMENT']},status:{not:'VOID'}},orderBy:{id:'asc'}});
 const charges=[];
 for(const bill of bills){
  await guardScenarioCharge(tx,bill);
  charges.push({billId:bill.id,type:bill.type,amountFen:bill.amount,quoteId:bill.scenarioQuoteId??null});
 }
 const rows=await tx.billAdjustment.findMany({where:scope,include:{line:{include:{settlement:true}}},orderBy:{id:'asc'}});
 const reductions=rows.map((r:any)=>{
  const {line}=r,s=line.settlement;
  ensure(line.orderId===order.id&&line.customerId===order.customerId&&s.status==='EXECUTED'&&s.executedAt&&s.confirmedAt&&canonicalHash(s.sourceJson)===s.sourceHash,409,'SETTLEMENT_SOURCE_CHANGED');
  return {adjustmentId:r.id,billId:r.billId,lineId:line.id,kind:line.kind,settlementHash:s.sourceHash,amountFen:r.direction*r.amount};
 });
 return {customerAddress:contact,originalSourceHash:original.sourceHash,effectiveTermsVersionId:active?.id??null,charges,reductions};
}

export function mainCarFinancialText(source:any){
 const yuan=(fen:number)=>(fen/100).toFixed(2)+'元';
 const charges=source.charges.map((v:any)=>`账单${v.billId} ${yuan(v.amountFen)}`);
 const reductions=source.reductions.map((v:any)=>`账单${v.billId} ${v.amountFen<0?'恢复应收':'减免'}${yuan(Math.abs(v.amountFen))}`);
 return `本次冻结的场景独立收费记录：${charges.join('、')||'无'}。已执行的减免及更正：${reductions.join('、')||'无'}。实际付款、退款及独立补偿以各自已核验凭据为据。`;
}
