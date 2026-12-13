import type {Prisma,PartnerSettlement,PartnerSettlementLine} from '@prisma/client';
import {requirePartnerCapability} from './capabilities';
import {ensure} from '../common/errors';
import {audit} from '../common/data';
import {canonicalHash} from '../customers/types';
import {reviewedServiceRent} from './rent-service-preview';
import {baseClaimType,baseDraftInput,postingMonth,type BaseItem} from './rent-base-claim';
import {statementHash} from './monthly-statement-evidence';
import {monthlyAccount,monthlyParties,monthPeriod} from './statement-origin';
import {financeCommand,requireFinance,type RevenueActor} from './revenue-types';

type Tx=Prisma.TransactionClient;
function fresh(v:unknown):asserts v{
 ensure(v,409,'C04_PREVIEW_CHANGED','原签、实收或交接记录已变化，请回到本车重新试算');
}

// One statement line covers all stretches of this vehicle under this
// agreement on this original bill. Never persist another lessor’s rows.
async function baseLine(tx:Tx,ownerId:string,input:BaseItem,existing?:string){
 const {month:sequence,sourceHash,...ref}=input;
 const {reader,focus,identity,now,groups}=await reviewedServiceRent(tx,ownerId,ref);
 const found=groups.find(g=>g.month.month===sequence);
 const {proof:w}=focus,{orderId}=identity;
 const t=w.term;
 fresh(found&&t.mode==='REVENUE_SHARE'&&found.month.state==='READY'&&found.month.sourceHash===sourceHash&&
  found.month.lines.some(l=>l.assignmentId===ref.assignmentId));
 const {month,payments,claim}=found;
 const posting=postingMonth(month,payments,+now);
 ensure(posting.state!=='OPEN',409,'C04_MONTH_OPEN','收款月尚未结束，可试算，暂不能制单');
 ensure(posting.state==='ELIGIBLE',409,'C04_PARTIAL','请核对收款月份、原始费用行及分配方式');
 const claimed=await tx.partnerSettlementLine.findUnique({where:{rentClaimKey:claim},select:{id:true}});
 if(existing)fresh(existing===claimed?.id);
 else ensure(!claimed,409,'C04_DUPLICATE','本车在该签约版本下的这笔月租已制单，请查阅原单');
 const prior=await tx.partnerSettlementLine.findMany({where:{orderId,sourceType:baseClaimType,
  rentClaimKey:{not:null},sourceSnapshot:{path:['preview','month','billId'],equals:month.billId}},select:{sourceSnapshot:true}});
 fresh(prior.every(p=>(p.sourceSnapshot as {preview:{month:{sourceHash:string}}}).preview.month.sourceHash===sourceHash));
 const paymentIds=payments.filter(p=>p.kind==='CASH').map(p=>p.paymentId);
 const legacy=await tx.partnerSettlementLine.findMany({where:{sourceType:'PAYMENT',sourceId:{in:paymentIds}},select:{settlementId:true}});
 ensure(!legacy.length||!await tx.partnerSettlement.count({where:{id:{in:legacy.map(l=>l.settlementId)},status:{notIn:['DRAFT','REJECTED']}}}),
  409,'C04_DUPLICATE','原收款已在其他单据中使用，请核对');
 ensure(!await tx.archiveFeedback.count({where:{status:'OPEN',version:{archive:{orderId}}}}),
  409,'SETTLEMENT_DISPUTED','订单档案仍有未处理的异议');
 const handover=[];
 for(const part of month.lines){
  const assignment=await tx.vehicleAssignment.findFirst({where:{id:part.assignmentId,orderId,vehicleId:ref.vehicleId}});
  fresh(assignment);
  const {drive:d}=assignment.id===focus.drive.id?focus:await reader.read(assignment);
  fresh(d.digest===part.digest&&d.agreementVersionId===ref.agreementVersionId&&d.ownerId===ownerId);
  handover.push({assignmentId:d.id,deliveryId:d.deliveryId,returnId:d.returnId,receiptId:d.receiptId,
   archiveIds:d.archiveIds,digest:d.digest});
 }
 const agreement={ownerId,vehicleId:t.vehicleId,agreementVersionId:w.agreementVersionId,agreementId:w.agreementId,
  archiveVersionId:w.archiveVersionId,termHash:canonicalHash(t),signedSha256:w.signedSha256,
  number:t.number,version:t.version,vin:t.vin,plateNumber:t.plateNumber,partnerRateBps:t.partnerRateBps,
  startsAt:t.startsAt,endsAt:t.endsAt,
  paymentTerms:t.paymentTerms,statementDay:t.statementDay,taxBasis:t.taxBasis,invoiceTerms:t.invoiceTerms};
 const preview={agreement,orderId,month,handover,payments,postedMonth:posting.month};
 const parties=await monthlyParties(tx,preview);
 const line={ownerId,orderId,category:'REVENUE',sourceType:baseClaimType,sourceId:claim,rentClaimKey:claim,
  sourceShareAmount:month.basisFen,payableAmount:month.partnerFen,sourceSnapshot:{preview,parties,evidence:[]},evidenceFileIds:[] as string[],
  explanation:posting.month+' · '+t.plateNumber+' · '+t.number+' 第 '+month.month+' 服务月基础租金'};
 return {line,period:posting.month,partyKey:canonicalHash([parties.ownerName,parties.platformId,parties.platformName])};
}

