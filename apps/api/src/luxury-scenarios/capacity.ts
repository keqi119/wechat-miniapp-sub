import {ensure} from '../common/errors';
import {sceneSigningKind} from './scene-template';
import {canonicalHash} from '../customers/types';
import {assertMainCarVehicle,type MainCarSnapshot} from '../luxury-maincar/policy';
import {buildElectronicLessorSnapshot} from '../electronic-documents/initial-terms';
import {requireVehicleUnrestricted} from '../vehicles/operational-restrictions';
import {snapshotProduct} from '../products/snapshot';
import {shanghaiDay} from '../usage/rules';
import type {ReturnDisposition} from './pricing-types';
import {customerInsuredWindow} from '../insurance/delivery-coverage';
import {sceneModelLinks} from './model-stock';
import {requireSceneVehicleWindow} from './inventory';

export function vehicleIdentification(v:any){return `${v.title}；VIN：${v.vin||'未登记'}；车牌：${v.plateNumber||'未登记'}；车况：${v.conditionDisclosure||'未披露'}`;}
type Role='OUTBOUND'|'RETURN';
interface CapacityInput{
 sceneVehicleId:string;returnVehicleId?:string;startAt:Date;endAt:Date;serviceEndAt:Date;
 disposition:ReturnDisposition;scene:MainCarSnapshot;main:MainCarSnapshot;assignment:any;
 allowModelStock?:boolean;
}
type Hold={id:string;scenarioId:string;changeId:string;quoteId:string;capacityRole:Role;vehicleId:string;expiresAt:Date|null};
export async function lockedCapacity(tx:any,booking:any,change:any,input:CapacityInput){
 ensure((input.disposition==='RESTORE_MAINCAR')===!!input.returnVehicleId&&input.sceneVehicleId!==input.returnVehicleId,409,'SCENE_CAPACITY_REQUIRED','须按终局选择不同的实车');
 const old:Hold[]=await tx.vehicleHold.findMany({where:{scenarioId:booking.id,status:'HELD'}});
 ensure(old.every(h=>h.changeId===change.id),409,'SCENE_HOLD_CHANGED','预留来源变更');
 const roles:{role:Role;vehicleId:string}[]=[{role:'OUTBOUND',vehicleId:input.sceneVehicleId}];
 if(input.returnVehicleId)roles.push({role:'RETURN',vehicleId:input.returnVehicleId});
 const ids=[...new Set([...roles.map(r=>r.vehicleId),...old.map(h=>h.vehicleId)])].sort();
 for(const id of ids)await tx.$queryRaw`SELECT id FROM "Vehicle" WHERE id=${id} FOR UPDATE`;
 const candidates=[];
 for(const {role,vehicleId} of roles){
  const vehicle=await tx.vehicle.findUnique({where:{id:vehicleId},include:{modelDefinition:true,conditionAssessment:true,luxurySupply:{select:{excluded:true}}}});
  const offered=role==='OUTBOUND'?input.scene:input.main;
  // The promised return standard is a model/year/condition, not a particular VIN.
  assertMainCarVehicle(offered,vehicle,role==='OUTBOUND'&&!input.allowModelStock);
  const hold=old.find(h=>h.vehicleId===vehicleId);
  ensure((vehicle.holdId??null)===(hold?.id??null),409,'SCENE_VEHICLE_UNAVAILABLE','候选车已有其他预留');
  const own=role==='RETURN'&&vehicle.id===input.assignment.vehicleId&&vehicle.status==='IN_USE'&&vehicle.reservedOrderId===booking.orderId;
  if(!own){
   ensure(hold||!vehicle.luxurySupply?.excluded,409,'LUXURY_SUPPLY_EXCLUDED','该车已暂停参与新的豪车履约');
   ensure(vehicle.status==='PUBLISHED'&&vehicle.catalogPublished&&!vehicle.reservedOrderId&&!await tx.vehicleAssignment.count({where:{vehicleId,status:'ACTIVE'}}),409,'SCENE_VEHICLE_UNAVAILABLE','候选车须当前可分配');
   if(role==='OUTBOUND'){
    let needsPlan=true;
    if(offered.stockMode==='MODEL'){
     const link=(await sceneModelLinks(tx,offered,[vehicle])).get(vehicleId);
     ensure(link,409,'SCENE_OFFER_UNAVAILABLE','该车的定价、车源或车型资格已变化');
     needsPlan=link==='ACTIVE'||!input.allowModelStock;
     ensure(await customerInsuredWindow(tx,vehicleId,input.startAt,input.endAt),409,'SCENE_INSURANCE_UNAVAILABLE','保险或披露材料未覆盖本次换用期间');
    }
    if(needsPlan){
     const plan=await tx.subscriptionPlan.findFirst({where:{vehicleId,productVersionId:offered.productVersionId,active:true,listing:{visible:true,status:'PUBLISHED'}}});
     ensure(plan,409,'SCENE_OFFER_UNAVAILABLE','候选车缺少对应商品');
     const {listingId,listingRevision,sourceHash,...product}=await snapshotProduct(tx,plan.id);
     ensure(canonicalHash(product)===offered.productHash,409,'SCENE_OFFER_UNAVAILABLE','候选车商品发生变化');
    }
   }
  }
  await requireVehicleUnrestricted(tx,vehicleId,'ALLOCATION');
  const start=role==='OUTBOUND'?input.startAt:input.endAt,end=role==='OUTBOUND'?input.endAt:input.serviceEndAt;
  if(!own)await requireSceneVehicleWindow(tx,vehicleId,start,end,hold?[hold.id]:[]);
  const lessorSnapshot=await buildElectronicLessorSnapshot(tx,vehicleId,{startDate:shanghaiDay(start),endDate:shanghaiDay(new Date(+end-1))},sceneSigningKind(input.main),{startsAt:start,endsAt:end});
  candidates.push({role,vehicleId,vin:vehicle.vin as string,modelDefinitionId:vehicle.modelDefinitionId as string,modelYear:vehicle.modelDefinition.modelYear as number,ownerId:lessorSnapshot.ownerId,agreementId:lessorSnapshot.agreementId,agreementVersionId:lessorSnapshot.agreementVersionId,agreementHash:lessorSnapshot.agreementHash,lessorSnapshot,vehicleIdentification:vehicleIdentification(vehicle)});
 }
 return {old,candidates};
}
export type ScenarioCapacity=Awaited<ReturnType<typeof lockedCapacity>>;
export async function releaseSceneHold(tx:any,hold:Hold){
 const detached=await tx.vehicle.updateMany({where:{id:hold.vehicleId,holdId:hold.id},data:{holdId:null,revision:{increment:1}}});
 ensure(detached.count===1,409,'SCENE_HOLD_CHANGED','原候选预留已变化');
 const released=await tx.vehicleHold.updateMany({where:{id:hold.id,kind:'LUXURY_SCENE',scenarioId:hold.scenarioId,changeId:hold.changeId,quoteId:hold.quoteId,status:'HELD'},data:{status:'RELEASED',releasedAt:new Date()}});
 ensure(released.count===1,409,'SCENE_HOLD_CHANGED','原预留来源已变化');
}
/** Caller holds Order, Booking, and the sorted union of old and new vehicle row locks. */
export async function bindCapacity(tx:any,booking:any,changeId:string,quoteId:string,expiresAt:Date|null,capacity:ScenarioCapacity){
 for(const h of capacity.old){
  if(h.quoteId===quoteId&&capacity.candidates.some(c=>c.role===h.capacityRole&&c.vehicleId===h.vehicleId)){
   await tx.vehicleHold.update({where:{id:h.id},data:{expiresAt}});continue;
  }
  await releaseSceneHold(tx,h);
 }
 for(const c of capacity.candidates){
  if(capacity.old.some(h=>h.quoteId===quoteId&&h.capacityRole===c.role&&h.vehicleId===c.vehicleId))continue;
  const h=await tx.vehicleHold.create({data:{kind:'LUXURY_SCENE',scenarioId:booking.id,orderId:booking.orderId,capacityRole:c.role,vehicleId:c.vehicleId,changeId,quoteId,expiresAt}});
  const claimed=await tx.vehicle.updateMany({where:{id:c.vehicleId,holdId:null},data:{holdId:h.id,revision:{increment:1}}});
  ensure(claimed.count===1,409,'SCENE_VEHICLE_UNAVAILABLE','车辆已被预留');
 }
}
