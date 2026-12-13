import {selectRecoveryInventory} from './designation-recovery-policy';
import {randomUUID} from 'node:crypto';
import {z} from 'zod';
import {ensure} from '../common/errors';
import {canonicalHash} from '../customers/types';
import {blindBoxR4RuleVersion} from './r4-documents';
import {
 buildCandidateSnapshot,disclosedGroups,selectVehicle,type CandidateSnapshot,type CandidateVehicle,type PoolModel,type RandomIndex,type StockVehicle,
} from './candidates';

export const drawRound=z.enum(['FIRST','REDRAW']);
export const drawCommand=z.object({
 round:drawRound,
 revision:z.number().int().nonnegative(),
 candidateFingerprint:z.string().regex(/^[a-f0-9]{64}$/),
 idempotencyKey:z.string().trim().min(8).max(100),
}).strict();
export type DrawCommand=z.infer<typeof drawCommand>;
export type DrawRound=z.infer<typeof drawRound>;
type OwnerScope={customerId:string;appId:string};
export type ActiveHold={vehicleId:string;holdId:string;modelKey:string|null};
export type Allocation={
 id:string;orderId:string;customerId:string;appId:string;
 poolVersionId:string;ruleVersionId:string;scope:PoolModel[];
 startsAt:Date;endsAt:Date;status:'READY'|'DRAWN'|'CONFIRMED'|'CANCELLED';revision:number;
 current:ActiveHold|null;redrawCount:number;
 recovery?:{custodyId:string;priorModelKey:string;vehicleId:string};
 rotation?:{custodyId:string;vehicleId:string;notice?:{revision:number;receivedAt:string;timely:boolean;candidateFingerprint:string}};
};
export type DrawCandidateSnapshot=CandidateSnapshot&{
 allocationId:string;poolVersionId:string;ruleVersionId:string;startsAt:string;endsAt:string;revision:number;round:DrawRound;
};
export type DrawReceipt=CandidateVehicle&{
 id:string;idempotencyKey:string;requestHash:string;round:DrawRound;pointsSpent:0|1;
 revision:number;holdId:string;candidateSnapshot:DrawCandidateSnapshot;
};

export interface DrawStore{
 lockAllocation(owner:OwnerScope,id:string):Promise<Allocation|null>;
 verifyReady(allocation:Allocation,at:Date):Promise<void>;
 findDraw(allocationId:string,idempotencyKey:string):Promise<DrawReceipt|null>;
 eligibleStock(allocation:Allocation):Promise<StockVehicle[]>;
 lockPoints(customerId:string,at:Date):Promise<number>;
 lockVehicles(allocation:Allocation):Promise<void>;
 claimHold(allocation:Allocation,vehicle:CandidateVehicle):Promise<string>;
 releaseHold(allocation:Allocation,hold:ActiveHold):Promise<void>;
 spendPoint(allocation:Allocation,drawId:string,at:Date):Promise<void>;
 persistDraw(allocation:Allocation,receipt:DrawReceipt,current:ActiveHold):Promise<void>;
 confirm(allocation:Allocation):Promise<void>;
}

async function ownAllocation(store:DrawStore,owner:OwnerScope,id:string){
 const allocation=await store.lockAllocation(owner,id);
 ensure(allocation?.customerId===owner.customerId&&allocation.appId===owner.appId,404,'NOT_FOUND','配车单不存在');
 return allocation;
}

function checkRound(allocation:Allocation,round:DrawRound){
 if(round==='FIRST'){
  ensure(allocation.status==='READY',409,'BLIND_BOX_FIRST_NOT_OPEN','当前配车单不可开盒');
  return;
 }
 ensure(allocation.status!=='CONFIRMED',409,'BLIND_BOX_ALREADY_CONFIRMED','车辆已确认，不能重抽');
 ensure(allocation.status==='DRAWN'&&allocation.current?.modelKey&&allocation.redrawCount===0,
  409,'BLIND_BOX_REDRAW_NOT_OPEN','当前配车单不可重抽，或已使用重抽机会');
}

async function snapshot(store:DrawStore,allocation:Allocation,round:DrawRound,at:Date){
 const stock=await store.eligibleStock(allocation);
 const {recovery}=allocation;
 const inventory=round==='FIRST'&&recovery?selectRecoveryInventory(allocation.scope,stock,recovery.priorModelKey,recovery.vehicleId):null;
 const exclude=allocation.rotation?.vehicleId??recovery?.vehicleId;
 const matchable=inventory?.vehicles??(exclude?stock.filter(vehicle=>vehicle.id!==exclude):stock);
 const candidates=buildCandidateSnapshot(allocation.scope,matchable,at,round==='REDRAW'?allocation.current?.modelKey??undefined:undefined);
 const source={
  allocationId:allocation.id,poolVersionId:allocation.poolVersionId,ruleVersionId:allocation.ruleVersionId,
  startsAt:allocation.startsAt.toISOString(),endsAt:allocation.endsAt.toISOString(),revision:allocation.revision,round,
  ...(recovery?{recoveryCustodyId:recovery.custodyId,mechanism:inventory?.kind??'POINTS_REDRAW',
   recoverySupplyHash:canonicalHash(candidates.items)}:{}),
  ...(allocation.rotation?{rotationCustodyId:allocation.rotation.custodyId}:{}),
 };
 return {...candidates,...source,fingerprint:canonicalHash({...source,candidates:candidates.fingerprint})};
}

