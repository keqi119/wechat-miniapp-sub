import {HttpException} from '@nestjs/common';
import {ensure} from '../common/errors';
import {audit,hash} from '../common/data';
import {drawRelease} from './draw-release';
import {flexRule} from './flex-policy';
import {canonicalHash} from '../customers/types';
import {loadElectronicArchiveProof} from '../electronic-documents/archive';
import type {ElectronicPreparationContext} from '../electronic-documents/prepare';
import {electronicPlatformParty} from '../electronic-documents/initial-terms';
import {lockOrder} from '../offline-documents/readiness';
import {retentionTime,verifyRetentionOffer} from './retention';
import {retentionRoles,retentionSigners} from './retention-supply';
import {retentionArchiveStatus} from './retention-policy';
import {cancelUnusedRotation} from './rotation-service';

const money=(fen:number)=>(fen/100).toFixed(2)+' 元';
export async function retentionSigning(tx:any,id:string,at=new Date()):Promise<ElectronicPreparationContext>{
 const offer=await tx.luxuryBlindBoxRetention.findUnique({where:{id}});
 ensure(offer?.status==='AWAITING_SIGNATURE'&&offer.customerConfirmedAt&&offer.contractId,409,'BLIND_BOX_RETENTION_CONFIRM','请先由本人核对并确认当前车辆、留用期间和报价');
 const {source:s,template,order}=await verifyRetentionOffer(tx,offer,at);
 const contract=await tx.contract.findUnique({where:{id:offer.contractId},include:{electronicTask:true}});
 const base=await tx.electronicSigningTask.findUniqueOrThrow({where:{contractId:s.contractId},include:{archiveVersion:true}});
 const parties=retentionSigners(base.archiveVersion.partiesSnapshot,s),platform=await electronicPlatformParty(tx);
 ensure(base.kind==='SUBSCRIPTION'&&base.orderId===order.id&&base.customerId===offer.customerId&&
  parties.some(x=>x.role==='CUSTOMER'&&x.partyId===offer.customerId),409,'BLIND_BOX_RETENTION_PARTIES','原合同签署主体不一致');
 const cross=s.crossSupply,kind=retentionRoles(cross),ownerId=cross?.originalOwnerId??s.ownerId;
 ensure(contract?.executionMode==='ELECTRONIC'&&contract.kind==='AMENDMENT'&&contract.documentHash===offer.sourceHash&&contract.orderId===offer.orderId&&
  contract.customerId===offer.customerId&&parties.some((p:any)=>p.role==='PLATFORM'&&p.partyId===platform.partyId)&&parties.some((p:any)=>p.role==='OWNER'&&p.partyId===ownerId)&&offer.ownerId===s.ownerId,409,'BLIND_BOX_RETENTION_PARTIES','本次报价签署主体不匹配');
 const period=retentionTime(offer.startsAt)+' 至 '+retentionTime(offer.endsAt)+'（北京时间）';
 const duration='duration' in s?s.duration:null;
 const rows=[
  ['业务类型','B类 原车付费留用'],['客户确认报价',id+' / '+offer.sourceHash],['订阅订单、B01、用车段',s.orderId+' / '+s.contractId+' / '+s.segmentId],['原套餐及签约版本',s.packageName+' / '+s.packageHash],
  ...(cross?[
   ['订阅出租方',cross.originalOwnerName],['交付时配车与承接档案','B02 '+cross.allocationArchiveId+' / B03 '+cross.crossArchiveId],
   ['留用期间的供车责任','本次实际出租方 '+s.ownerName+' 依本确认单继续供应本车。订阅出租方仍负责原合同项下的供车和轮换安排。']
  ]:[]),
  ['当前车辆',s.model+' '+s.year+'款 · '+(s.plate||'未登记车牌')+' · '+s.vin],['车况及交付记录',s.deliveryId],['实际出租方及供车协议',s.ownerName+' / '+s.agreementId+' / '+s.agreementHash],
  ['本次供车同意',s.ownerName+'签署本确认单即明确同意上述实车于下列期间继续供本单客户使用。实际签署时间以电子签署凭证为准。'],['确认可用及付费期间',period],['原轮换截止',retentionTime(new Date(s.period.deadlineAt))+'（北京时间）'],['最晚段末或合同截止',retentionTime(new Date(s.period.segmentEndAt))+'（北京时间）'],
  ...(duration?[
   ['按连续使用预计，留用开始时总剩余时长',Math.floor(duration.remainingAtStartMs/86400000)+'天 '+Math.floor(duration.remainingAtStartMs%86400000/3600000)+'小时 '+Math.floor(duration.remainingAtStartMs%3600000/60000)+'分钟'],
   ['使用有效期截止',retentionTime(new Date(duration.expiresAt))+'（北京时间）'],
   ['续月与里程','先用已付时长，累计实际用车满30天继续使用前预付下一月。本次留用不重置当月里程或连续用车时长。']
  ]:[]),
  ['驾驶资格凭证',s.qualificationId],['保证金约定和可用余额',money(s.depositFen)+' / '+money(s.availableDepositFen)],['本次计价','999 元 × 实际留用分钟 ÷ 1440，四舍五入至分。预计 '+money(s.estimatedFen)+'，还车按实结算。'],['基础订阅月费',money(s.monthlyFen)],['服务、运输及额外占用费用','本次留用服务费、运输费均为0元。本单未另定段后占用月价。'],
  ['轮换或接收安排',s.returnPlan+' · '+s.handoverLocation+' · '+retentionTime(offer.endsAt)+'（北京时间）'],['收款与退款',s.collection.payee+'收款，代收主体 '+s.collection.collectionAgent+'；'+s.collection.refundPayer+'退款，代退主体 '+s.collection.refundAgent+'；渠道 '+s.collection.channel+'；依据 '+s.collection.authorityReference],
  ['当期保单版本',s.policies.join('、')],...s.insurance.map((f:{id:string;sha256:string})=>['本车保险原件',f.id+' / SHA256 '+f.sha256]),
  [cross?'四方确认截止':'三方确认截止',retentionTime(offer.startsAt)+'（北京时间）'],['实际交接与费用','本单不预收留用费。最终实际分钟、结算及退款均随B08与原账单追加登记。'],
 ];
 return {kind,archiveKind:'BLIND_BOX_RETENTION',subjectType:'BLIND_BOX_RETENTION',subjectId:id,ownerId,orderId:s.orderId,customerId:s.customerId,
  contract,revision:offer.revision,businessHash:offer.sourceHash,parties,context:{kind,blindBoxRetention:true,orderId:s.orderId,signaturePolicy:'MANUAL_ONLY',platformSubjectId:platform.partyId,cooperationVersionId:s.agreementId,vehicleIds:[s.vehicleId]},
  scope:{sourceKind:'BLIND_BOX_RETENTION',retentionId:id,retentionSource:s},templateId:template.id,templateHash:s.template.bodyHash,
  sections:[{title:'本单原车留用约定',rows:rows.map(([label,value])=>({label,value}))}],variables:{}};
}
export async function signedRetentionProof(tx:any,offer:any,archiveVersionId:string){
 const archive=await tx.archiveVersion.findUnique({where:{id:archiveVersionId},include:{archive:true,electronicTask:true}});
 const proof=await loadElectronicArchiveProof(tx,archiveVersionId);
 const plan=(await tx.order.findUniqueOrThrow({where:{id:offer.orderId}})).finalPlanSnapshot;
 const pkg=plan.blindBoxPackageSnapshot,release=drawRelease(pkg.ruleVersionId);
 const ref=pkg.documents?.designated;
 ensure(offer.source?.kind===(pkg.ruleVersionId===flexRule?'R5_RETENTION':'R4_RETENTION')&&
  pkg.snapshotHash===offer.source.packageHash&&release.matchesRef('designated',ref)&&
  ref.id===offer.source.template.id&&ref.version===offer.source.template.version&&ref.type===offer.source.template.type&&
  offer.source.template.bodyHash===hash(release.texts.designated.content),
  409,'BLIND_BOX_RETENTION_ARCHIVE','留用确认单与本单签约时的模板版本不符');
 const expected=retentionSigners(plan.partiesSnapshot,offer.source);
 const kind=retentionRoles(offer.source.crossSupply),issuer=offer.source.crossSupply?.originalOwnerId??offer.ownerId;
 ensure(proof&&proof.kind===kind&&proof.taskId===archive?.electronicTask?.id&&proof.businessHash===offer.sourceHash&&canonicalHash(offer.source)===offer.sourceHash&&
  archive?.scopeSnapshot?.sourceKind==='BLIND_BOX_RETENTION'&&archive.scopeSnapshot.retentionId===offer.id&&canonicalHash(archive.scopeSnapshot.retentionSource)===offer.sourceHash&&
  archive.archive.currentApprovedVersionId===archiveVersionId&&archive.archive.orderId===offer.orderId&&archive.archive.ownerId===issuer&&offer.ownerId===offer.source.ownerId&&
  offer.source.vehicleId===offer.vehicleId&&offer.source.custodyId===offer.custodyId&&offer.source.customerId===offer.customerId&&
  offer.source.orderId===offer.orderId&&+offer.startsAt===Date.parse(offer.source.period.startsAt)&&+offer.endsAt===Date.parse(offer.source.period.endsAt)&&
  archive.archive.kind==='BLIND_BOX_RETENTION'&&archive.archive.subjectType==='BLIND_BOX_RETENTION'&&archive.archive.subjectId===offer.id&&archive.templateId===offer.source.template.id&&
  archive.templateVersion===offer.source.template.version&&archive.scopeSnapshot.templateHash===offer.source.template.bodyHash&&archive.electronicTask.contractId===offer.contractId&&
  archive.electronicTask.customerId===offer.customerId&&proof.parties.length===expected.length&&expected.every(x=>proof.parties.some(p=>p.mode==='MANUAL'&&x.role===p.role&&x.partyId===p.subjectId)),
  409,'BLIND_BOX_RETENTION_ARCHIVE','本笔留用缺少对应车辆、具体期间或各方签署的归档凭证');
 return proof;
}
export async function activateRetention(tx:any,task:any){
 const offer=await tx.luxuryBlindBoxRetention.findUnique({where:{contractId:task.contractId}});
 if(!offer)return false;
 await lockOrder(tx,offer.orderId);
 const proof=await signedRetentionProof(tx,offer,task.archiveVersionId);
 ensure(proof.taskId===task.id&&task.kind===proof.kind,409,'BLIND_BOX_RETENTION_ARCHIVE','签署任务与留用确认单不一致');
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
