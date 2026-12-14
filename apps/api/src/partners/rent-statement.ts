import type {Prisma,PartnerSettlement,PartnerSettlementLine} from '@prisma/client';
import {requirePartnerCapability} from './capabilities';
import {ensure} from '../common/errors';
import {audit} from '../common/data';
import {canonicalHash} from '../customers/types';
import {sceneClaimType,sceneDraftInput} from './rent-scene-claim';
import {sceneLine,replaySceneLine} from './rent-scene-statement';
import {additionalClaimType,additionalDraftInput} from './rent-additional-claim';
import {baseClaimType,baseDraftInput} from './rent-base-claim';
import {baseLine,replayBaseLine} from './rent-base-statement';
import {additionalLine,replayAdditionalLine} from './rent-additional-statement';
import {fresh} from './rent-statement-source';
import {statementHash} from './monthly-statement-evidence';
import {monthlyAccount,monthPeriod} from './statement-origin';
import {financeCommand,requireFinance,type RevenueActor} from './revenue-types';

type Tx=Prisma.TransactionClient;

export function createBaseDraft(tx:Tx,actor:RevenueActor,ownerId:string,raw:unknown){
 return createIncomeDraft(tx,actor,ownerId,raw,'base');
}
export function createAdditionalDraft(tx:Tx,actor:RevenueActor,ownerId:string,raw:unknown){
 return createIncomeDraft(tx,actor,ownerId,raw,'additional');
}

export function createSceneDraft(tx:Tx,actor:RevenueActor,ownerId:string,raw:unknown){
 return createIncomeDraft(tx,actor,ownerId,raw,'scene');
}

async function createIncomeDraft(tx:Tx,actor:RevenueActor,ownerId:string,raw:unknown,mode:'base'|'additional'|'scene'){
 await requireFinance(tx,actor);
 await requireFinance(tx,actor,false);
 await requirePartnerCapability(tx,actor,'partner.accounts.read');
 const input=mode==='scene'?sceneDraftInput.parse(raw):mode==='additional'?additionalDraftInput.parse(raw):baseDraftInput.parse(raw);
 const action='settlement.rent.'+mode;
 const event={base:'PARTNER_C04_BASE_DRAFT',additional:'PARTNER_C04_ADDITIONAL_DRAFT',scene:'PARTNER_C04_SCENE_DRAFT'}[mode];
 const title={base:'基础月租分成',additional:'指定和留用租金分成',scene:'主驾场景补差分成'}[mode];
 return financeCommand(tx,actor,ownerId,action,input,async()=>{
  ensure(input.revision===0,409,'REVISION_CONFLICT','新增对账单须从版本 0 开始');
  const {accountVersionId}=input,account=await monthlyAccount(tx,ownerId,accountVersionId);
  const parts=[],keys=new Set<string>();
  for(const item of input.items){
   const x='quoteId' in item?await sceneLine(tx,ownerId,item):'kind' in item?await additionalLine(tx,ownerId,item):await baseLine(tx,ownerId,item);
   ensure(!keys.has(x.line.sourceId),409,'C04_DUPLICATE','请勿从不同交接记录重复选择同一笔租金');
   keys.add(x.line.sourceId);parts.push(x);
  }
  const {period,partyKey}=parts[0];
  ensure(parts.every(p=>p.period===period&&p.partyKey===partyKey),409,'C04_PARTIES','请按相同收款月和原签约双方分别编制');
  const payableAmount=parts.reduce((n,p)=>n+p.line.payableAmount,0);
  ensure(Number.isSafeInteger(payableAmount)&&payableAmount>=0&&payableAmount<=2147483647,
   409,'C04_AMOUNT_RANGE','合计金额超过单据上限，请分车制单');
  const row=await tx.partnerSettlement.create({data:{ownerId,...monthPeriod(period),accountVersionId,...account,
   payableAmount,createdBy:actor.id,explanation:period+' '+title+' · '+parts.length+' 项'}});
  const frozen=[];
  for(const {line} of parts)frozen.push(await tx.partnerSettlementLine.create({data:{...line,settlementId:row.id}}));
  const digest=statementHash(row,frozen);
  await audit(tx,actor.id,event,'partner-settlements',row.id,{ownerId,month:period,statementHash:digest,payableAmount});
  return {id:row.id,revision:row.revision,status:row.status,payableAmount,statementHash:digest};
 });
}

export function isRentShare(type:string){
 return type===baseClaimType||type===additionalClaimType||type===sceneClaimType;
}

export async function validateRentStatement(tx:Tx,row:PartnerSettlement,lines:PartnerSettlementLine[]){
 const type=lines[0]?.sourceType;
 fresh(type&&isRentShare(type));
 let party:string|undefined;
 for(const stored of lines){
  fresh(stored.settlementId===row.id&&stored.sourceType===type&&!stored.originalSettlementLineId&&
   !stored.ruleVersionId&&!stored.ruleSnapshot);
  const {period,line,partyKey}=type===baseClaimType?await replayBaseLine(tx,row.ownerId,stored):
   type===sceneClaimType?await replaySceneLine(tx,row.ownerId,stored):
   await replayAdditionalLine(tx,row.ownerId,stored,!!row.reviewedAt&&!!row.reviewedBy&&
    ['APPROVED','PAYMENT_RECORDED','PAID','SETTLED'].includes(row.status));
  party??=partyKey;
  const {periodStart,periodEnd}=monthPeriod(period);
  const {id,settlementId,createdAt,ruleVersionId,ruleSnapshot,originalSettlementLineId,...actual}=stored;
  fresh(party===partyKey&&+periodStart===+row.periodStart&&+periodEnd===+row.periodEnd&&canonicalHash(actual)===canonicalHash(line));
 }
}
