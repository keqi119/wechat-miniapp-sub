import type {Prisma} from '@prisma/client';
import {z} from 'zod';
import {audit} from '../common/data';
import {ensure} from '../common/errors';
import {canonicalHash} from '../customers/types';
import {distanceSource} from '../luxury-scenarios/source-readiness';
import {insuredWindowVersions} from '../insurance/delivery-coverage';
import {vehiclePolicyDisclosure} from './allocation-disclosure';
import type {StockVehicle} from './candidates';
import {readBlindBoxWindowStock} from './stock';
import {readDesignationSource} from './designated-preview';
import {assertOfferHolds,verifiedOffer} from './designation-offer-state';
import {verifyRequestOffer} from './designation-requests';

type Tx=Prisma.TransactionClient;
type Owner={customerId:string;appId:string};
type Scope={orderId:string;designationId:string;offerId:string};
const resource='luxury-blind-box-designation-offers';
export const fingerprintInput=z.string().regex(/^[a-f0-9]{64}$/);
export const confirmationInput=z.object({acknowledged:z.literal(true),reviewedQuote:z.literal(true),fingerprint:fingerprintInput}).strict();

function unchanged(ok:unknown):asserts ok{
 ensure(ok,409,'BLIND_BOX_DESIGNATION_DISCLOSURE_CHANGED','车源、资料或费用已变化，请重新核对本次换车');
}
export function checkReservedStock(expected:StockVehicle,rows:StockVehicle[]){
 unchanged(rows.length===1&&canonicalHash(rows[0])===canonicalHash(expected));
}
type PolicyManifest={fingerprint:string;manifest:{policies:{files:{id:string;sha256:string}[]}[]}};
export function documentedPolicy(d:PolicyManifest,fingerprint:string,id:string){
 unchanged(d.fingerprint===fingerprint);
 const file=d.manifest.policies.flatMap(p=>p.files).find(f=>f.id===id);
 ensure(file,404,'NOT_FOUND','未找到本车保险资料');
 return file;
}

// Check all source records in the same snapshot. A return capacity hold never discloses a future draw.
export async function readDesignationDisclosure(tx:Tx,scope:Scope,owner:Owner|null,now:Date){
 const {orderId,designationId,offerId}=scope;
 const row=await tx.luxuryBlindBoxDesignationOffer.findFirst({where:{id:offerId,orderId,designationId,
  ...(owner?{customerId:owner.customerId,designation:{appId:owner.appId,customerId:owner.customerId}}:{})},include:{designation:true,holds:true}});
 ensure(row,404,'NOT_FOUND','未找到该订单的车辆预留');
 const request=row.designation;
 ensure(row.status==='HELD'&&row.expiresAt>now&&request.status==='REQUESTED',409,'BLIND_BOX_DESIGNATION_CLOSED','本次预留已结束，请刷新申请');
 const d=verifyRequestOffer(request,row),s=verifiedOffer(row);
 const current=await readDesignationSource(tx,orderId,s.custodyId,row.startsAt,now);
 unchanged(current.customerId===s.customerId&&current.contractId===s.contractId&&current.segmentId===s.segmentId&&s.segmentId===d.segmentId&&
  s.packageHash===d.packageHash&&current.packageHash===s.packageHash&&current.ownerId===s.ownerId&&current.vehicleId===s.vehicleId&&
  current.assignmentId===s.assignmentId&&current.deliveryHandoverId===s.deliveryHandoverId&&current.rotationDeadline>=row.startsAt&&
  +current.segmentEndAt===s.quote.terms.segmentEndAt&&row.endsAt<=current.segmentEndAt&&
  current.designatedScope.some(m=>m.modelId===d.modelId&&m.year===d.year&&m.label===d.label)&&
  d.modelId===s.target.modelId&&d.label===s.target.label&&d.year===s.target.year);
 const evidence=await distanceSource(tx,s.evidence.id,row.createdBy);
 unchanged(evidence.sha256===s.evidence.sha256);
 for(const leg of assertOfferHolds(row,row.holds)){
  const {stock,holdId}=leg;
  const vehicles=leg.role==='OUTBOUND'?[{key:d.modelId,label:d.label,years:[{modelId:d.modelId,year:d.year}]}]:current.scope;
  const held=await tx.vehicle.findFirst({where:{id:stock.id,holdId},select:{id:true}});
  unchanged(held);
  const cars=await readBlindBoxWindowStock(tx,{scope:vehicles,startsAt:new Date(leg.startsAt),endsAt:new Date(leg.endsAt)},now,
   {requireInsurance:true,vehicleId:stock.id,ownHold:{id:holdId,vehicleId:stock.id}});
  checkReservedStock(stock,cars);
 }
 const car=await tx.vehicle.findUniqueOrThrow({where:{id:s.target.vehicleId},select:{id:true,vin:true,plateNumber:true,conditionDisclosure:true}});
 const versions=await insuredWindowVersions(tx,car.id,row.startsAt,row.endsAt);
 ensure(versions?.length&&car.vin?.trim()&&car.plateNumber?.trim()&&car.conditionDisclosure?.trim(),409,
  'BLIND_BOX_DISCLOSURE_MISSING','请运营补齐本车车况、车牌及完整用车期间保单');
 const policies=await vehiclePolicyDisclosure(tx,car,versions);
 const {transportFen,totalFen,terms}=s.quote;
 const manifest={orderId,designationId,offerId,offerHash:row.sourceHash,offerRevision:row.revision,
  model:d.label,year:d.year,vin:car.vin,plate:car.plateNumber,condition:car.conditionDisclosure,lessorName:s.target.lessorName,
  policies,requiresB03:s.target.requiresB03,returnKind:s.returnPlan.kind,
  ...(s.returnDocument&&s.returnPlan.kind!=='END_SEGMENT'?{returnWindow:{code:s.returnDocument,
   startsAt:s.returnPlan.startsAt,endsAt:s.returnPlan.endsAt}}:{}),
  scope:'本次披露适用于指定换用车辆及所列期间。'+(s.target.requiresB03?
   '本车由另一出租方提供，仅为本次签约和交接向实际出租方提供姓名、联系方式、签约身份及用车信息。签署前请核对实际出租方文件。':''),
  days:d.days,startsAt:d.startsAt,endsAt:d.endsAt,expiresAt:s.expiresAt,outboundLocation:d.outboundLocation,returnLocation:d.returnLocation,
  region:terms.region,distanceMeters:terms.distanceMeters,transportFen,dailyFen:d.dailyFen,designatedFeeFen:d.designatedFeeFen,
  serviceFeeFen:d.serviceFeeFen,totalFen,canPay:false as const};
 const fingerprint=canonicalHash(manifest);
 const where={actorType:'CUSTOMER',actorId:row.customerId,resourceType:resource,resourceId:offerId,
  action:'BLIND_BOX_DESIGNATION_PRESENTED',data:{path:['fingerprint'],equals:fingerprint}};
 const presentation=await tx.auditLog.findFirst({where,orderBy:{createdAt:'asc'}});
 const receipt=await tx.luxuryBlindBoxDesignationReceipt.findUnique({where:{offerId_fingerprint:{offerId,fingerprint}}});
 if(receipt)unchanged(receipt.customerId===row.customerId&&receipt.appId===request.appId&&receipt.offerHash===row.sourceHash&&
  receipt.offerRevision===row.revision&&receipt.orderId===orderId&&canonicalHash(receipt.manifest)===fingerprint&&
  receipt.presentationId===presentation?.id&&receipt.receivedAt<row.expiresAt);
 return {row,current,source:s,manifest,fingerprint,presentation,receipt};
}

