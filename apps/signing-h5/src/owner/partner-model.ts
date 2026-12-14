export type PartnerTab='workbench'|'vehicles'|'orders'|'settlements';
export interface PartnerDetail {id:string;name:string;mode:'PARTNER_READONLY';accessVersion:number;status:string;subjectType?:'ENTERPRISE'|'INDIVIDUAL';admissionStatus?:string;address?:string;platformContactPhone?:string;cooperationMode?:string;vehicleCount?:number;companyAdmin?:{status:'BOUND';maskedMobile:string;bindingMethod:string;boundAt:string|null}}
export interface ArchiveSummary {id:string;kind:string;status:string;canRead:boolean;currentApprovedVersionId:string|null;revision:number}
export interface ArchiveFile {id:string;name:string;mimeType:string;size:number;position:number}
export interface ArchiveVersion {id:string;version:number;status:string;signedOn?:string;contractNumber?:string;files:ArchiveFile[]}
export interface ArchiveDetail extends ArchiveSummary {versions:ArchiveVersion[]}
export interface PartnerOrder {orderId:string;mode:string;stage:string;stageText:string;vehicleTitle?:string;nextAction:{code:string;label:string;enabled:boolean};contracts:ArchiveSummary[];billing:{id:string;status:string;amount:number;paidAmount:number;dueDate:string}[];handovers:{id:string;type:string;status:string}[];parties:{role:string;name:string}[];capabilities:{canReadArchive:boolean;canFeedback:boolean}}
interface SettlementAgreement {
 plateNumber:string;agreementNumber:string;agreementVersion:string;statementDay:number;
 balance?:{paidFen:number;offsetFen:number;unpaidFen:number;dueOn:string|null};
}
interface ChangedCharge {sequence:number;previousFen:number;updatedFen:number}
interface FixedRent {
 month:string;monthlyAmountFen:number;daysInMonth:number;payableMs:number;suspendedMs:number;
 reviewMs:number;vacantMs:number;reviewCeilingFen:number;
}
interface SharedRent {
 rateBps:number;postedMonth:string;basisFen:number;periods:{from:string;to:string;basisFen?:number;partnerFen?:number}[];
}
export type VehicleStatement=SettlementAgreement&(
 (FixedRent&({kind:'FIXED'}|({kind:'FIXED_ADJUSTMENT'}&ChangedCharge)))|
 (SharedRent&({kind:'BASE';serviceMonth:number}|
  {kind:'SCENE'|'EXTENSION';days:number;chargedDays:number;dailyUpgradeFen:number;reductionFen:number;scheduled:{from:string;to:string}}|
  {kind:'DESIGNATION'}|{kind:'RETENTION';minutes:number}|
  ({kind:'DESIGNATION_ADJUSTMENT';previousBasisFen:number;updatedBasisFen:number}&ChangedCharge)))
);
export interface SettlementLine {
 id:string;orderId?:string;category:string;payableAmount:number;explanation:string;summary?:VehicleStatement;
}
export interface Settlement {recoveryProgress?:RecoveryProgress;paymentProgress?:PaymentProgress;id:string;status:string;periodStart:string;periodEnd:string;payableAmount:number;explanation:string;lines?:SettlementLine[];account?:{accountName?:string;bankName?:string;maskedNumber?:string;accountNumber?:string};feedback?:{id:string;status:string;message:string;resolution?:string}[]}
export type RecoveryProgress={phase:string;returnedFen:number;offsetFen:number;outstandingFen:number;reviewFen:number};
export type PaymentProgress={phase:string;currentState:string|null;paidFen:number;unpaidFen:number;inFlightFen:number;
 offsetFen?:number;pendingOffsetFen?:number};
const fen=(n:number)=>Number.isSafeInteger(n)&&n>=0;
export function recoveryDetail(row:Settlement):RecoveryProgress|null{
 const r=row.recoveryProgress;
 if(!r||row.paymentProgress!==undefined||row.payableAmount>=0||
  ![-row.payableAmount,r.returnedFen,r.offsetFen,r.outstandingFen,r.reviewFen].every(fen)||
  r.returnedFen+r.offsetFen+r.outstandingFen!==-row.payableAmount||r.reviewFen>r.outstandingFen)return null;
 if(!r.outstandingFen)return row.status==='RECOVERED'&&r.phase==='RECOVERED'?r:null;
 if(row.status!=='OFFSET_REQUIRED')return null;
 return r.phase===(r.reviewFen?'IN_REVIEW':r.returnedFen||r.offsetFen?'PARTIAL':'OPEN')?r:null;
}
export function settlementProgress(row:Settlement):PaymentProgress|null{
 const p=row.paymentProgress;
 if(!p||row.recoveryProgress!==undefined)return null;
 const offset=p.offsetFen===undefined?0:p.offsetFen,pending=p.pendingOffsetFen===undefined?0:p.pendingOffsetFen;
 if(![row.payableAmount,p.paidFen,p.unpaidFen,p.inFlightFen,offset,pending].every(fen)||
  p.paidFen+p.unpaidFen+offset!==row.payableAmount||p.inFlightFen+pending>p.unpaidFen)return null;
 const state=p.currentState;
 if(p.inFlightFen){
  if(row.status!=='PAYMENT_RECORDED'||!state||pending)return null;
  if(p.phase==='IN_REVIEW'&&['FAILED','PAID'].includes(state))return p;
  return p.phase==='IN_FLIGHT'&&['UNKNOWN','NOT_CREDITED','REQUESTED','RETURNED'].includes(state)?p:null;
 }
 if(row.status==='PAID')return !offset&&p.phase==='PAID'&&state==='CONFIRMED_PAID'&&p.paidFen>0&&!p.unpaidFen?p:null;
 const finished=state==='CONFIRMED_FAILED'||(p.paidFen?state==='CONFIRMED_PAID':state===null);
 if(!finished)return null;
 if(row.status==='SETTLED')return p.phase==='SETTLED'&&offset>0&&!p.unpaidFen?p:null;
 if(row.status!=='APPROVED')return null;
 if(!row.payableAmount)return !state&&p.phase==='NO_PAYMENT'?p:null;
 if(!p.unpaidFen)return null;
 if(pending)return p.phase==='OFFSET_REVIEW'?p:null;
 if(p.paidFen||offset)return p.phase==='PARTIAL'?p:null;
 return (p.phase==='FAILED'&&state==='CONFIRMED_FAILED'||p.phase==='UNPAID'&&!state)?p:null;
}
const phases:Record<string,string>={SETTLED:'含抵销，已结清',OFFSET_REVIEW:'抵销待复核',PAID:'已全额核付',PARTIAL:'部分已付',NO_PAYMENT:'本期无需付款',UNPAID:'已复核，待付款',FAILED:'付款失败，待重新安排'};
const current:Record<string,string>={REQUESTED:'已登记付款申请',UNKNOWN:'付款结果待查询',NOT_CREDITED:'未到账，正在核查',
 RETURNED:'付款结果重新核查中',FAILED:'失败结果待复核',PAID:'付款凭证待复核'};
