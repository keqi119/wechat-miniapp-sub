import {ensure} from '../common/errors';
import {initialDeliveryAvailable,supplyWindow,type CoverageProof} from './model-supply';
import type {StockReview} from './stock-diagnosis';
import {holdLuxuryFirstVehicle} from '../luxury/holds';
import {validTermMonths} from '../service-calendar/rules';
import {applicationCooperationEligible} from '../vehicles/application-eligibility';
import {requireVehicleUnrestricted} from '../vehicles/operational-restrictions';
import {snapshotProduct} from '../products/snapshot';
import {plannedMonthlyPeriod,dateSpan} from '../partners/luxury-authority';
import {readLuxuryAgreementSnapshot} from '../partners/simple-agreements';
import {leaseRange} from '../orders/business-gates';
import {newOrderContractMode} from '../offline-documents/mode';
import {canonicalHash} from '../customers/types';
import {assertMainCarVehicle,MainCarSnapshot,isSegmentedMainCar} from './policy';

export function readMainCarStockVehicle(tx:any,vehicleId:string){
 return tx.vehicle.findUnique({where:{id:vehicleId},include:{luxurySupply:{select:{excluded:true}},conditionAssessment:true,modelDefinition:{select:{id:true,brand:true,name:true,modelYear:true}}}});
}

export async function requireMainCarStockPlan(tx:any,vehicleId:string,productVersionId:string,subscriptionPlanId?:string){
 const plan=await tx.subscriptionPlan.findFirst({where:{vehicleId,productVersionId,active:true,listing:{status:'PUBLISHED',visible:true},...(subscriptionPlanId!==undefined?{id:subscriptionPlanId}:{})}});
 ensure(plan,409,'PLAN_UNAVAILABLE','须选择该实车已发布的主驾商品');
 return plan;
}

export async function checkMainCarStockPlan(tx:any,planId:string,productHash:string){
 const {listingId,listingRevision,sourceHash,...product}=await snapshotProduct(tx,planId);
 ensure(canonicalHash(product)===productHash,409,'MAINCAR_PRODUCT_CHANGED','已发布商品与主驾产品版本不一致');
 return {listingId,listingRevision,sourceHash};
}

export async function requireMainCarStockAgreement(tx:any,vehicleId:string,startDay:string,months:number,segmented:boolean,monthly=false,now=new Date()){
 const start=new Date(startDay+'T00:00:00+08:00');
 // Legacy ESIGN eligibility intentionally skips cooperation preflight. Main-car always needs a real source.
 const mode=newOrderContractMode();
 if(!segmented&&mode==='ELECTRONIC'){
  await requireVehicleUnrestricted(tx,vehicleId,'ALLOCATION');
  ensure(validTermMonths(months),409,'PRODUCT_UNAVAILABLE','产品租期无效');
 }
 const eligible=segmented||mode!=='OFFLINE'
  ? !!await readLuxuryAgreementSnapshot(tx,vehicleId,leaseRange(startDay,months),monthly?(months===1?supplyWindow(startDay,now):dateSpan(plannedMonthlyPeriod(startDay,months))):undefined)
  : await applicationCooperationEligible(tx,vehicleId,months,start);
 ensure(eligible,409,'VEHICLE_UNAVAILABLE','缺少覆盖实际租期的合作授权');
}

export async function eligibleMainCarStock(tx:any,snapshot:MainCarSnapshot,vehicleId:string,startDay:string,selection?:{vehicleRevision:number;subscriptionPlanId:string},requestedMonths?:number,now=new Date(),proof?:CoverageProof,findings?:StockReview){
 const vehicle=await readMainCarStockVehicle(tx,vehicleId);
 assertMainCarVehicle(snapshot,vehicle,snapshot.stockMode!=='MODEL');
 ensure(!vehicle.luxurySupply?.excluded,409,'LUXURY_SUPPLY_EXCLUDED','该车已暂停参与新的豪车履约，请更换车源');
 if(selection)ensure(vehicle.revision===selection.vehicleRevision,409,'REVISION_CONFLICT','车辆版本已变化');
 ensure(vehicle.status==='PUBLISHED'&&vehicle.catalogPublished&&!vehicle.holdId&&!vehicle.reservedOrderId,409,'VEHICLE_UNAVAILABLE','首车当前不可预留');
 await requireVehicleUnrestricted(tx,vehicle.id,'ALLOCATION');
 const plan=await requireMainCarStockPlan(tx,vehicleId,snapshot.productVersionId,selection?.subscriptionPlanId);
 const listing=await checkMainCarStockPlan(tx,plan.id,snapshot.productHash);
 const segmented=isSegmentedMainCar(snapshot),months=segmented?requestedMonths??1:snapshot.months;
 ensure(Number.isInteger(months)&&months>=1&&months<=snapshot.months,409,'MAINCAR_SEGMENT_MONTHS_REQUIRED','本次启用月数超出已核定时长');
 const monthly=!!(snapshot.billingPolicy||snapshot.termMonthlyFees);
 await requireMainCarStockAgreement(tx,vehicle.id,startDay,months,segmented,monthly,now);
 if(segmented&&requestedMonths!==undefined){
  const window=monthly?supplyWindow(startDay,now):{
   startsAt:new Date(startDay+'T00:00:00+08:00'),
   endsAt:new Date(+new Date(leaseRange(startDay,months).endDate+'T00:00:00+08:00')+86400000),
  };
  ensure(await initialDeliveryAvailable(tx,snapshot,window,vehicle.id,undefined,now,proof,findings),409,'VEHICLE_UNAVAILABLE','所选日期暂无符合条件的可用档期或交付安排，请选择其他日期。');
 }
 return {vehicle,plan,...listing};
}
export const claimMainCarHold=holdLuxuryFirstVehicle;
