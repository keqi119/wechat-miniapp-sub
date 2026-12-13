import {z} from 'zod';
import {canonicalHash} from '../customers/types';
import {audit} from '../common/data';
import type {Db} from '../common/db';
import {ensure} from '../common/errors';
import {fixedRentPreview,fixedRentPreviewRequest} from './fixed-rent-preview';
import {fixedRentMonthBounds} from './fixed-rent-window';
import {accountHash,assertAccountFrozen,assertSettlementTotal,commandFields,evidenceIds,financeCommand,requireFinance,type RevenueActor} from './revenue-types';
import {validateAdjustment} from './fixed-rent-adjustment-source';
import {checkedEvidence,confirmInput,isMonthly,registerConfirmation,statementHash,validateConfirmation,withStatement} from './monthly-statement-evidence';

// A concurrent request can first meet the SQL unique guard on an old
// serializable snapshot. Read once in a fresh transaction to replay the
// command receipt or return a precise conflicting claim.
export async function serialMonthly<T>(db:Db,op:(tx:any)=>Promise<T>){
 try{return await db.serial(op);}
 catch(error:any){if(error?.code!=='P2002')throw error;return db.serial(op);}
}

const item=z.object({input:fixedRentPreviewRequest,previewDigest:z.string().regex(/^[a-f0-9]{64}$/),evidenceFileIds:evidenceIds}).strict();
const draftInput=z.object({...commandFields,accountVersionId:z.string().min(1).max(128),items:z.array(item).min(1).max(20)}).strict()
 .refine(v=>v.items.every(x=>x.input.month===v.items[0].input.month),'一张月结单只可归集同一自然月')
 .refine(v=>new Set(v.items.flatMap(x=>x.evidenceFileIds)).size<=20,'每张对账单最多 20 份供车凭证');
const discardInput=z.object({...commandFields,reason:z.string().trim().min(1).max(2000)}).strict();
type Preview=Awaited<ReturnType<typeof fixedRentPreview>>;
function sourceKey(preview:Preview){
 const {agreementVersionId,vehicleId,vin}=preview.agreement;
 return canonicalHash({kind:'C02_FIXED',agreementVersionId,vehicleId,vin,month:preview.facts.month});
}
function monthPeriod(month:string){
 const [year,m]=month.split('-').map(Number);
 return {periodStart:new Date(Date.UTC(year,m-1,1)),periodEnd:new Date(Date.UTC(year,m,1))};
}
export async function monthlyParties(tx:any,preview:Preview){
 const {archiveVersionId,ownerId}=preview.agreement;
 const archive=await tx.archiveVersion.findUnique({where:{id:archiveVersionId},select:{partiesSnapshot:true,contractNumber:true}});
 const parties=Array.isArray(archive?.partiesSnapshot)?archive.partiesSnapshot:[];
 const owners=parties.filter((p:any)=>p.role==='OWNER'),platforms=parties.filter((p:any)=>p.role==='PLATFORM');
 ensure(owners.length===1&&platforms.length===1&&owners[0].partyId===ownerId&&platforms[0].partyId&&
  owners[0].name?.trim()&&platforms[0].name?.trim(),409,'C04_PARTIES','合作归档缺少唯一的双方主体信息，请核查原签约文件');
 return {ownerName:owners[0].name,platformName:platforms[0].name,platformId:platforms[0].partyId,contractNumber:archive.contractNumber};
}
export async function monthlyAccount(tx:any,ownerId:string,id:string){
 const account=await tx.partnerAccountVersion.findUnique({where:{id}});
 ensure(account?.ownerId===ownerId,404,'NOT_FOUND','收款对象不属于本合作商');
 assertAccountFrozen(account,id,accountHash(account));
 const {accountName,bankName,accountNumber,version}=account;
 return {accountSnapshot:{id,accountName,bankName,accountNumber,version},accountHash:account.contentHash};
}

export async function createFixedDraft(tx:any,actor:RevenueActor,ownerId:string,raw:unknown){
 await requireFinance(tx,actor);
 const input=draftInput.parse(raw);
 return financeCommand(tx,actor,ownerId,'settlement.rent.create',input,async()=>{
  ensure(input.revision===0,409,'REVISION_CONFLICT','编制月结单须从版本 0 开始');
  const {accountVersionId,items}=input,month=items[0].input.month;
  ensure(Date.now()>=fixedRentMonthBounds(month).end,409,'C04_MONTH_OPEN','本月尚未结束，可试算，暂不能编制月结单');
  const account=await monthlyAccount(tx,ownerId,accountVersionId);
  const lines=[],keys=new Set<string>();
  let statementPartyId:string|undefined;
  for(const {input:facts,previewDigest,evidenceFileIds} of items){
   const preview=await fixedRentPreview(tx,ownerId,facts);
   ensure(preview.digest===previewDigest&&preview.calculation.completeMonth,
    409,'C04_PREVIEW_CHANGED','逐车约定或供车记录已变化，请重新试算');
   ensure(preview.calculation.coveredMs>0,409,'C04_EMPTY','本期没有实际投放记录');
   const sourceId=sourceKey(preview);
   ensure(!keys.has(sourceId)&&!await tx.partnerSettlementLine.findUnique({where:{rentClaimKey:sourceId}}),
    409,'C04_DUPLICATE','该车本约定当月已制单，请查阅原单');
   keys.add(sourceId);
   const parties=await monthlyParties(tx,preview);
   const partyId=canonicalHash([parties.ownerName,parties.platformId,parties.platformName]);
   statementPartyId??=partyId;
   ensure(statementPartyId===partyId,409,'C04_PARTIES','同一结算单只可归集原签约双方一致的约定');
   const evidence=await checkedEvidence(tx,ownerId,evidenceFileIds);
   lines.push({ownerId,category:'FIXED_RENT',sourceType:'C02_FIXED',sourceId,rentClaimKey:sourceId,sourceShareAmount:0,
    payableAmount:preview.calculation.payableFen,sourceSnapshot:{preview,evidence,parties},evidenceFileIds,
    explanation:`${month} · ${preview.agreement.plateNumber} · ${preview.agreement.number} 固定保底`});
  }
  const payableAmount=lines.reduce((sum,l)=>sum+l.payableAmount,0);
  ensure(Number.isSafeInteger(payableAmount)&&payableAmount>=0&&payableAmount<=2147483647,
   409,'C04_AMOUNT_RANGE','合计金额超过单据上限，请分车制单');
  const row=await tx.partnerSettlement.create({data:{ownerId,...monthPeriod(month),accountVersionId,...account,
   payableAmount,createdBy:actor.id,explanation:`${month} 固定保底 · ${lines.length} 项逐车约定`}});
  const frozen=[];
  for(const line of lines)frozen.push(await tx.partnerSettlementLine.create({data:{...line,settlementId:row.id}}));
  const digest=statementHash(row,frozen);
  await audit(tx,actor.id,'PARTNER_C04_DRAFT','partner-settlements',row.id,{ownerId,month,statementHash:digest,payableAmount});
  return {id:row.id,revision:row.revision,status:row.status,payableAmount,statementHash:digest};
 });
}

