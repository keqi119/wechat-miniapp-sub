import {can} from './core.ts';
import {qualificationValidityPayload} from './qualification-validity.ts';

export const root='/admin/luxury/maincar-orders';
export const home='#orders?line=maincar';
export const deskHref=(id:string)=>home+'&order='+encodeURIComponent(id);
export function orderDesk(hash:string){
 const [path,query='']=hash.split('?');
 const args=new URLSearchParams(query),order=args.get('order')||'';
 if(path!=='#orders'||args.get('line')!=='maincar'||args.has('record')||(!order&&args.get('tab')==='orders'))return null;
 return {order:/^MC\d{8}[A-F0-9]{16}$/.test(order)?order:''};
}
export function orderAccess(role:string|undefined,permissions:string[]){
 const read=(role==='ADMIN'||role==='OPERATIONS')&&can(permissions,'orders.read')&&can(permissions,'luxury.read');
 const write=read&&can(permissions,'orders.write')&&can(permissions,'luxury.write');
 return {read,write,configure:write&&role==='ADMIN',assign:write&&can(permissions,'handover-tasks.write'),start:write&&can(permissions,'handovers.write')};
}
export type Access=ReturnType<typeof orderAccess>;
type Policy={id:string;kinds?:string[];fileCount?:number;version:number;insurerSnapshot:string;policyType:string;policyNumberSnapshot:string;startAt:string;endAt:string};
type Checks={
 realName:boolean;transactions:boolean;signingReview?:boolean;noticeValid:boolean;qualified:boolean;contactAddress:string;profileHash:string;drivingYears?:number;
 documents:{identityFront:string|null;identityBack:string|null;drivingLicense:string|null};
 qualification:{id:string;revision:number;status:string;licenseExpires?:string;licenseLongTerm?:boolean}|null;
 insurance:{covered:boolean;disclosureHash?:string;policies:Policy[];checked?:boolean;currentValid?:boolean|null;startsAt?:string;endsAt?:string;issues?:{message:string}[]};credit:{authorized:boolean;version:number;at:string};
 stock:{available:boolean;issues:string[];ownerName?:string;plateNumber?:string;mileageKm:number;city:string;year:number};
};
type RefundLine={dueFen:number;refundedFen:number};
type RefundProgress={orderId:string;state:'REVIEW'}|{
 orderId:string;kind:string;state:'NO_REFUND'|'REFUNDED'|'PARTIAL'|'PENDING';
 rent:RefundLine;deposit:RefundLine;depositAppliedFen:number;remainingFen:number
};
export function verifiedOrderRefund(row:DirectOrder){
 const p=row.refundProgress;
 if(!p||p.state==='REVIEW'||!['SETTLING','COMPLETED'].includes(row.phase))return null;
 const {rent,deposit,remainingFen,depositAppliedFen}=p;
 if(!row.id||row.id!==row.orderId||p.orderId!==row.id||
   !['MATURITY','VOLUNTARY_TERMINATION','PROVIDER_TERMINATION','CUSTOMER_BREACH'].includes(p.kind)||
   ![rent?.dueFen,rent?.refundedFen,deposit?.dueFen,deposit?.refundedFen,depositAppliedFen,remainingFen]
    .every(n=>Number.isSafeInteger(n)&&n>=0)||rent.refundedFen>rent.dueFen||deposit.refundedFen>deposit.dueFen)return null;
 const total=rent.dueFen+deposit.dueFen,returned=rent.refundedFen+deposit.refundedFen;
 if(!Number.isSafeInteger(total)||total-returned!==remainingFen||row.phase==='COMPLETED'&&remainingFen>0)return null;
 const state=!total?'NO_REFUND':!remainingFen?'REFUNDED':returned?'PARTIAL':'PENDING';
 if(state!==p.state)return null;
 const label={NO_REFUND:'本次无退款',PENDING:'退款待核实',PARTIAL:'部分已退',REFUNDED:'退款已核实'}[state];
 return {label,rent,deposit,remainingFen,depositAppliedFen};
}
export type DirectOrder={
 refundProgress?:RefundProgress;
 id:string;number:string;phase:string;label:string;revision:number;next:string;issue?:string;reason?:string;supplement?:string;orderId?:string;
 customer:{id:string;name?:string;mobile?:string};createdAt:string;expiresAt:string;requestedStartDate:string;subscriptionMonths:number;
 fees:{monthlyFen:number;depositFen:number;totalFen:number};
 vehicle:{id:string;model:string;brand:string;city:string;year:number;mileageKm:number;bodyColor?:string;interiorColor?:string;conditionDisclosure?:string;photos:string[]};
 reservedPlate?:string;
 usage?:{deliveryCar?:{brand:string;model:string;year:number};asOf:string;validUntil:string;remainingMs:number;prepaidRemainingMs:number;nextDueAt:string|null;
  status:string;requestedStartDate?:string;requestedReturnDate?:string};
 delivery?:{handoverId?:string;taskId?:string;taskVersion?:number;assignee?:string;revision?:number;actualAt?:string;readingKm?:number;status?:string;customerConfirmedAt?:string;canStart?:boolean;resumed?:boolean};
 creditDecision:string;checks?:Checks;confirmedAt?:string;activeSince?:string;readingKm?:number;signingReady?:boolean;signingStep?:string;
 bills?:{type:string;amount:number;status:string}[];
};
export type Decision='APPROVED'|'NEEDS_INFO'|'REJECTED';
export const bands=[['GE750','750 及以上'],['B700_749','700 至 749'],['B650_699','650 至 699'],['LT650','650 以下，需复核'],['UNVERIFIABLE','无法核验，需复核']];
export const fields=[
 ['platformContact','平台联系方式'],['collectionChannel','费用收取渠道'],['refundPayer','退款支付方']
] as const;
export function initialReview(row:DirectOrder){
 return {customerPresented:false,identityChecked:false,drivingQualificationChecked:false,
  reason:'',customerAddress:row.checks?.contactAddress||'',handoverArrangement:'',band:'',identityValidity:'fixed',identityExpiresAt:'',
  drivingLicenseValidity:'fixed',drivingLicenseExpiresAt:'',platformContact:'',collectionChannel:'',refundPayer:''};
}
export type Review=ReturnType<typeof initialReview>;
export function needsDocuments(c:Checks){
 return !c.qualified&&c.qualification?.status!=='SUBMITTED';
}
export function reviewProblems(row:DirectOrder){
 const c=row.checks;
 if(!c)return ['订单核验结果尚未读取'];
 const issues:string[]=[];
 if(!c.transactions&&!c.signingReview)issues.push('主驾正式交易未开放，暂不能发起签约');
 if(!c.noticeValid)issues.push('客户确认的下单须知已变化');
 if(!c.realName)issues.push('客户尚未完成实名核验');
 if(!c.credit.authorized)issues.push('本单未取得有效信用核验授权');
 if(!c.insurance.covered)issues.push(...(c.insurance.issues?.length?c.insurance.issues.map(issue=>issue.message):['首月保险与披露材料未核实']));
 else if(!/^[a-f0-9]{64}$/.test(c.insurance.disclosureHash||''))issues.push('请重新核对本车电子保单清单');
 if(!c.stock.available)issues.push(...(c.stock.issues.length?c.stock.issues:['首月履约条件未核实']));
 if(needsDocuments(c)&&(!c.documents.identityFront||!c.documents.identityBack||!c.documents.drivingLicense))issues.push('身份证两面和驾驶证尚未齐全');
 return [...new Set(issues)];
}
const required=(s:string,title:string,n=500)=>{
 const value=s.trim();if(!value||value.length>n)throw Error('请填写'+title+'，不超过'+n+'字');return value;
};
export function reviewPayload(row:DirectOrder,decision:Decision,f:Review,idempotencyKey:string){
 const common={revision:row.revision,idempotencyKey};
 if(!['PENDING_REVIEW','NEEDS_INFO'].includes(row.phase)||(row.phase==='NEEDS_INFO'&&decision!=='REJECTED'))throw Error('订单状态已变化，请重新核对');
 if(decision!=='APPROVED')return {...common,decision,reason:required(f.reason,'客户可见的处理说明',600)};
 const c=row.checks,issues=reviewProblems(row);
 if(!c||issues.length)throw Error(issues.join('。'));
 if(!f.customerPresented||!['GE750','B700_749','B650_699'].includes(f.band))throw Error('请核对客户本人出示的信用信息，待复核结果无法直接签约');
 if(!f.identityChecked||!f.drivingQualificationChecked)throw Error('请逐项核对实名及驾驶资质');
 const validity=needsDocuments(c)?qualificationValidityPayload(f):null;
 const qualification=validity?{...validity,identityLongTerm:validity.identityLongTerm===true,identityFileIds:[c.documents.identityFront,c.documents.identityBack],
  drivingLicenseFileIds:[c.documents.drivingLicense]}:null;
 return {...common,decision,band:f.band,customerPresented:true,identityChecked:true,drivingQualificationChecked:true,
  insuranceHash:c.insurance.disclosureHash,...(c.signingReview&&!c.transactions?{confirmSigningReview:true}:{}),
  profileHash:c.profileHash,qualificationRevision:c.qualification?.revision??0,...(qualification?{qualification}:{}),
  customerAddress:required(f.customerAddress,'合同地址',1000),handoverArrangement:required(f.handoverArrangement,'交付安排',1000),
  disclosures:Object.fromEntries(fields.map(([k,title])=>[k,required(f[k],title)]))};
}
export function deliveryTime(value?:string){
 if(!value||!Number.isFinite(Date.parse(value)))return '';
 return new Date(Date.parse(value)+28800000).toISOString().slice(0,19).replace('T',' ');
}
export function canStartDelivery(row:DirectOrder){
 const d=row.delivery;
 if(row.phase!=='CONFIRM_START'||row.issue||!d?.handoverId||!Number.isSafeInteger(d.revision)||(d.revision??0)<1||
  !deliveryTime(d.actualAt)||!Number.isSafeInteger(d.readingKm)||(d.readingKm??-1)<0)return false;
 // Older API responses only carried the phase and receipt. An explicit block always wins.
 if(d.canStart===undefined&&d.customerConfirmedAt===undefined)return !d.status||d.status==='CUSTOMER_CONFIRMED';
 return d.canStart===true&&d.status==='CUSTOMER_CONFIRMED'&&!!d.customerConfirmedAt&&
  Date.parse(d.customerConfirmedAt)>=Date.parse(d.actualAt!);
}
export function deliveryCommand(row:DirectOrder,assigneeId:string,note:string,idempotencyKey:string){
 const d=row.delivery;
 if(row.phase==='PENDING_ASSIGNMENT'&&d?.taskId&&Number.isInteger(d.taskVersion)){
  if(!assigneeId)throw Error('请选择交接人员');
  return {path:'/admin/handover-tasks/'+encodeURIComponent(d.taskId)+'/assign',body:{revision:d.taskVersion,assigneeId,note:note.trim(),idempotencyKey}};
 }
 if(d?.handoverId&&canStartDelivery(row)){
  return {path:'/admin/handovers/'+encodeURIComponent(d.handoverId)+'/complete',body:{revision:d.revision,idempotencyKey}};
 }
 throw Error('请先核实交接单、客户确认和实际交付时间');
}
export type OrderSettings={revision:number;ready:boolean;reviewHours:number;signingHours:number;compatible:boolean;notice?:{title:string;id:string;version:number;contentHash:string}|null};
export function settingPayload(c:OrderSettings,reviewHours:number,signingHours:number,idempotencyKey:string){
 if(!c.compatible||!c.notice)throw Error('请先在合同管理中心核对当前正式下单须知');
 if(![reviewHours,signingHours].every(h=>Number.isInteger(h)&&h>=1&&h<=720))throw Error('请填写 1 至 720 的整数小时数');
 return {revision:c.revision,reviewHours,signingHours,idempotencyKey,noticeId:c.notice.id,noticeHash:c.notice.contentHash};
}