export function settlementLabel(row:Settlement){
 if(row.recoveryProgress!==undefined||row.status==='RECOVERED'){
  const r=recoveryDetail(row);
  if(!r)return '处理进度待核实';
  return r.phase==='RECOVERED'?'调减已结清':r.phase==='IN_REVIEW'?'调减待复核':r.phase==='PARTIAL'?'调减部分处理':'调减待处理';
 }
 if(row.paymentProgress===undefined)return row.status==='SETTLED'?'付款进度待核实':partnerStatus(row.status);
 const p=settlementProgress(row);
 if(!p)return '付款进度待核实';
 if(p.phase==='PARTIAL'&&p.offsetFen)return '已部分结清，含抵销';
 return phases[p.phase]||current[p.currentState!]||'付款进度待核实';
}
export function maskedSettlementAccount(account:NonNullable<Settlement['account']>){const value=account.maskedNumber||account.accountNumber||'';return /^[*•xX]{1,64}\d{4}$/.test(value)?value:'尾号待核对';}
const labels:Record<string,string>={AWAITING_CONTRACT_REVIEW:'待线下合同审核',AWAITING_PAYMENT:'待客户付款',AWAITING_HANDOVER:'待交车',ACTIVE:'用车中',SETTLING:'还车结算中',COMPLETED:'已完成',CANCELLED:'已取消',DRAFT:'待准备',SUBMITTED:'待复核',REJECTED:'待补充',ARCHIVED:'已归档',INVALIDATED:'已失效',APPROVED:'已复核，待付款',PAYMENT_RECORDED:'已登记实付，待核对',PAID:'已核对付款',OFFSET_REQUIRED:'待抵扣或追偿',PENDING:'待支付',OPEN:'待处理',RESOLVED:'已处理',VERIFIED:'已核验',PUBLISHED:'可订阅',UNPUBLISHED:'未上架',RESERVED:'订单占用',IN_USE:'使用中',DELIVERY:'交车',RETURN:'还车',CUSTOMER_CONFIRMED:'客户已确认查验',OBJECTION_SUBMITTED:'查验有异议'};
export const partnerStatus=(value:string)=>labels[value]||'待核对';
export const cooperationStatus=(value:string)=>({ACTIVE:'合作中',VERIFIED:'合作资料已核验',DRAFT:'合作登记中',SUSPENDED:'合作已暂停',TERMINATED:'合作已终止'}[value]||'待运营核对');
export const archiveKind=(value:string)=>({OWNER_COOPERATION:'合作协议',RENTAL:'订单租赁合同',ORDER_AMENDMENT:'订单补充协议',DELIVERY_RECEIPT:'交车确认单',RETURN_RECEIPT:'还车确认单',TERMINATION:'终止协议'}[value]||'合同资料');
export const partnerRelationship=(type?:string,relationship?:string)=>type==='INDIVIDUAL'&&relationship==='SELF'?'本人':relationship==='ENTERPRISE_REPRESENTATIVE'?'企业代表 / 经办人':'关系待核对';
export const partnerMoney=(value:number)=>Number.isSafeInteger(value)?new Intl.NumberFormat('zh-CN',{style:'currency',currency:'CNY'}).format(value/100):'待核对';
export const partnerDate=(value?:string)=>value?value.slice(0,10):'待核对';
export function partnerRoute(hash:string,ownerId:string):{tab:PartnerTab;orderId?:string}{const m=/^#\/owners\/([A-Za-z0-9_-]+)\/(workbench|vehicles|orders|settlements)(?:\/([A-Za-z0-9_-]+))?$/.exec(hash);if(!m||m[1]!==ownerId||m[3]&&m[2]!=='orders')return{tab:'workbench'};return{tab:m[2] as PartnerTab,...(m[2]==='orders'&&m[3]?{orderId:m[3]}:{})};}
function id(value:string){if(!/^[A-Za-z0-9_-]+$/.test(value))throw Error('记录入口已变化，请重新读取。');return value;}
export const scopedArchiveFilePath=(ownerId:string,archiveId:string,versionId:string,fileId:string)=>`/owners/${id(ownerId)}/offline-archives/${id(archiveId)}/versions/${id(versionId)}/files/${id(fileId)}`;