export async function publicCandidates(store:DrawStore,owner:OwnerScope,id:string,round:DrawRound,at:Date){
 const allocation=await ownAllocation(store,owner,id);
 checkRound(allocation,round);
 await store.verifyReady(allocation,at);
 const fresh=await snapshot(store,allocation,round,at);
 return {allocationId:fresh.allocationId,revision:fresh.revision,round,checkedAt:fresh.checkedAt,startsAt:fresh.startsAt,endsAt:fresh.endsAt,
  ...(fresh.mechanism?{mechanism:fresh.mechanism}:{}),fingerprint:fresh.fingerprint,items:disclosedGroups(fresh)};
}

export function publicReceipt(receipt:DrawReceipt){
 const model=receipt.candidateSnapshot.items.find(item=>item.key===receipt.modelKey);
 return {
  id:receipt.id,round:receipt.round,revision:receipt.revision,modelKey:receipt.modelKey,modelLabel:model?.label??receipt.modelKey,
  modelYear:receipt.modelYear,lessorName:receipt.lessorName,pointsSpent:receipt.pointsSpent,checkedAt:receipt.candidateSnapshot.checkedAt,
 };
}

/** Run inside one serializable transaction. Lock the order, then the point account, then vehicles. */
export async function drawAllocation(store:DrawStore,owner:OwnerScope,id:string,command:DrawCommand,at:Date,randomIndex?:RandomIndex){
 const allocation=await ownAllocation(store,owner,id);
 const requestHash=canonicalHash(command);
 const previous=await store.findDraw(id,command.idempotencyKey);
 if(previous){
  ensure(previous.requestHash===requestHash,409,'IDEMPOTENCY_CONFLICT','重复提交的开盒条件发生变化');
  return publicReceipt(previous);
 }
 checkRound(allocation,command.round);
 ensure(allocation.revision===command.revision,409,'REVISION_CONFLICT','配车单已更新，请刷新后重试');
 await store.verifyReady(allocation,at);
 const redraw=command.round==='REDRAW';
 if(!redraw&&allocation.ruleVersionId===blindBoxR4RuleVersion&&allocation.rotation){
  const notice=allocation.rotation.notice;
  // Late notice does not prevent free rotation. Its timing is separate evidence for any liability review.
  ensure(notice&&notice.revision===allocation.revision&&notice.candidateFingerprint===command.candidateFingerprint&&Date.parse(notice.receivedAt)<=+at,
   409,'BLIND_BOX_ROTATION_NOTICE_REQUIRED','请先查看本次交接安排及候选车型，签收当前轮换通知后再抽取');
 }
 if(redraw){
  ensure(await store.lockPoints(allocation.customerId,at)>0,409,'LUXURY_POINTS_INSUFFICIENT','可用积分不足，重抽需要 1 积分');
 }
 await store.lockVehicles(allocation);
 const fresh=await snapshot(store,allocation,command.round,at);
 ensure(fresh.fingerprint===command.candidateFingerprint,409,'BLIND_BOX_CANDIDATES_CHANGED','候选车型或年款已变化，请刷新并重新确认');
 const selected=selectVehicle(fresh,randomIndex);
 const holdId=await store.claimHold(allocation,selected);
 const receipt:DrawReceipt={
  ...selected,id:randomUUID(),idempotencyKey:command.idempotencyKey,requestHash,round:command.round,revision:allocation.revision+1,
  pointsSpent:redraw?1:0,holdId,candidateSnapshot:fresh,
 };
 if(allocation.current&&allocation.current.holdId!==holdId)await store.releaseHold(allocation,allocation.current);
 await store.persistDraw(allocation,receipt,{vehicleId:selected.vehicleId,holdId,modelKey:selected.modelKey});
 if(redraw)await store.spendPoint(allocation,receipt.id,at);
 return publicReceipt(receipt);
}

export async function confirmAllocation(store:DrawStore,owner:OwnerScope,id:string,revision:number,at=new Date()){
 const allocation=await ownAllocation(store,owner,id);
 if(allocation.status==='CONFIRMED'&&allocation.revision===revision+1){
  return {allocationId:id,status:'CONFIRMED' as const,revision:allocation.revision};
 }
 ensure(allocation.revision===revision,409,'REVISION_CONFLICT','配车单已更新，请刷新后重试');
 ensure(allocation.status==='DRAWN'&&allocation.current,409,'BLIND_BOX_CONFIRM_NOT_OPEN','当前配车单尚未抽中可确认的车辆');
 await store.verifyReady(allocation,at);
 await store.lockVehicles(allocation);
 ensure((await store.eligibleStock(allocation)).some(vehicle=>vehicle.id===allocation.current!.vehicleId),
  409,'BLIND_BOX_CONFIRMED_STOCK_CHANGED','已抽中的车辆暂不可交付，请联系运营处理');
 await store.confirm(allocation);
 return {allocationId:id,status:'CONFIRMED' as const,revision:revision+1};
}