// A later exit must not change the signed month that has already closed.
function monthSnapshot(p:Preview){
 const end=fixedRentMonthBounds(p.facts.month).end;
 return canonicalHash({agreement:{...p.agreement,endsAt:Math.min(Date.parse(p.agreement.endsAt),end)},calculation:p.calculation,facts:p.facts});
}
export async function validateMonthlyStatement(tx:any,row:any,lines:any[],beforeProof=false){
 if(!isMonthly(lines))return false;
 const account=await monthlyAccount(tx,row.ownerId,row.accountVersionId);
 ensure(row.accountHash===account.accountHash&&canonicalHash(row.accountSnapshot)===canonicalHash(account.accountSnapshot),
  409,'SETTLEMENT_ACCOUNT_CHANGED','冻结收款资料与已复核版本不一致');
 assertSettlementTotal(lines,row.payableAmount);
 for(const line of lines){
  const original:Preview=line.sourceSnapshot?.preview;
  const correction=!!line.sourceSnapshot?.adjustment;
  ensure(original&&line.ownerId===row.ownerId&&line.sourceType==='C02_FIXED'&&
   !line.orderId&&!line.ruleVersionId&&line.sourceShareAmount===0&&line.rentClaimKey===line.sourceId&&
   (correction?lines.length===1:line.category==='FIXED_RENT'&&!line.originalSettlementLineId&&line.sourceId===sourceKey(original)),
   409,'C04_SOURCE','固定保底明细不属于本期或来源已变化');
  if(correction)await validateAdjustment(tx,row,line,original);
  const {agreement,calculation,facts,digest}=original;
  const {periodStart,periodEnd}=monthPeriod(facts.month);
  ensure(+row.periodStart===+periodStart&&+row.periodEnd===+periodEnd&&calculation.completeMonth&&
   (correction||calculation.payableFen===line.payableAmount)&&canonicalHash({agreement,calculation,facts})===digest,
   409,'C04_DIGEST','月结原始数据与账期或金额不一致');
  const current=await fixedRentPreview(tx,row.ownerId,{agreementVersionId:agreement.agreementVersionId,vehicleId:agreement.vehicleId,...facts});
  ensure(monthSnapshot(current)===monthSnapshot(original),409,'C04_PREVIEW_CHANGED','供车依据变化，请退回后重新编制');
  ensure(canonicalHash(line.sourceSnapshot.parties)===canonicalHash(await monthlyParties(tx,current)),
   409,'C04_PARTIES','合作归档中签署主体发生变化，请核查原件');
  const evidence=await checkedEvidence(tx,row.ownerId,line.evidenceFileIds);
  ensure(canonicalHash(evidence)===canonicalHash(line.sourceSnapshot.evidence),409,'SETTLEMENT_EVIDENCE_CHANGED','原始供车凭证已变化');
 }
 if(!beforeProof)await validateConfirmation(tx,row,lines);
 return true;
}
export async function confirmRent(tx:any,actor:RevenueActor,id:string,raw:unknown){
 const input=confirmInput.parse(raw);
 return withStatement(tx,actor,id,'confirm',input,async(row,lines)=>{
  await validateMonthlyStatement(tx,row,lines,true);
  return registerConfirmation(tx,actor,row,lines,input);
 });
}
export async function discardRent(tx:any,actor:RevenueActor,id:string,raw:unknown){
 const input=discardInput.parse(raw);
 return withStatement(tx,actor,id,'discard',input,async(row)=>{
  ensure(row.status==='DRAFT',409,'SETTLEMENT_IMMUTABLE','仅未提交草稿允许撤回');
  const result=await tx.partnerSettlement.update({where:{id},data:{status:'REJECTED',revision:{increment:1},reviewReason:input.reason}});
  await audit(tx,actor.id,'PARTNER_C04_DISCARD','partner-settlements',id,{reason:input.reason});
  return result;
 });
}
