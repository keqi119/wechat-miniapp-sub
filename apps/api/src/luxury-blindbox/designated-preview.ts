import type {Prisma} from '@prisma/client';
import {z} from 'zod';
import {ensure} from '../common/errors';
import {canonicalHash} from '../customers/types';
import {DAY_MS} from '../luxury-scenarios/pricing-types';
import {annualExpiry} from '../luxury-subscription/rules';
import type {PoolModel,StockVehicle} from './candidates';
import {assertActualDelivery,custodyClock} from './custody-facts';
import {quoteDesignatedVehicle} from './designated-price';
import {initialId} from './initial-input';
import {frozenBlindBoxSigningSource} from './initial-signing-source';
import type {BlindBoxPackageSnapshot} from './package-policy';
import {designationLimits} from './flex-designation';
import {flexRule} from './flex-policy';
import {requireSignedDraw,blindBoxR4RuleVersion} from './r4-contract';
import {blindBoxReservationStore} from './reservations-store';
import {readBlindBoxWindowStock} from './stock';
import {blindBoxSupplyWindows} from './supply-cycles';

type Tx=Prisma.TransactionClient;
const count=z.string().regex(/^(0|[1-9][0-9]{0,9})$/).transform(Number);
export const designatedOptionsQuery=z.object({
 startsAt:z.iso.datetime({offset:true}).transform(s=>new Date(s)),
 days:count.pipe(z.number().int().min(3).max(14)),
}).strict();
export const designatedPreviewQuery=designatedOptionsQuery.extend({
 modelId:initialId,availabilityHash:z.string().regex(/^[0-9a-f]{64}$/),
 region:z.enum(['INSIDE_OUTER_RING','OUTSIDE_OUTER_RING']),
 distanceMeters:count.pipe(z.number().max(2147483647)),distanceEvidenceId:initialId,
}).refine(q=>q.region==='INSIDE_OUTER_RING'||q.distanceMeters>0,{message:'请填写确认的单程运输距离'});

type Query=z.infer<typeof designatedOptionsQuery>;
type StockWindow={scope:PoolModel[];startsAt:Date;endsAt:Date};
export type DesignatedSource=Pick<BlindBoxPackageSnapshot,'designatedScope'|'scope'>&{
 orderId:string;contractId:string;customerId:string;ownerId:string;custodyId:string;vehicleId:string;
 originalModelId:string;assignmentId:string;deliveryHandoverId:string;segmentId:string;packageHash:string;
 deliveredAt:Date;segmentEndAt:Date;rotationDeadline:Date;ruleVersionId?:typeof flexRule;contractEndAt?:Date;
};

type Retention={status:string;archiveVersionId:string|null;startsAt:Date;endsAt:Date};
export function designatedDeadline(dueAt:Date,startsAt:Date,rotationStatus:string|null,retentions:Retention[]){
 ensure(rotationStatus===null||rotationStatus==='CANCELLED',409,'BLIND_BOX_DESIGNATED_ROTATION','已有正常轮换安排，请先核对轮换及交接进度');
 let deadline=dueAt;
 for(const r of retentions){
  ensure(r.status==='EFFECTIVE'&&r.archiveVersionId&&+r.startsAt===+deadline&&r.endsAt>r.startsAt&&r.endsAt<=startsAt,
   409,'BLIND_BOX_DESIGNATED_RETENTION','请先核对原车留用期间及签署安排，不能与付费指定重复计费');
  deadline=r.endsAt;
 }
 return deadline;
}

