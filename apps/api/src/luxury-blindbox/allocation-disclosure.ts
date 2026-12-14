import type {Prisma} from '@prisma/client';
import {audit} from '../common/data';
import {ensure} from '../common/errors';
import {canonicalHash} from '../customers/types';
import {insuredWindowVersions,singleVehicleDisclosureFiles} from '../insurance/delivery-coverage';
import {lockOrder} from '../offline-documents/readiness';
import {requireSignedDraw} from './r4-contract';
import type {DrawCandidateSnapshot} from './draw';
import {drawRules} from './draw-release';

type Tx=Prisma.TransactionClient;
type Owner={customerId:string;appId:string};
const resource='luxury-blind-box-allocations';
export async function allocationDisclosure(tx:Tx,id:string,owner:Owner){
 const row=await tx.luxuryBlindBoxAllocation.findFirst({where:{id,customerId:owner.customerId,appId:owner.appId,ruleVersionId:{in:[...drawRules]},status:{in:['DRAWN','CONFIRMED']}},
  include:{draws:{orderBy:{revision:'desc'},take:1}}});
 ensure(row,404,'NOT_FOUND','本人当前配车单不存在');
 const signed=await requireSignedDraw(tx,row.orderId),draw=row.draws[0];
 ensure(draw&&signed.ruleVersionId===row.ruleVersionId&&signed.customerId===row.customerId&&signed.contractId===row.contractId&&draw.vehicleId===row.currentVehicleId,409,'BLIND_BOX_DISCLOSURE_CHANGED','配车单已更新，请刷新');
 const snapshot=draw.candidateSnapshot as unknown as DrawCandidateSnapshot;
 const car=snapshot.items.find(i=>i.key===draw.modelKey)?.vehicles.find(v=>v.vehicleId===draw.vehicleId);
 const vehicle=await tx.vehicle.findUniqueOrThrow({where:{id:draw.vehicleId}});
 const versions=await insuredWindowVersions(tx,vehicle.id,row.startsAt,row.endsAt);
 ensure(versions?.length&&car&&vehicle.conditionDisclosure?.trim()&&vehicle.plateNumber,409,'BLIND_BOX_DISCLOSURE_MISSING','请运营补齐本车车况、车牌及完整用车期间保单');
 const shown=await vehiclePolicyDisclosure(tx,vehicle,versions);
 const scope='本次车辆和保险条件适用于本配车单；客户确认收到所列材料。'+
  '如实际出租方与原出租方不同，仅在本次配车、签署及交接所需范围向所列实际出租方提供客户姓名、联系方式、签约身份及用车信息。';
 const manifest={allocationId:id,drawId:draw.id,customerId:owner.customerId,orderId:row.orderId,contractId:signed.contractId,
  vehicleId:vehicle.id,vin:vehicle.vin,plate:vehicle.plateNumber,model:vehicle.brand+' '+vehicle.model,year:draw.modelYear,
  condition:vehicle.conditionDisclosure,lessorId:car.lessorId,lessorName:car.lessorName,scope,policies:shown};
 const fingerprint=canonicalHash(manifest),where={actorType:'CUSTOMER',actorId:owner.customerId,resourceType:resource,resourceId:id,
  data:{path:['fingerprint'],equals:fingerprint}};
 const receipt=await tx.auditLog.findFirst({where:{...where,action:'BLIND_BOX_DISCLOSURE_RECEIVED'},orderBy:{createdAt:'asc'}});
 return {manifest,fingerprint,receiptAt:receipt?.createdAt.toISOString()??null,where};
}
export async function presentDisclosure(tx:Tx,id:string,owner:Owner){
 const d=await allocationDisclosure(tx,id,owner);
 if(!await tx.auditLog.findFirst({where:{...d.where,action:'BLIND_BOX_DISCLOSURE_PRESENTED'}})){
  await audit(tx,owner.customerId,'BLIND_BOX_DISCLOSURE_PRESENTED',resource,id,{fingerprint:d.fingerprint,manifest:d.manifest},'CUSTOMER');
 }
 return {...d.manifest,fingerprint:d.fingerprint,receiptAt:d.receiptAt};
}
export async function acknowledgeDisclosure(tx:Tx,id:string,owner:Owner,fingerprint:string){
 const row=await tx.luxuryBlindBoxAllocation.findFirst({where:{id,customerId:owner.customerId,appId:owner.appId},select:{orderId:true}});
 ensure(row,404,'NOT_FOUND');await lockOrder(tx,row.orderId);
 const d=await allocationDisclosure(tx,id,owner);
 ensure(d.fingerprint===fingerprint,409,'BLIND_BOX_DISCLOSURE_CHANGED','车况、出租方或保单已变化，请重新核对');
 if(d.receiptAt)return {receiptAt:d.receiptAt};
 const shown=await tx.auditLog.findFirst({where:{...d.where,action:'BLIND_BOX_DISCLOSURE_PRESENTED'},orderBy:{createdAt:'asc'}});
 ensure(shown,409,'BLIND_BOX_DISCLOSURE_REQUIRED','请先阅读本次配车的保险和车况披露');
 const receipt=await audit(tx,owner.customerId,'BLIND_BOX_DISCLOSURE_RECEIVED',resource,id,{fingerprint,displayId:shown.id,drawId:d.manifest.drawId},'CUSTOMER');
 return {receiptAt:receipt.createdAt.toISOString()};
}

export async function vehiclePolicyDisclosure(tx:Tx,vehicle:{id:string},versions:string[]){
 const policies=await tx.insurancePolicyVersion.findMany({where:{id:{in:versions}},include:{policy:true},orderBy:{id:'asc'}});
 ensure(policies.length===new Set(versions).size,409,'BLIND_BOX_DISCLOSURE_MISSING','请核对本车完整保险资料');
 const shown=[];
 for(const p of policies){
  const links=await tx.insurancePolicyFile.findMany({where:{policyId:p.policyId,fileId:{in:p.fileIds},vehicleIds:{has:vehicle.id}}});
  const files=await tx.storedFile.findMany({where:{id:{in:singleVehicleDisclosureFiles(links,vehicle.id)},purpose:'insurance'},
   select:{id:true,name:true,mimeType:true,sha256:true},orderBy:{id:'asc'}});
  ensure(files.length>0,409,'BLIND_BOX_DISCLOSURE_MISSING','请补充仅含本车资料的保单附件，供客户阅读');
  shown.push({id:p.id,insurer:p.insurerSnapshot??p.policy.insurer,number:p.policyNumberSnapshot??p.policy.policyNumber,start:p.startAt.toISOString(),end:p.endAt.toISOString(),
   coverage:p.vehicleIds.length===1?p.coverageItems:[],terms:p.vehicleIds.length===1?p.terms:'保险范围及限制详见本车专属附件',files});
 }
 return shown;
}
