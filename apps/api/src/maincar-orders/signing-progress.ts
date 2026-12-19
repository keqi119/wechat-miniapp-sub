import {canonicalHash} from '../customers/types';
import {electronicTaskFacts} from '../electronic-documents/repository';
import {electronicHash,nextSigningAction} from '../electronic-documents/policy';
import {unsignedCancellationStatus} from '../orders/unsigned-cancellation';

function review(staff:boolean,reason:string,label='签约待核对'){
 return {phase:'EXCEPTION',label,signingStep:'REVIEW',signingReady:false,canCancel:false,reason:'',
  next:staff?'请核对原合同及签署记录':'请等待平台核对原合同',
  issue:staff?reason:'签约状态正在核对，请勿重复签署或下单'};
}

function canResume(task:any,party:any){
 const c=party.manualConsent;
 return party.status==='ISSUED'&&party.mode==='MANUAL'&&!!party.attemptedAt&&c?.taskId===task.id&&
  c.role==='CUSTOMER'&&c.actorId===task.customerId&&c.sourceSha256===task.sourceSha256&&
  c.businessHash===task.businessHash&&c.identityHash===party.identityHash&&party.manualConsentHash===canonicalHash(c);
}

// The dispatch job proves upload, not that this customer is still the next signer.
// Only project the existing signing policy. Reads must never advance a task.
function stepFor(task:any,now:Date,staff:boolean){
 const wait=(signingStep:string,label:string,next:string)=>({phase:'PENDING_SIGNATURE',label,next,signingStep,
  signingReady:signingStep==='CUSTOMER'||signingStep==='RESUME',canCancel:false});
 const action=nextSigningAction(electronicTaskFacts(task),now);
 const person=task.parties.find((p:any)=>p.role==='CUSTOMER');
 const owner=task.parties.find((p:any)=>p.role==='OWNER');
 const ctx=task.snapshot.context;
 if(person.subjectId!==task.customerId||owner.subjectId!==task.ownerId||ctx.orderId!==task.orderId||
    ctx.signaturePolicy!=='MANUAL_ONLY'||task.parties.some((p:any)=>p.mode!=='MANUAL'))
  return review(staff,'请核对本单合同的签署主体与签署方式');
 if(action.kind==='NONE'||task.withdrawnAt||task.retiredAt||task.stopStatus)
  return review(staff,'原签署任务已停止或待核对，请先核实撤回、拒签或到期记录');
 if(task.evidenceReviewStatus)return review(staff,'请核对原签署凭据和证书');
 if(action.kind==='BLOCKED'){
  if(action.code==='ELECTRONIC_IDENTITY_REQUIRED')return review(staff,'请核对签署方的实名信息、证书与印章');
  return review(staff,'合同条件未通过核验，请查看电子合同详情');
 }
 if(action.kind==='UPLOAD'||action.kind==='QUERY_UPLOAD')return review(staff,'发起记录与合同上传结果不一致');
 if(action.kind==='DONE')return review(staff,'合同已归档，请核对订单与首期账单进度');
 if(action.kind==='FILE'||action.kind==='QUERY_FILING'||action.kind==='ARCHIVE')
  return wait('ARCHIVING','合同归档中','各方已签署，等待归档核验');
 if(action.kind==='QUERY'){
  if(action.role==='CUSTOMER'&&canResume(task,person))
   return wait('RESUME',staff?'待客户完成签署':'待本人完成签署',staff?'等待客户完成原合同签署':'如未签完，可继续签署原合同。已签完请等待结果核验');
  return wait('CHECKING','签署核验中','正在核对原签署结果，请勿重复签署');
 }
 if(action.kind==='SIGN'){
  if(action.role==='CUSTOMER'&&!person.attemptedAt)
   return wait('CUSTOMER',staff?'待客户签署':'待本人签署',staff?'等待客户查阅并签署合同':'请查阅并签署本单合同');
  if(action.role==='OWNER')return wait('OWNER','待出租方签署',staff?'客户已签署，等待出租方签署':'您已签署，等待出租方签署');
  if(action.role==='PLATFORM')return wait('PLATFORM','待平台签署',staff?'客户和出租方已签署，等待平台签署':'您和出租方已签署，等待平台签署');
 }
 return review(staff,'签署步骤与原合同不一致');
}

export async function signingProgress(tx:any,row:any,staff:boolean,compact:boolean){
 const now=new Date();
 if(row.expiresAt<=now)return review(staff,'签约预留已到期，请核实原签署和资金事实后确认占用状态','签约预留待核对');
 const {id,customerId,applicationId}=row;
 const order=await tx.order.findFirstOrThrow({where:{id,customerId,applicationId}});
 const hash=order.finalPlanSnapshot?.commercialHash;
 if(row.orderId!==id||order.businessKind!=='LUXURY_MAINCAR'||order.status!=='AWAITING_SIGNATURE'||order.vehicleId!==row.vehicleId||
    order.contractMode!=='ELECTRONIC'||!hash||hash!==row.reviewSnapshot?.commercialHash)
  return review(staff,'请核对原单、首车及审核通过的签约方案');
 const job=await tx.mainCarOrderJob.findUnique({where:{checkoutId_action:{checkoutId:id,action:'START_SIGNATURE'}}});
 if(!job||!['PENDING','RUNNING','RETRY','DONE'].includes(job.phase))return review(staff,'请核对原订单的合同发起任务');
 const canCancel=async()=>!staff&&!compact&&!(job.phase==='RUNNING'&&job.runAfter>now)&&
  (await unsignedCancellationStatus(tx,order,true)).eligible;
 const preparing=async()=>({phase:'PENDING_SIGNATURE',label:'合同准备中',signingStep:'PREPARING',signingReady:false,
  canCancel:await canCancel(),next:job.phase==='RETRY'?'合同尚未准备完成，系统将自动重试':'合同准备完成后将自动更新'});
 const tasks=await tx.electronicSigningTask.findMany({where:{orderId:id,kind:'SUBSCRIPTION'},take:2,
  include:{parties:true,contract:{select:{customerId:true,orderId:true,sourceFileId:true,executionMode:true,kind:true,documentHash:true}}}});
 const [task]=tasks,c=task?.contract,vehicles=task?.snapshot?.context?.vehicleIds;
 // Dispatch can retry after a successful upload. Never hide a later verified signature behind a retry.
 if(job.phase!=='DONE'&&(!tasks.length||tasks.length===1&&task.uploadStatus!=='UPLOADED'&&
    ['PREPARED','SIGNING'].includes(task.status)&&!task.parties.some((p:any)=>p.attemptedAt)))return preparing();
 if(tasks.length!==1||task.kind!=='SUBSCRIPTION'||task.orderId!==id||task.customerId!==customerId||
    task.businessHash!==hash||c?.customerId!==customerId||c.orderId!==id||c.executionMode!=='ELECTRONIC'||
    c.kind!=='SUBSCRIPTION'||c.documentHash!==hash||!task.sourceFileId||c.sourceFileId!==task.sourceFileId||
    !Array.isArray(vehicles)||vehicles.length!==1||vehicles[0]!==row.vehicleId)
  return review(staff,'签约任务与订单、客户、车辆或合同原文不一致');
 if(!task.uploadedAt||!electronicHash(task.uploadEvidenceHash))
  return review(staff,'请核对本单合同的上传时间与上传凭据');
 let result;
 try{result=stepFor(task,now,staff);}
 catch{return review(staff,'合同冻结资料或签署凭据未通过核验');}
 if(result.signingStep==='CUSTOMER'){
  if(job.phase!=='DONE')return preparing();
  result.canCancel=await canCancel();
 }
 return result;
}
