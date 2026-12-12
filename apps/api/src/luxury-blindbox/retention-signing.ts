import {HttpException} from '@nestjs/common';
import {ensure} from '../common/errors';
import {audit} from '../common/data';
import {canonicalHash} from '../customers/types';
import {loadElectronicArchiveProof} from '../electronic-documents/archive';
import type {ElectronicPreparationContext} from '../electronic-documents/prepare';
import {electronicPlatformParty} from '../electronic-documents/initial-terms';
import {lockOrder} from '../offline-documents/readiness';
import {retentionTime,verifyRetentionOffer} from './retention';
import {retentionArchiveStatus} from './retention-policy';
import {cancelUnusedRotation} from './rotation-service';

const money=(fen:number)=>(fen/100).toFixed(2)+' 元';
export async function retentionSigning(tx:any,id:string,at=new Date()):Promise<ElectronicPreparationContext>{
 const offer=await tx.luxuryBlindBoxRetention.findUnique({where:{id}});
 ensure(offer?.status==='AWAITING_SIGNATURE'&&offer.customerConfirmedAt&&offer.contractId,409,'BLIND_BOX_RETENTION_CONFIRM','请先由本人核对并确认当前车辆、留用期间和报价');
 const {source:s,template,order}=await verifyRetentionOffer(tx,offer,at);
 const contract=await tx.contract.findUnique({where:{id:offer.contractId},include:{electronicTask:true}});
 const parties=order.finalPlanSnapshot.partiesSnapshot,platform=await electronicPlatformParty(tx);
 ensure(contract?.executionMode==='ELECTRONIC'&&contract.kind==='AMENDMENT'&&contract.documentHash===offer.sourceHash&&contract.orderId===offer.orderId&&
  contract.customerId===offer.customerId&&parties.some((p:any)=>p.role==='PLATFORM'&&p.partyId===platform.partyId)&&parties.some((p:any)=>p.role==='OWNER'&&p.partyId===s.ownerId),409,'BLIND_BOX_RETENTION_PARTIES','本次报价签署主体不匹配');
 const period=retentionTime(offer.startsAt)+' 至 '+retentionTime(offer.endsAt)+'（北京时间）';
 const rows=[
  ['业务类型','B类 原车付费留用'],['客户确认报价',id+' / '+offer.sourceHash],['订阅订单、B01、用车段',s.orderId+' / '+s.contractId+' / '+s.segmentId],['原套餐及签约版本',s.packageName+' / '+s.packageHash],
  ['当前车辆',s.model+' '+s.year+'款 · '+(s.plate||'未登记车牌')+' · '+s.vin],['车况及交付记录',s.deliveryId],['实际出租方及供车协议',s.ownerName+' / '+s.agreementId+' / '+s.agreementHash],
  ['本次供车同意',s.ownerName+'签署本确认单即明确同意上述实车于下列期间继续供本单客户使用。实际签署时间以电子签署凭证为准。'],['确认可用及付费期间',period],['原轮换截止',retentionTime(new Date(s.period.deadlineAt))+'（北京时间）'],['最晚段末或合同截止',retentionTime(new Date(s.period.segmentEndAt))+'（北京时间）'],
  ['驾驶资格凭证',s.qualificationId],['保证金约定和可用余额',money(s.depositFen)+' / '+money(s.availableDepositFen)],['本次计价','999 元 × 实际留用分钟 ÷ 1440，四舍五入至分。预计 '+money(s.estimatedFen)+'，还车按实结算。'],['基础订阅月费',money(s.monthlyFen)],['服务、运输及额外占用费用','本次留用服务费、运输费均为0元。本单未另定段后占用月价。'],
  ['轮换或接收安排',s.returnPlan+' · '+s.handoverLocation+' · '+retentionTime(offer.endsAt)+'（北京时间）'],['收款与退款',s.collection.payee+'收款，代收主体 '+s.collection.collectionAgent+'；'+s.collection.refundPayer+'退款，代退主体 '+s.collection.refundAgent+'；渠道 '+s.collection.channel+'；依据 '+s.collection.authorityReference],
  ['当期保单版本',s.policies.join('、')],...s.insurance.map((f:{id:string;sha256:string})=>['本车保险原件',f.id+' / SHA256 '+f.sha256]),
  ['三方确认截止',retentionTime(offer.startsAt)+'（北京时间）'],['实际交接与费用','本单不预收留用费。最终实际分钟、结算及退款均随B08与原账单追加登记。'],
 ];
 return {kind:'VEHICLE_SWAP',archiveKind:'ORDER_AMENDMENT',subjectType:'BLIND_BOX_RETENTION',subjectId:id,ownerId:s.ownerId,orderId:s.orderId,customerId:s.customerId,
  contract,revision:offer.revision,businessHash:offer.sourceHash,parties,context:{kind:'VEHICLE_SWAP',blindBoxRetention:true,orderId:s.orderId,signaturePolicy:'MANUAL_ONLY',platformSubjectId:platform.partyId,cooperationVersionId:s.agreementId,vehicleIds:[s.vehicleId]},
  scope:{sourceKind:'BLIND_BOX_RETENTION',retentionId:id,retentionSource:s},templateId:template.id,templateHash:s.template.bodyHash,
  sections:[{title:'本单原车留用约定',rows:rows.map(([label,value])=>({label,value}))}],variables:{}};
}
export async function signedRetentionProof(tx:any,offer:any,archiveVersionId:string){
 const archive=await tx.archiveVersion.findUnique({where:{id:archiveVersionId},include:{archive:true,electronicTask:true}});
 const proof=await loadElectronicArchiveProof(tx,archiveVersionId);
 const expected=(await tx.order.findUniqueOrThrow({where:{id:offer.orderId}})).finalPlanSnapshot.partiesSnapshot;
 ensure(proof&&proof.kind==='VEHICLE_SWAP'&&proof.businessHash===offer.sourceHash&&canonicalHash(offer.source)===offer.sourceHash&&
  archive?.scopeSnapshot?.sourceKind==='BLIND_BOX_RETENTION'&&archive.scopeSnapshot.retentionId===offer.id&&canonicalHash(archive.scopeSnapshot.retentionSource)===offer.sourceHash&&
  archive.archive.currentApprovedVersionId===archiveVersionId&&archive.archive.orderId===offer.orderId&&archive.archive.ownerId===offer.ownerId&&
  archive.archive.subjectType==='BLIND_BOX_RETENTION'&&archive.archive.subjectId===offer.id&&archive.templateId===offer.source.template.id&&
  archive.templateVersion===offer.source.template.version&&archive.scopeSnapshot.templateHash===offer.source.template.bodyHash&&archive.electronicTask.contractId===offer.contractId&&
  archive.electronicTask.customerId===offer.customerId&&proof.parties.length===3&&proof.parties.every(p=>p.mode==='MANUAL'&&expected.some((x:any)=>x.role===p.role&&x.partyId===p.subjectId)),
  409,'BLIND_BOX_RETENTION_ARCHIVE','本笔留用缺少对应车辆、具体期间和三方签署的归档凭证');
 return proof;
}
export async function activateRetention(tx:any,task:any){
 const offer=await tx.luxuryBlindBoxRetention.findUnique({where:{contractId:task.contractId}});
 if(!offer)return false;
 await lockOrder(tx,offer.orderId);
 const proof=await signedRetentionProof(tx,offer,task.archiveVersionId);
 if(offer.archiveVersionId===task.archiveVersionId)return true;
 ensure(offer.status==='AWAITING_SIGNATURE'&&offer.customerConfirmedAt,409,'BLIND_BOX_RETENTION_CHANGED');
 const lastSigned=new Date(Math.max(...proof.parties.map(p=>Date.parse(p.providerSignedAt))));
 let conflict=false;
 try{await verifyRetentionOffer(tx,offer,lastSigned);}
 catch(err){if(!(err instanceof HttpException))throw err;conflict=true;}
 const status=retentionArchiveStatus(lastSigned,offer.startsAt,conflict);
 if(status==='EFFECTIVE')await cancelUnusedRotation(tx,offer.orderId,offer.custodyId,new Date());
 await tx.luxuryBlindBoxRetention.update({where:{id:offer.id,revision:offer.revision},data:{status,signedAt:lastSigned,archiveVersionId:task.archiveVersionId,revision:{increment:1}}});
 await tx.contract.update({where:{id:offer.contractId},data:{status:'SIGNED',signedFileId:proof.finalFile.id}});
 await audit(tx,'electronic-provider','BLIND_BOX_RETENTION_ARCHIVED','orders',offer.orderId,{id:offer.id,status,archiveVersionId:task.archiveVersionId},'PROVIDER');
 return true;
}