export async function createBaseDraft(tx:Tx,actor:RevenueActor,ownerId:string,raw:unknown){
 await requireFinance(tx,actor);
 await requireFinance(tx,actor,false);
 await requirePartnerCapability(tx,actor,'partner.accounts.read');
 const input=baseDraftInput.parse(raw);
 return financeCommand(tx,actor,ownerId,'settlement.rent.base',input,async()=>{
  ensure(input.revision===0,409,'REVISION_CONFLICT','新增对账单须从版本 0 开始');
  const {accountVersionId}=input,account=await monthlyAccount(tx,ownerId,accountVersionId);
  const parts=[],keys=new Set<string>();
  for(const item of input.items){
   const x=await baseLine(tx,ownerId,item);
   ensure(!keys.has(x.line.sourceId),409,'C04_DUPLICATE','请勿从不同交接记录重复选择同一笔月租');
   keys.add(x.line.sourceId);parts.push(x);
  }
  const {period,partyKey}=parts[0];
  ensure(parts.every(p=>p.period===period&&p.partyKey===partyKey),409,'C04_PARTIES','请按相同收款月和原签约双方分别编制');
  const payableAmount=parts.reduce((n,p)=>n+p.line.payableAmount,0);
  ensure(Number.isSafeInteger(payableAmount)&&payableAmount>=0&&payableAmount<=2147483647,
   409,'C04_AMOUNT_RANGE','合计金额超过单据上限，请分车制单');
  const row=await tx.partnerSettlement.create({data:{ownerId,...monthPeriod(period),accountVersionId,...account,
   payableAmount,createdBy:actor.id,explanation:period+' 基础月租分成 · '+parts.length+' 项'}});
  const frozen=[];
  for(const {line} of parts)frozen.push(await tx.partnerSettlementLine.create({data:{...line,settlementId:row.id}}));
  const digest=statementHash(row,frozen);
  await audit(tx,actor.id,'PARTNER_C04_BASE_DRAFT','partner-settlements',row.id,{ownerId,month:period,statementHash:digest,payableAmount});
  return {id:row.id,revision:row.revision,status:row.status,payableAmount,statementHash:digest};
 });
}

export async function validateBaseStatement(tx:Tx,row:PartnerSettlement,lines:PartnerSettlementLine[]){
 let party:string|undefined;
 for(const stored of lines){
  fresh(stored.settlementId===row.id&&stored.sourceType===baseClaimType&&!stored.originalSettlementLineId&&
   !stored.ruleVersionId&&!stored.ruleSnapshot);
  const snapshot=stored.sourceSnapshot as unknown as Awaited<ReturnType<typeof baseLine>>['line']['sourceSnapshot'];
  const p=snapshot?.preview;
  fresh(p?.agreement&&p.month?.lines?.length);
  const {vehicleId,agreementVersionId}=p.agreement;
  const {period,line,partyKey}=await baseLine(tx,row.ownerId,{vehicleId,agreementVersionId,assignmentId:p.month.lines[0].assignmentId,
   month:p.month.month,sourceHash:p.month.sourceHash},stored.id);
  party??=partyKey;
  const {periodStart,periodEnd}=monthPeriod(period);
  const {id,settlementId,createdAt,ruleVersionId,ruleSnapshot,originalSettlementLineId,...actual}=stored;
  fresh(party===partyKey&&+periodStart===+row.periodStart&&+periodEnd===+row.periodEnd&&canonicalHash(actual)===canonicalHash(line));
 }
}
