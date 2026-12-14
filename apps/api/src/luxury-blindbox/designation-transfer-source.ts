import type {Prisma,Vehicle} from '@prisma/client';
import {ensure} from '../common/errors';
import {canonicalHash} from '../customers/types';
import {insuredWindowVersions} from '../insurance/delivery-coverage';
import {requireVehicleUnrestricted} from '../vehicles/operational-restrictions';
import {vehiclePolicyDisclosure} from './allocation-disclosure';
import {checkReservedStock} from './designation-disclosure';
import {lockOfferVehicles} from './designation-offer-release';
import {assertOfferHolds} from './designation-offer-state';
import {readTransferFacts,type TransferFacts,vehicleFor} from './designation-transfer-facts';
import {checkTransferWindow,validTransfer,type Leg} from './designation-transfer-policy';
import {flexRule} from './flex-policy';
import {requireSignedDraw} from './r4-contract';
import {readBlindBoxWindowStock} from './stock';

type Tx=Prisma.TransactionClient;
export async function transferSource(tx:Tx,orderId:string,designationId:string,now:Date){
 const s=await readTransferFacts(tx,orderId,designationId,now),{v,original}=s;
 const {d,f}=v;
 const custody=await tx.luxuryBlindBoxCustody.findFirst({where:{id:d.custodyId,orderId,customerId:d.customerId,
  contractId:d.contractId,assignmentId:f.prior.assignmentId,vehicleId:f.prior.vehicleId,deliveryHandoverId:f.prior.handoverId,
  vin:f.prior.vin,segmentReservationId:original.segmentId}});
 validTransfer(custody&&+custody.deliveredAt===Date.parse(f.prior.deliveredAt)&&(f.ruleVersionId===flexRule?
   +custody.segmentEndAt>=original.quote.terms.segmentEndAt&&Date.parse(f.segmentEndAt)===original.quote.terms.segmentEndAt:
   +custody.segmentEndAt===original.quote.terms.segmentEndAt)&&
  (s.active.length?custody.returnHandoverId===s.active[0].handoverId&&custody.receiptEventId===s.originalReceipt&&
   custody.returnKind==='EXCHANGE_RETURN':!custody.returnHandoverId&&!custody.returnedAt));
 return {...s,custody};
}

export async function lockedTransferVehicle(tx:Tx,s:TransferFacts,leg:Leg,at:Date,km:number,now:Date){
 const {v,active,original}=s,{checkout,f,d}=v,{orderId}=d;
 const prior=leg==='ORIGINAL_RETURN'?null:active[leg==='DESIGNATED_DELIVERY'?0:1]?.handover.actualAt;
 validTransfer(checkout.confirmedAt&&d.status==='CONFIRMED');
 checkTransferWindow({leg,actualAt:at,startsAt:d.startsAt,endsAt:d.endsAt,now,paidAt:checkout.confirmedAt,priorAt:prior??null});
 const order=await tx.order.findUniqueOrThrow({where:{id:orderId}});
 const car=vehicleFor(v,leg);
 validTransfer(order.customerId===d.customerId&&order.originAppId===d.appId&&order.contractMode==='ELECTRONIC');
 await lockOfferVehicles(tx,[car.id]);
 const vehicle=await tx.vehicle.findUniqueOrThrow({where:{id:car.id}});
 validTransfer(car.vin&&vehicle.vin?.trim().toUpperCase()===car.vin.trim().toUpperCase());
 ensure(km>=vehicle.mileageKm,409,'MILEAGE_REGRESSION','本次里程低于该车已确认的里程，请核对仪表');
 // A physical receipt cannot be conditional on remaining insurance, refund or sellable stock.
 if(leg!=='DESIGNATED_DELIVERY'){
  const assignmentId=leg==='ORIGINAL_RETURN'?f.prior.assignmentId:active[1]?.handover.assignmentId;
  validTransfer(assignmentId&&order.currentAssignmentId===assignmentId&&order.vehicleId===car.id&&
   vehicle.status==='IN_USE'&&vehicle.reservedOrderId===orderId);
  const assignment=await tx.vehicleAssignment.findFirst({where:{id:assignmentId,vehicleId:car.id,customerId:d.customerId,
   orderId,status:'ACTIVE',endAt:null,returnHandoverId:null}});
  validTransfer(assignment&&assignment.startAt<=at&&assignment.startReadingKm<=km);
  if(leg==='ORIGINAL_RETURN')ensure(v.stage==='BOOKED',409,'BLIND_BOX_TRANSFER_PENDING','换车取消申请尚待处理，请先核对客户意愿和实际交接安排');
  return {vehicle,assignment,hold:null} as const;
 }
 const signed=await requireSignedDraw(tx,orderId);
 validTransfer((signed.ruleVersionId!==flexRule||f.ruleVersionId===flexRule)&&signed.contractId===d.contractId&&signed.customerId===d.customerId&&signed.packageHash===original.packageHash&&
  order.status==='ACTIVE'&&!order.currentAssignmentId&&order.vehicleId===f.prior.vehicleId);
 const out=await verifyOutboundVehicle(tx,s,vehicle,at,now);
 return {vehicle,assignment:null,hold:out} as const;
}

// The renewal preview and the physical handover must check exactly the same
// paid offer, reserved stock and disclosure. A preview acquires no new hold.
export async function verifyOutboundVehicle(tx:Tx,s:TransferFacts,vehicle:Vehicle,at:Date,now:Date){
 const {v}=s,{checkout,offer,f,d,p,bill}=v;
 validTransfer(f.manifest.vin&&vehicle.vin?.trim().toUpperCase()===f.manifest.vin.trim().toUpperCase());
 ensure(v.stage==='BOOKED'&&!v.cash.hasConflict&&!v.cash.reserved&&!p.reconciliationRequired&&bill.status==='PAID'&&
  bill.paidAmount===checkout.amountFen&&p.amount===bill.paidAmount,409,'BLIND_BOX_TRANSFER_PAYMENT','指定换车预付款或退款待核对，请先核实本次到账');
 const holds=await tx.vehicleHold.findMany({where:{designationOfferId:offer.id}});
 const [out]=assertOfferHolds(offer,holds);
 const stock=out.stock;
 ensure(vehicle.holdId===out.holdId&&stock.id===vehicle.id&&vehicle.plateNumber===f.manifest.plate&&
  vehicle.conditionDisclosure===f.manifest.condition,409,'BLIND_BOX_TRANSFER_CAR','指定车、当前车牌或车况有变化，请先核对原披露资料');
 await requireVehicleUnrestricted(tx,vehicle.id,'DELIVERY');
 const cars=await readBlindBoxWindowStock(tx,{startsAt:at,endsAt:d.endsAt,
  scope:[{key:d.modelId,label:v.request.label,years:[{modelId:d.modelId,year:v.request.year}]}]},now,
  {ownHold:{id:out.holdId,vehicleId:vehicle.id},vehicleId:vehicle.id,requireInsurance:true});
 checkReservedStock(stock,cars);
 const versions=await insuredWindowVersions(tx,vehicle.id,d.startsAt,d.endsAt);
 ensure(versions?.length&&canonicalHash(await vehiclePolicyDisclosure(tx,vehicle,versions))===canonicalHash(f.manifest.policies),
  409,'BLIND_BOX_TRANSFER_INSURANCE','实际保险材料与先前披露有变化，请先核对保单');
 return out;
}
