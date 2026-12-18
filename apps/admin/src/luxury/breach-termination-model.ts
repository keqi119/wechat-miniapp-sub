import {requiresMainCarDisclosure} from './r4-disclosure.ts';
import {businessInstant} from '../electronic-exit-model.ts';
export const trafficStatuses=[
 {value:'UNRESOLVED_ATTRIBUTABLE',label:'无正当理由仍未处理'},
 {value:'RESOLVED',label:'已处理'},{value:'JUSTIFIED',label:'有正当理由'},{value:'DISPUTED',label:'存在争议'}
];
type Values=Record<string,any>;
function roadFacts(source:Values,v:Values,notices:Values[]){
 if(!['TRAFFIC_NEGLECT','EXCESS_SPEED'].includes(v.category))return {};
 if(!requiresMainCarDisclosure(source.documentRelease))throw Error('当前合同版本不适用这项违约事实');
 const ground=Date.parse(businessInstant(v.groundOccurredAt)),effect=Date.parse(businessInstant(v.effectAt));
 if(ground>effect||notices.some(n=>[n.arrivedAt,n.promptArrivedAt].some(t=>Date.parse(t)<ground||Date.parse(t)>effect))||v.cureMode==='DEMAND'&&Date.parse(businessInstant(v.cureArrivedAt))<ground)
  throw Error('催告及解除通知须在违约事实发生后送达，解除通知与提醒不得晚于生效时间');
 function checkText(value:string,max:number,label:string){
  if(typeof value!=='string'||!value.trim()||value.trim().length>max)throw Error(label+'须为 1 至 '+max+' 字');
  return value.trim();
 }
 checkText(v.clause,2000,'合同条款');
 function proof(id:string){
  if(!id||!Array.isArray(v.groundEvidenceFileIds)||!v.groundEvidenceFileIds.includes(id))throw Error('请从已上传的完整违约事实凭据中选择对应附件');
  return id;
 }
 function assignment(id:string,at:number){
  const a=source.assignments?.find((row:Values)=>row.id===id);
  if(!a?.vehicleId||!(Date.parse(a.startAt)<=at&&(a.endAt===null||at<Date.parse(a.endAt))))throw Error('违法时间须在所选车辆的实际交付期间内');
  return id;
 }
 if(v.category==='EXCESS_SPEED'){
  const actualKmh=Number(v.actualKmh),limitKmh=Number(v.limitKmh);
  if(!Number.isFinite(actualKmh)||!Number.isFinite(limitKmh)||limitKmh<=0||actualKmh<180||actualKmh<=limitKmh)
   throw Error('实际车速须达到 180 公里/小时且超过道路限速');
  return {assignmentId:assignment(v.assignmentId,ground),actualKmh,limitKmh,speedEvidenceFileId:proof(v.speedEvidenceFileId),limitEvidenceFileId:proof(v.limitEvidenceFileId)};
 }
 const noticeArrivedAt=businessInstant(v.noticeArrivedAt),arrival=Date.parse(noticeArrivedAt);
 if(ground<=arrival+7*86400000)throw Error('核验时须已超过违法通知实际到达后 7 个自然日');
 if(!Array.isArray(v.records)||!v.records.length)throw Error('请添加通知所列的违法记录');
 const seen=new Set<string>();
 let unresolved=0;
 const records=v.records.map((r:Values)=>{
  const reference=checkText(r.reference,200,'违法记录编号'),occurredAt=businessInstant(r.occurredAt),at=Date.parse(occurredAt);
  if(seen.has(reference))throw Error('同一官方违法记录不能重复登记');
  seen.add(reference);
  if(at>arrival)throw Error('违法时间不能晚于对应通知的实际到达时间');
  if(!trafficStatuses.some(s=>s.value===r.status)||![r.points,r.fineAmount].every(n=>Number.isSafeInteger(n)&&n>=0&&n<=2147483647))
   throw Error('请核对违法记分、罚款金额和处理状态');
  if(r.status==='UNRESOLVED_ATTRIBUTABLE')unresolved+=r.points;
  return {reference,assignmentId:assignment(r.assignmentId,at),occurredAt,points:r.points,fineAmount:r.fineAmount,status:r.status,officialEvidenceFileId:proof(r.officialEvidenceFileId),reviewEvidenceFileId:proof(r.reviewEvidenceFileId)};
 });
 if(unresolved<=6)throw Error('通知所列无正当理由仍未处理的本单违法记分须合计超过 6 分');
 return {noticeArrivedAt,arrivalEvidenceFileId:proof(v.arrivalEvidenceFileId),noticeEvidenceFileId:proof(v.noticeEvidenceFileId),requirements:checkText(v.requirements,2000,'通知处理要求'),records};
}
export function breachTerminationBody(view:any,v:Record<string,any>){
 const source=view.breachSources;
 if(!source?.holderId||source.recipients?.length!==2||!/^[a-f0-9]{64}$/.test(view.sourceHash))throw Error('解除主体与本单不一致，请重新读取');
 if(v.category==='OVERDUE_PAYMENT'&&(!source.bills?.some((b:any)=>b.id===v.billId)||v.cureMode!=='DEMAND'))throw Error('欠费解除须核对本单待付账单及催告到达、宽限截止和未补救凭据');
 const noticeKeys=['channel','channelSource','content','contentVersion','arrivalEvidenceFileIds','promptChannel','promptEvidenceFileIds'];
 const notices=source.recipients.map((r:any,i:number)=>({recipientId:r.id,...Object.fromEntries(noticeKeys.map(k=>[k,v['notice'+i+'_'+k]])),arrivedAt:businessInstant(v['notice'+i+'_arrivedAt']),promptArrivedAt:businessInstant(v['notice'+i+'_promptArrivedAt'])}));
 return {revision:view.orderRevision,sourceHash:view.sourceHash,holderId:source.holderId,reason:v.reason,senderPersonReference:v.senderPersonReference,senderAuthorityScope:v.senderAuthorityScope,authorityFrom:businessInstant(v.authorityFrom),authorityUntil:businessInstant(v.authorityUntil),authorityEvidenceFileIds:v.authorityEvidenceFileIds,ground:v.category==='OVERDUE_PAYMENT'?'UNCURED_RENT_DEFAULT':'SERIOUS_BREACH',legalBasis:v.legalBasis,groundOccurredAt:businessInstant(v.groundOccurredAt),groundEvidenceFileIds:v.groundEvidenceFileIds,notices,effectAt:businessInstant(v.effectAt),breach:{category:v.category,clause:v.clause,...roadFacts(source,v,notices),...(v.category==='OVERDUE_PAYMENT'?{billId:v.billId}:{})},...(v.cureMode==='DEMAND'?{cure:{demand:v.demand,arrivedAt:businessInstant(v.cureArrivedAt),deadline:businessInstant(v.cureDeadline),arrivalEvidenceFileIds:v.cureArrivalEvidenceFileIds,unremediedAt:businessInstant(v.unremediedAt),unremediedEvidenceFileIds:v.unremediedEvidenceFileIds}}:{noCureLegalBasis:v.noCureLegalBasis})};
}