/** Only an actual, open delivery can originate a paid designation. No draw, vesting or extension is performed. */
export async function readDesignationSource(tx:Tx,orderId:string,custodyId:string,startsAt:Date,now:Date):Promise<DesignatedSource>{
 const signed=await requireSignedDraw(tx,orderId);
 const order=await tx.order.findUniqueOrThrow({where:{id:orderId}});
 const c=await tx.luxuryBlindBoxCustody.findFirst({
  where:{id:custodyId,orderId,customerId:signed.customerId,contractId:signed.contractId,returnedAt:null},
  include:{assignment:{include:{vehicle:{select:{vin:true,modelDefinitionId:true,status:true,reservedOrderId:true}}}},delivery:true,allocation:true},
 });
 ensure(c&&order.status==='ACTIVE'&&c.assignment.status==='ACTIVE'&&!c.assignment.endAt&&
  c.assignment.id===order.currentAssignmentId&&c.assignment.vehicle.vin?.trim().toUpperCase()===c.vin&&
  c.assignment.vehicle.status==='IN_USE'&&c.assignment.vehicle.reservedOrderId===orderId&&order.vehicleId===c.vehicleId&&
  c.assignment.vehicle.modelDefinitionId&&c.allocation.orderId===orderId&&c.allocation.customerId===signed.customerId&&
  c.allocation.status==='CONFIRMED'&&c.allocation.appId===signed.appId&&c.allocation.ruleVersionId===signed.ruleVersionId&&
  c.allocation.contractId===signed.contractId&&c.allocation.currentVehicleId===c.vehicleId&&
  +c.deliveredAt===+c.assignment.startAt&&c.deliveredAt>=signed.effectiveAt,
  409,'BLIND_BOX_DESIGNATED_CUSTODY','请核对本单当前在用车辆及实际交付记录');
 const segment=await blindBoxReservationStore(tx).readReservation(c.segmentReservationId);
 ensure(segment?.status==='PROMOTED'&&segment.orderId===orderId&&segment.appId===signed.appId&&segment.customerId===signed.customerId&&
  segment.ruleVersionId===signed.ruleVersionId&&segment.packageHash===signed.packageHash&&c.allocation.poolVersionId===segment.poolVersionId,
  409,'BLIND_BOX_DESIGNATED_SEGMENT','当前用车段与签约套餐不一致');
 frozenBlindBoxSigningSource(order,segment);
 const flex=signed.ruleVersionId===flexRule;
 const limits=flex?await designationLimits(tx,orderId,c.id,now):null;
 ensure(!flex||limits,409,'BLIND_BOX_DESIGNATED_SEGMENT','请先核对当前订阅月已付时长和交还安排');
 assertActualDelivery(c.delivery,c.assignment,flex?{startsAt:segment.startsAt,endsAt:c.segmentEndAt}:segment,now);
 const pkg=segment.packageSnapshot,originalModelId=c.assignment.vehicle.modelDefinitionId;
 ensure(pkg.scope.some(group=>group.key===c.allocation.currentModelKey&&group.years.some(y=>y.modelId===originalModelId))&&
  (flex||+c.segmentEndAt===Math.min(+segment.endsAt,+annualExpiry(signed.effectiveAt)))&&
  +c.rotationDueAt===+custodyClock(c.deliveredAt,c.segmentEndAt).rotationDueAt,
  409,'BLIND_BOX_DESIGNATED_SEGMENT','请核对实际交付车型、用车段和单车使用周期');
 const rotation=await tx.luxuryBlindBoxAllocation.findUnique({where:{sourceKey:'rotation:'+c.id},select:{status:true}});
 const retentions=await tx.luxuryBlindBoxRetention.findMany({where:{custodyId:c.id,status:{in:['EFFECTIVE','AWAITING_SIGNATURE','REVIEW']}},
  orderBy:{startsAt:'asc'},select:{status:true,archiveVersionId:true,startsAt:true,endsAt:true}});
 const rotationDeadline=designatedDeadline(c.rotationDueAt,startsAt,rotation?.status??null,retentions);
 return {
  orderId,contractId:signed.contractId,customerId:signed.customerId,ownerId:segment.supplySnapshot.lessorId,
  custodyId,vehicleId:c.vehicleId,originalModelId,assignmentId:c.assignmentId,deliveryHandoverId:c.deliveryHandoverId,
  segmentId:segment.id,packageHash:signed.packageHash,deliveredAt:c.deliveredAt,segmentEndAt:limits?.segmentEndAt??c.segmentEndAt,rotationDeadline,
  ...(limits?{ruleVersionId:flexRule,contractEndAt:limits.contractEndAt}:{}),
  designatedScope:pkg.designatedScope,scope:pkg.scope,
 };
}

// The return is a supply check for the next single-VIN cycle, never a preselected redraw outcome.
function pairForTarget(target:StockVehicle,returnStock:StockVehicle[],source:DesignatedSource,window?:StockWindow){
 if(!window)return {target,returnPlan:{kind:'END_SEGMENT' as const},support:[]};
 const groups=new Map(source.scope.flatMap(m=>m.years.map(y=>[y.modelId,m.key] as const)));
 const original=groups.get(source.originalModelId);
 const candidates=returnStock.filter(car=>car.id!==target.id&&groups.has(car.modelId));
 if(!candidates.length)return null;
 const preferred=candidates.filter(car=>groups.get(car.modelId)===original);
 const support=preferred.length?preferred:candidates;
 return {target,support,returnPlan:{
  kind:preferred.length?'ORIGINAL_MODEL' as const:'PACKAGE_REDRAW' as const,
  startsAt:window.startsAt.toISOString(),endsAt:window.endsAt.toISOString(),
  modelCount:new Set(support.map(car=>groups.get(car.modelId))).size,
 }};
}

