import {audit} from '../common/data';
import {ensure} from '../common/errors';
import {canonicalHash} from '../customers/types';
import {isQuarterlyPricing,readUsagePricing,usageExcessAmount,UsagePricing} from './pricing';
import {validUsageInteger} from './policy';
import {day,shanghaiDay} from './rules';

/** The monthly rows remain evidence. Only this immutable aggregate owns the charge. */
export async function settleQuarterIfReady(tx:any,order:any,account:any,pricing:UsagePricing,now:Date,actorId:string,settlementKey:string){
 if(!isQuarterlyPricing(pricing))return null;
 const rows=await tx.usagePeriod.findMany({where:{accountId:account.id},orderBy:{sequence:'asc'}}),live=rows.filter((p:any)=>p.status!=='CANCELLED');
 ensure(rows.length===3&&rows.every((p:any,i:number)=>p.sequence===i+1&&p.orderId===order.id&&p.accountId===account.id)&&live.length>0&&live.every((p:any,i:number)=>p.sequence===i+1),409,'QUARTERLY_PERIOD_SOURCE','季度必须对应原订单连续三个按月读数期间');
 if(live.some((p:any)=>p.status!=='SETTLED'))return null;
 const last=live.at(-1),end=rows.at(-1).endDate;
 ensure((account.returnedOn||live.length===3)&&day(last.effectiveEndDate)<=shanghaiDay(now)&&(!account.returnedOn||day(last.effectiveEndDate)<=day(account.returnedOn)),409,'QUARTERLY_NOT_DUE','季度尚未届满或缺少实际归还记录');
 const sources:any[]=[],evidence=new Set<string>();let used=0n;
 for(const p of live){
  const frozen=await readUsagePricing(tx,order,account,p,now);
  ensure(canonicalHash(frozen)===canonicalHash(pricing)&&validUsageInteger(p.usedKm)&&p.excessAmount===0&&p.excessKm===0&&p.packUsedKm===0&&!p.billId,409,'QUARTERLY_PERIOD_SOURCE','季度读数价格或月度收费事实不一致');
  const segments=await tx.usageSegment.findMany({where:{periodId:p.id},orderBy:{startAt:'asc'}});
  ensure(segments.every((s:any)=>s.status==='FROZEN'&&s.frozenHash&&validUsageInteger(s.startReadingKm)&&validUsageInteger(s.endReadingKm)&&s.endReadingKm>=s.startReadingKm),409,'QUARTERLY_PERIOD_SOURCE','季度换车段必须先冻结真实读数');
  if(segments.length)ensure(segments.reduce((n:number,s:any)=>n+s.endReadingKm-s.startReadingKm,0)===p.usedKm,409,'QUARTERLY_PERIOD_SOURCE','月用量与冻结车辆段合计不符');
  const monthlyAudit=await tx.auditLog.findFirst?.({where:{resourceType:'usage-periods',resourceId:p.id,action:'SETTLE_USAGE_PERIOD'},orderBy:{createdAt:'desc'}});
  const files=monthlyAudit?.data?.evidenceFileIds??(p.readingId?(await tx.mileage.findUniqueOrThrow({where:{id:p.readingId}})).fileIds:[]);
  ensure(p.usedKm===0||files.length>0,409,'QUARTERLY_PERIOD_SOURCE','已冻结里程缺少原始证据');files.forEach((id:string)=>evidence.add(id));used+=BigInt(p.usedKm);
  sources.push({id:p.id,sequence:p.sequence,startDate:day(p.startDate),endDate:day(p.endDate),effectiveEndDate:day(p.effectiveEndDate),usedKm:p.usedKm,startReadingKm:p.startReadingKm,endReadingKm:p.endReadingKm,readingId:p.readingId??null,settlementKey:p.settlementKey,pricingSourceHash:pricing.sourceHash,segments:segments.map((s:any)=>({id:s.id,assignmentId:s.assignmentId,vehicleId:s.vehicleId,startReadingKm:s.startReadingKm,endReadingKm:s.endReadingKm,frozenHash:s.frozenHash})),evidenceFileIds:files});
 }
 ensure(used<=2147483647n,409,'USAGE_AMOUNT_OVERFLOW','累计里程超过整数上限');
 const usedKm=Number(used),baseUsedKm=Math.min(4500,usedKm),excessKm=usedKm-baseUsedKm,excessAmount=usageExcessAmount(excessKm,pricing.excessPriceAmount);
 const sourceSnapshot={version:1,orderId:order.id,customerId:account.customerId,accountId:account.id,quarterSequence:1,pricing,periods:sources,usedKm,baseUsedKm,excessKm,excessAmount},sourceHash=canonicalHash(sourceSnapshot);
 const existing=await tx.usageQuarterSettlement.findUnique({where:{accountId_quarterSequence:{accountId:account.id,quarterSequence:1}}});
 if(existing){ensure(existing.sourceHash===sourceHash&&canonicalHash(existing.sourceSnapshot)===sourceHash,409,'QUARTERLY_SOURCE_CHANGED','季度已结算，原始来源不可改写');return existing;}
 let billId:string|null=null;
 if(excessAmount){const bill=await tx.bill.create({data:{orderId:order.id,customerId:account.customerId,type:'MILEAGE_EXCESS',sequence:1,amount:excessAmount,dueDate:new Date(shanghaiDay(now)),description:`季度累计：已核验${usedKm}公里，季度额度4500公里，超额${excessKm}公里×${pricing.excessPriceAmount}分`,createdBy:actorId,evidenceFileIds:[...evidence]}});billId=bill.id;}
 const row=await tx.usageQuarterSettlement.create({data:{accountId:account.id,orderId:order.id,customerId:account.customerId,quarterSequence:1,firstPeriodSequence:1,lastPeriodSequence:last.sequence,startDate:rows[0].startDate,endDate:end,effectiveEndDate:last.effectiveEndDate,usedKm,baseUsedKm,excessKm,excessAmount,billId,pricingSnapshot:pricing,sourceSnapshot,sourceHash,settlementKey,settledAt:now}});
 await audit(tx,actorId,'SETTLE_USAGE_QUARTER','usage-quarters',row.id,{orderId:order.id,usedKm,baseUsedKm,excessKm,excessAmount,billId,sourceHash});return row;
}
export async function quarterlyUsageView(tx:any,order:any,account:any,periods:any[],pricing:UsagePricing){
 if(!isQuarterlyPricing(pricing))return null;
 const row=await tx.usageQuarterSettlement.findUnique({where:{accountId_quarterSequence:{accountId:account.id,quarterSequence:1}}});
 if(row){
  const source=row.sourceSnapshot;
  ensure(row.accountId===account.id&&row.orderId===order.id&&row.customerId===account.customerId&&canonicalHash(row.pricingSnapshot)===canonicalHash(pricing)&&canonicalHash(source)===row.sourceHash&&source?.version===1&&canonicalHash(source.pricing)===canonicalHash(pricing)&&['accountId','orderId','customerId','quarterSequence','usedKm','baseUsedKm','excessKm','excessAmount'].every(key=>row[key]===source[key])&&Array.isArray(source.periods)&&source.periods.length>0&&row.firstPeriodSequence===source.periods[0].sequence&&row.lastPeriodSequence===source.periods.at(-1).sequence&&day(row.startDate)===source.periods[0].startDate&&day(row.effectiveEndDate)===source.periods.at(-1).effectiveEndDate,409,'QUARTERLY_SOURCE_CHANGED','季度结算来源发生变化');
  const actual=periods.filter(p=>p.status!=='CANCELLED');
  ensure(actual.length===source.periods.length&&source.periods.every((s:any)=>actual.some(p=>p.id===s.id&&p.status==='SETTLED'&&p.usedKm===s.usedKm&&p.startReadingKm===s.startReadingKm&&p.endReadingKm===s.endReadingKm&&p.settlementKey===s.settlementKey)),409,'QUARTERLY_SOURCE_CHANGED','季度结算原始月读数发生变化');
  if(row.excessAmount){const bill=await tx.bill.findUnique({where:{id:row.billId}});ensure(bill&&bill.orderId===order.id&&bill.customerId===account.customerId&&bill.type==='MILEAGE_EXCESS'&&bill.amount===row.excessAmount,409,'QUARTERLY_SOURCE_CHANGED','季度费用与原账单来源不符');}
  else ensure(row.billId===null,409,'QUARTERLY_SOURCE_CHANGED','零费用季度不可关联收费账单');
 }
 const confirmedUsedKm=periods.filter(p=>p.status==='SETTLED').reduce((n,p)=>n+(p.usedKm??0),0);
 return{status:row?'SETTLED':'READINGS_REQUIRED',settlementScope:'QUARTER',quarterMonths:3,quarterAllowanceKm:4500,confirmedUsedKm,remainingAllowanceKm:Math.max(0,4500-confirmedUsedKm),unsettledPeriodIds:periods.filter(p=>!['SETTLED','CANCELLED'].includes(p.status)).map(p=>p.id),settlement:row?{id:row.id,startDate:day(row.startDate),endDate:day(row.endDate),effectiveEndDate:day(row.effectiveEndDate),usedKm:row.usedKm,baseUsedKm:row.baseUsedKm,excessKm:row.excessKm,excessAmount:row.excessAmount,billId:row.billId,settledAt:row.settledAt}:null};
}