export async function showDesignation(tx:Tx,scope:Scope,owner:Owner|null){
 const {manifest,fingerprint,receipt,presentation}=await readDesignationDisclosure(tx,scope,owner,new Date());
 const shown=presentation??(owner?await audit(tx,owner.customerId,'BLIND_BOX_DESIGNATION_PRESENTED',resource,scope.offerId,
  {fingerprint,manifest},'CUSTOMER'):null);
 return {...manifest,fingerprint,presentedAt:shown?.createdAt.toISOString()??null,receiptAt:receipt?.receivedAt.toISOString()??null,
  checkedAt:new Date().toISOString()};
}

export async function acknowledgeDesignation(tx:Tx,scope:Scope,owner:Owner,raw:unknown){
 const {fingerprint}=confirmationInput.parse(raw);
 const d=await readDesignationDisclosure(tx,scope,owner,new Date());
 unchanged(fingerprint===d.fingerprint);
 if(d.receipt)return {receiptAt:d.receipt.receivedAt.toISOString(),fingerprint};
 ensure(d.presentation,409,'BLIND_BOX_DESIGNATION_NOT_SHOWN','请先查看本次实车、保险资料与费用明细');
 const receivedAt=new Date();
 ensure(receivedAt<d.row.expiresAt,409,'BLIND_BOX_DESIGNATION_CLOSED','本次预留已结束，请刷新申请');
 const saved=await tx.luxuryBlindBoxDesignationReceipt.create({data:{...owner,offerId:scope.offerId,orderId:scope.orderId,
  offerHash:d.row.sourceHash,offerRevision:d.row.revision,manifest:d.manifest as Prisma.InputJsonValue,fingerprint,
  presentationId:d.presentation.id,receivedAt}});
 await audit(tx,owner.customerId,'BLIND_BOX_DESIGNATION_RECEIVED',resource,scope.offerId,
  {receiptId:saved.id,fingerprint,presentationId:d.presentation.id,reviewedQuote:true,acknowledged:true},'CUSTOMER');
 return {receiptAt:saved.receivedAt.toISOString(),fingerprint};
}