export async function designatedAvailability(source:DesignatedSource,query:Query,now:Date,
 readStock:(window:StockWindow)=>Promise<StockVehicle[]>){
 const {startsAt,days}=query,endsAt=new Date(+startsAt+days*DAY_MS);
 ensure(now>=source.deliveredAt&&startsAt>=now&&startsAt<=source.rotationDeadline&&endsAt<=source.segmentEndAt,
  409,'BLIND_BOX_DESIGNATED_WINDOW','换出须在当前单车允许使用期内，3 至 14 个完整用车日须全部落在本段内');
 const scope=source.designatedScope.map(({modelId,label,year})=>({key:modelId,label,years:[{modelId,year}]}));
 const targets=scope.length?await readStock({scope,startsAt,endsAt}):[];
 const returnWindow=endsAt<source.segmentEndAt?{scope:source.scope,
  ...blindBoxSupplyWindows(source.ruleVersionId??blindBoxR4RuleVersion,{startsAt:endsAt,endsAt:source.segmentEndAt})[0]}:undefined;
 const returnStock=targets.length&&returnWindow?await readStock(returnWindow):[];
 const common={orderId:source.orderId,custodyId:source.custodyId,startsAt:startsAt.toISOString(),endsAt:endsAt.toISOString(),
  checkedAt:now.toISOString(),canPay:false,locked:false};
 const bound=source.designatedScope.flatMap(model=>{
  const feasible=targets.filter(car=>car.modelId===model.modelId&&car.id!==source.vehicleId)
   .map(target=>pairForTarget(target,returnStock,source,returnWindow)).filter(p=>p!==null);
  const pair=feasible.find(p=>p.returnPlan.kind==='ORIGINAL_MODEL')??feasible[0];
  if(!pair)return [];
  const availabilityHash=canonicalHash({source,startsAt,endsAt,model,...pair});
  return [{model,availabilityHash,...pair}];
 });
 return {common,source,window:{startsAt,days},bound,items:bound.map(({model,availabilityHash})=>({...model,availabilityHash}))};
}

export async function readDesignatedAvailability(tx:Tx,orderId:string,custodyId:string,query:Query,now:Date){
 const source=await readDesignationSource(tx,orderId,custodyId,query.startsAt,now);
 return designatedAvailability(source,query,now,w=>readBlindBoxWindowStock(tx,w,now,{requireInsurance:true}));
}

export function designatedPreview(availability:Awaited<ReturnType<typeof designatedAvailability>>,
 input:z.infer<typeof designatedPreviewQuery>,evidence:{id:string;sha256:string}){
 const {source,window,common}=availability;
 const selected=availability.bound.find(row=>row.model.modelId===input.modelId&&row.availabilityHash===input.availabilityHash);
 ensure(selected&&+input.startsAt===+window.startsAt&&input.days===window.days,409,'BLIND_BOX_DESIGNATED_STOCK_CHANGED','车型、档期或返程供给已变化，请重新核验可指定车型');
 ensure(evidence.id===input.distanceEvidenceId&&/^[a-f0-9]{64}$/.test(evidence.sha256),409,'SCENE_DISTANCE_EVIDENCE','请核对本次计费距离凭据');
 const {target,model,returnPlan}=selected;
 const quote=quoteDesignatedVehicle({
  termsSourceId:selected.availabilityHash,segmentStartAt:+source.deliveredAt,segmentEndAt:+source.segmentEndAt,
  startAt:+window.startsAt,days:window.days,region:input.region,distanceMeters:input.distanceMeters,distanceEvidenceId:evidence.id,
 });
 const kind='R4_DESIGNATED_PREVIEW';
 return {...common,kind,sourceHash:canonicalHash({kind,quote,evidence}),quote,returnPlan,
  target:{...model,vehicleId:target.id,lessorId:target.lessorId,lessorName:target.lessorName,requiresB03:target.lessorId!==source.ownerId}};
}
