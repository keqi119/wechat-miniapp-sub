import {hasMainCarBundle} from '../luxury-maincar/document-edition';
import {canonicalHash} from '../customers/types';
import {ensure} from '../common/errors';
import {segmentCalendar} from './rules';
import {settlementDeadline} from '../luxury-scenarios/deadlines';
import {restorationDeadline} from '../luxury-scenarios/restoration-policy';
import {segmentCapacity} from './rules';
import {handoverChecklistRows} from '../contract/handover-checklist-view';
import {sceneDailyRentPricingRule} from '../luxury-scenarios/pricing-types';

export type ConfirmationRow={key:string;label:string;value:string;state:'AVAILABLE'|'MISSING'|'NOT_APPLICABLE';source:string;missingHint?:string};
export type ConfirmationForm={id:string;type:'TRANSACTION'|'SEGMENT'|'SCENE'|'SETTLEMENT';title:string;instanceLabel:string;status:'DRAFT'|'READY';missingCount:number;rows:ConfirmationRow[]};
export const confirmationNotice='自动填表资料 · 未签署。本表由订单记录自动生成，请核对内容。各方确认、签署及收付状态以对应业务记录为准。';
const text=(v:any)=>typeof v==='string'||typeof v==='number'?String(v):'';
export const cash=(v:any)=>Number.isSafeInteger(v)?(v/100).toLocaleString('zh-CN',{minimumFractionDigits:2,maximumFractionDigits:2})+' 元':'';
const date=(v:any)=>v&&Number.isFinite(+new Date(v))?new Date(v).toLocaleString('zh-CN',{timeZone:'Asia/Shanghai',hour12:false}):'';
const day=(v:any)=>v?String(v instanceof Date?v.toISOString():v).slice(0,10):'';
const joined=(values:any[])=>values.map(text).filter(Boolean).join('；');
const ids=(values:any[])=>values.map(v=>text(v.id??v)).filter(Boolean).join('、');
const display=(v:any)=>typeof v==='string'?({EFFECTIVE:'已生效',REJECTED:'已驳回',DISPUTED:'线下有异议',SUCCEEDED:'已到账',PENDING_APPROVAL:'待退款审核',PROCESSING:'退款处理中',FAILED:'失败待核查',TEMPORARY_ACCEPTED:'客户接受临时代步',TEMPORARY_DELIVERY:'临时代步交付',READY_NOTICE:'主驾备妥通知',SUBSCRIPTION:'订阅租费',EXTRA_FEE:'其他核定费用',SIGNED:'已签署',DRAFT:'草稿',PROPOSED:'待复核',REVIEWED:'已复核',PENDING:'待支付',PAID:'已付清',VOID:'已作废',READY:'待执行',EXECUTED:'已执行',COMPLETED:'已完成',PUBLISHED:'已发布',ACTIVE:'使用中',RETURNED:'本段已归还',CONFIRMED:'已确认',CUSTOMER_CONFIRMED:'客户已确认',CANCELLED:'已取消',OPEN:'进行中',SETTLED:'已结算',DELIVERY:'主驾交付',RETURN:'归还',SWAP_RETURN:'换车交回',SWAP_DELIVERY:'换车交付',OUTBOUND:'场景换出',RESTORE_MAINCAR:'恢复主驾',END_SEGMENT:'归还场景车并结束本段',END_SUBSCRIPTION:'到期归还场景车',INSIDE_OUTER_RING:'外环内',OUTSIDE_OUTER_RING:'外环外',NORMAL_SEGMENT_END:'正常暂停',CUSTOMER_VOLUNTARY:'客户自愿提前归还',PROVIDER_FAULT:'供方责任',LEGAL_TERMINATION:'依法解除',CUSTOMER_BREACH:'客户严重违约解除',MATURITY:'12个月届满',VOLUNTARY_TERMINATION:'普通自愿解除',PROVIDER_TERMINATION:'供方责任解除',MINIMUM_FULFILLED:'最低付费已履行',ACCEPTED:'接受',OBJECTED:'提出异议',USE_VIOLATION:'严重违反使用义务',MATERIAL_RISK:'重大权益风险',OVERDUE_PAYMENT:'普通欠费超过三自然日',OVERDUE_RETURN:'迟还超过三自然日',REPAIRABLE:'可修复事故加速折旧',TOTAL_LOSS:'全损重置损失',LUXURY_MAINCAR_COMMERCIAL_V2:'V0.4主驾订阅规则'} as Record<string,string>)[v]??v:v;
const source=(kind:string,rows:any[])=>kind+'：'+(ids(rows)||'尚无记录');
function row(key:string,label:string,parts:any[],origin:string,missing:string[]=[],na=false):ConfirmationRow{
 const value=joined(parts);return{key,label,value:value||(na?'不适用':'待补齐'),state:na?'NOT_APPLICABLE':missing.length||!value?'MISSING':'AVAILABLE',source:origin,...(!na&&(missing.length||!value)?{missingHint:missing.join('；')||'尚无对应业务记录，请在原业务分区补齐'}:{})};
}
function form(id:string,type:ConfirmationForm['type'],title:string,instanceLabel:string,rows:ConfirmationRow[]):ConfirmationForm{const missingCount=rows.filter(r=>r.state==='MISSING').length;return{id,type,title,instanceLabel,status:missingCount?'DRAFT':'READY',missingCount,rows};}
const party=(s:any,role:string)=>{const frozen=(s.order.finalPlanSnapshot.partiesSnapshot??[]).find((v:any)=>v.role===role)??{},archive=s.contracts.find((c:any)=>c.kind==='SUBSCRIPTION')?.electronicTask?.archiveVersion;return{...frozen,...(archive?.partiesSnapshot??[]).find((v:any)=>v.role===role&&v.partyId===frozen.partyId)};};
const present=(v:any)=>v!==null&&v!==undefined&&v!=='';
const field=(label:string,v:any)=>present(v)?`${label}：${display(v)}`:'';
const condition=(m:any)=>m.conditionLimits?joined([['allowFireDamage','火烧'],['allowFloodDamage','水泡'],['allowStructuralDamage','结构损伤']].map(([key,label])=>`${label}${m.conditionLimits[key]?'允许':'禁用'}`)):'';
function partyText(p:any){return joined([p.name,field('证件/信用代码',p.identityNumber??p.creditCode),field('电话',p.phone)]);}
function models(main:any){return (main.models??[]).map((v:any)=>joined([v.brand,v.name??v.modelName??v.title,v.modelYear])).join('、');}
function vehicle(s:any,id:string){const v=s.vehicles.find((x:any)=>x.id===id);return v?joined([v.title,field('VIN',v.vin),field('号牌',v.plateNumber)]):id;}
function handovers(s:any,rows:any[]){return rows.map(h=>joined([h.id,field('类型',h.type),field('车辆档案编号',h.vehicleId),field('时点',date(h.actualAt)),field('里程',present(h.readingKm)?h.readingKm+' 公里':''),field('状态',h.status),field(s.order.finalPlanSnapshot.mainCarSnapshot?.documentRelease==='R8'&&h.customerResponse==='OBJECT'?'客户异议':'客户确认',date(h.confirmedAt)),field('完成',date(h.completedAt)),...handoverChecklistRows(h.checklist).map(v=>`${v.label}：${v.value}`),field('照片/附件',ids(h.fileIds??[]))])).join('\n');}
function billText(b:any){return joined([b.id,b.description||display(b.type),field('原应收',cash(b.amount)),field('有效应收',cash(b.balance?.effectiveReceivableAmount)),field('待付',cash(b.balance?.payableAmount)),field('状态',b.status),field('应付日',day(b.dueDate))]);}
function accidentRow(claims:any[],monthly=false){
 const missing:string[]=[],values=claims.map(c=>{const p=c.source,k=p.calculation,ready=!!c.reviewedAt&&['READY','EXECUTED'].includes(c.status),amount=c.resolutionReviewedAt?c.resolution?.amount:k.amount;
  if(!p.offlineHandling?.handledAt)missing.push(c.id+'：缺线下处理时点');if(p.offlineHandling?.status!=='CONFIRMED'&&!c.resolutionReviewedAt)missing.push(c.id+'：线下争议尚待核定');if(!c.reviewedAt)missing.push(c.id+'：尚未内部独立复核');if(ready&&amount>0&&!c.billId)missing.push(c.id+'：尚未生成App账单');
  return joined([c.id,field('事故',p.incident?.serviceRequestId),field('车辆',p.incident?.vehicleId),field('定损依据',p.incident?.assessmentReference),field('定损A',cash(k.assessmentAmount)),field('损失类别',p.incident?.loss),field('30%金额',cash(k.grossAmount)),field('同项已赔',cash(k.sameLossRecoveredAmount)),field(ready?'核定应收':'录入拟计金额（待核定）',cash(amount)),field('线下处理',p.offlineHandling?.note),field('线下处理时点',date(p.offlineHandling?.handledAt)),field('线下处理状态',p.offlineHandling?.status),field('凭据',ids([...(p.evidence??[]),...(p.offlineHandling?.evidence??[])])),field('内部复核',date(c.reviewedAt)),field('App账单',c.billId),ready&&amount===0?'核定应收为零，无需生成收费账单':'',field('状态',c.status)]);
 });return row('accident','事故定损及30%损失',claims.length?[monthly?'全单参考，截至本次读取；非本月结算金额':'当前事故核定记录；是否计入本版最终结算以冻结结算来源为准',...values]:[],source('事故费用核定',claims),missing,!claims.length);
}
// R8 links each execution record to its own checkout and service segment.
// An objection is a response, never evidence that the delivery was accepted.
function onlineAcceptance(h:any){
 const c=h?.onlineConfirmation;
 return h?.customerResponse==='CONFIRM'&&['CUSTOMER_CONFIRMED','COMPLETED'].includes(h.status)&&
  c?.customerId===h.customerId&&c.handoverId===h.id&&c.revision===h.revision&&
  c.manifestHash===h.manifestHash&&c.termsAccepted===true?h.confirmedAt:undefined;
}
function directBooking(s:any,v:any,hs:any[]){
 const checkout=s.checkout;
 const delivery=hs.find((h:any)=>h.id===v?.deliveryHandoverId&&h.type==='DELIVERY');
 const first=!!v&&v.sequence===1;
 const earlier=v&&s.segments.some((seg:any)=>seg.sequence<v.sequence&&seg.actualDeliveryAt);
 const m=s.order.finalPlanSnapshot.mainCarSnapshot;
 const completed=delivery?.status==='COMPLETED'&&delivery.completedAt;
 const agreed=onlineAcceptance(delivery);
 const next=v?.actualReturnAt?s.segments.find((x:any)=>x.sequence>v.sequence&&x.actualDeliveryAt):null;
 const planned=first?s.order.finalPlanSnapshot.commercialTerms?.handoverArrangement:v?.snapshot?.handoverArrangement;
 const vehicle=s.vehicles.find((x:any)=>x.id===v?.vehicleId);
 const formal=s.contracts.find((c:any)=>c.kind==='SUBSCRIPTION'&&c.electronicTask?.archiveVersion?.contractNumber);
 return {
  number:formal?.electronicTask.archiveVersion.contractNumber,
  booking:[field('下单时点',date(checkout?.createdAt)),field('期望起租日',day(checkout?.requestedStartDate)),
   field('审核通过',date(checkout?.reviewedAt)),...(!first&&v?[field('本段申请时点',date(v.createdAt)),field('申请启用日',day(v.requestedStartDate))]:[]),
   m.scarceVehicle||m.segmentedPolicy?.scarceVehicle?'稀缺车型':'普通车型',
   earlier?(m.scarceVehicle||m.segmentedPolicy?.scarceVehicle?'提前 7 个自然日':'提前 3 个工作日'):'首次实际启用有合格档期且可交付时免预约提前量',
   field('预约确认时点',date(v?.confirmedAt))],
  handover:[field('约定交付安排',planned),field('实际交付',date(v?.actualDeliveryAt)),
   field('客户微信确认',date(agreed)),field(earlier?'运营确认交付':'运营确认起租',date(completed||undefined)),
   field('交接记录',delivery?.id),field('车辆年款',vehicle?.year),
   ...hs.flatMap((h:any)=>handoverChecklistRows(h.checklist).filter(r=>r.label==='实际交接时间与地点').map(r=>r.value))],
  pause:[field('暂停申请',date(v?.returnRequestedAt)),field('平台同意',date(v?.pauseApprovedAt)),
   field('实际收车',date(v?.actualReturnAt)),
   field('暂停生效',v?.pauseApprovedAt&&v.actualReturnAt?date(v.actualReturnAt):''),
   field('恢复实际交付',date(next?.actualDeliveryAt))],
 };
}
function transaction(s:any){
 const p=s.order.finalPlanSnapshot,m=p.mainCarSnapshot,sub=s.subscription,c=party(s,'CUSTOMER'),o=party(s,'OWNER'),platform=party(s,'PLATFORM'),t=p.commercialTerms??{},signed=s.contracts.filter((v:any)=>v.kind==='SUBSCRIPTION'),money=s.money;
 const direct=m.documentRelease==='R8',checkout=direct?s.checkout:null;
 const terms=direct?t.mainCarR4:null,insurance=terms?.insuranceDetails||t.insuranceDetails;
 const total=checkout?cash(checkout.monthlyFen+checkout.depositFen):'';
 const ownerMissing=['姓名/名称','证件/信用代码','地址','联系人/电话'].filter((v,i)=>!([o.name,o.identityNumber??o.creditCode,p.lessorSnapshot?.address,o.phone??p.lessorSnapshot?.phone][i]));
 return form('transaction','TRANSACTION','主驾订阅交易确认单','本订单',[
 row('contract','合同编号及版本',[...(direct?[field('业务订单号',checkout?.id),'文书版本 R8']:[]),...signed.map((v:any)=>joined([field('合同编号',v.electronicTask?.archiveVersion?.contractNumber),field('合同记录',v.id),field('模板版本',v.templateVersion),field('状态',v.status),field('正文摘要',v.documentHash)]))],source('冻结合同',signed),signed.some((v:any)=>v.electronicTask?.archiveVersion?.contractNumber)?[]:['合同编号尚未冻结；保留合同记录编号供追溯，不将其代填为正式合同编号']),
 row('owner','出租方资料',[partyText(o),field('地址',p.lessorSnapshot?.address),field('联系人/电话',p.lessorSnapshot?.phone)],'订单冻结签署主体/出租方快照',!o.name?['缺出租方冻结资料']:ownerMissing),
 row('customer','承租方资料',[partyText(c),field('地址',t.customerAddress),field('电话',p.customerProfileSnapshot?.mobile),field('邮箱',c.email),field('平台账户',s.order.customerId)],'订单冻结签署主体/客户快照',[...(!c.name?['缺冻结姓名/名称']:[]),...(!c.phone&&!p.customerProfileSnapshot?.mobile?['缺冻结联系电话']:[]),...(!c.identityNumber&&!c.creditCode?['缺冻结证件信息']:[]),...(!t.customerAddress?['缺冻结联系地址']:[]),...(!c.email?['缺冻结邮箱']:[])]),
 row('platform','平台及收款',[partyText(platform),field('收款约定',t.collectionArrangement??t.paymentArrangement)],'订单冻结平台主体及收款条款',['服务联系方式、代收退授权及收款核验依据需核对原合同附件']),
 row('promise','主驾承诺',[models(m),field('年款',m.yearMin!=null?`${m.yearMin}—${m.yearMax}`:''),field('车况',m.conditionStandard),field('车况限制',condition(m)),field('使用区域',t.permittedUse),field('特殊限制',m.specialRestrictions)],'签约主驾商品快照',[...(!models(m)?['缺车型承诺']:[]),...(!t.permittedUse?['缺使用区域约定']:[])]),
 row('price','时长及锁定月费',[`最低付费 3 个月；总可用 ${m.months} 个月`,field('锁定 M',cash(m.monthlyFeeAmount)),field('最低承诺 3×M',cash(m.monthlyFeeAmount*3)),
  ...(direct?[field('首月订阅费',cash(checkout?.monthlyFen)),field('履约保证金',cash(checkout?.depositFen)),field('首期合计',total)]:[]),m.billingPolicy?'首月及后续每月预付，30 天为一个订阅月，剩余时长接续使用':'每次启用支付对应月份费'],'签约主驾价格快照'),
 row('effective','生效条件及期限',[...signed.map((v:any)=>`合同 ${v.id}：${display(v.status)}`),field('实际生效时点',date(sub?.contractEffectiveAt)),...(m.billingPolicy?[field('首次实际交付',date(s.monthly?.startedAt)),field('12个月截止',date(s.monthly?.validUntil))]:[field('12个月截止',date(sub?.validUntil))])],'已生效年度资格；未生效时不推算日期',sub?[]:['合同尚未生效，年度资格未建立']),
 row('deposit','保证金',[field(hasMainCarBundle(m.documentRelease)?'合同载明金额':'2×M应收',cash(m.depositAmount)),field('当前可用',cash(money?.depositAvailableAmount)),...(money?.deposits??[]).map((d:any)=>`付款 ${d.paymentId}：实收 ${cash(d.originalAmount)}，可用 ${cash(d.available)}`)],'冻结押金及已核实实际收退款/冲抵事实',money?[]:['尚无已核实保证金余额']),
 row('mileage','月度里程及超额价',[field('每服务月',present(m.mileagePolicy?.monthlyAllowanceKm)?m.mileagePolicy.monthlyAllowanceKm+' 公里':''),field('超额单价',cash(m.excessMileagePriceAmount)),field('里程文书',m.mileagePolicy?.document?.documentId),field('规则版本',m.mileagePolicy?.document?.version)],'签约车型里程快照'),
 row('identity','身份、车辆及保险',[...(hasMainCarBundle(m.documentRelease)?[field('签约首车真实年款',p.mainCarContractSource?.vehicle?.modelYear)]:[]),field('签约首车VIN',p.mainCarContractSource?.vehicle?.vin),field('签约首车号牌',p.mainCarContractSource?.vehicle?.plateNumber),field('出租权限协议版本',p.mainCarContractSource?.agreementVersionId),field('驾驶资格核验记录',p.riskSnapshot?.qualificationId),field('本单风险复核',p.riskSnapshot?.reviewId),field('身份/驾照资料',ids(Object.values(p.customerProfileSnapshot?.documents??{}))),field('保险约定',insurance),...(direct?[field('保险披露材料',terms?.insuranceReference)]:[]),field('车辆标识约定',t.vehicleIdentification)],'签约首车、资格核验和商业条款冻结来源',[...(!p.riskSnapshot?.qualificationId?['驾驶资格核验记录待补齐']:[]),...(!p.mainCarContractSource?.agreementVersionId?['出租权限附件待补齐']:[]),...(!insurance?['保险险种/限额/免赔/用途及附件编号未列入冻结商业条款']:[])]),
 row('explanation','重点条款说明',m.billingPolicy?[...(direct?[field('说明及接收凭据',terms?.explanationReference)]:[]),m.monthlyTermsText,'保险和车辆交接、超里程、恢复保障、事故与违约处理按本单其余约定执行。']:hasMainCarBundle(m.documentRelease)?['最低付费、到期补收、保证金冲抵、整月计费、里程清零；恢复168小时及放假停表；30%定损折旧或重置互斥；严重违约事实与程序、72小时门槛、超速且实际车速达到180公里/小时、违法通知到达后7日及未处理记分超过6分、实际合法催办协办一次500元/分；依约解除、合法收车、全额保证金一次扣收及不足补足；不重复计收。']:['最低付费、到期失效与补收、保证金冲抵、整月计费、里程清零；恢复七自然日与放假停表；定损30%折旧/重置互斥；严重违约三日门槛、收车及2×M违约金；责任与管辖。'],direct?'M06 · R8 条款清单':hasMainCarBundle(m.documentRelease)?'M06 · R4 条款清单':'V0.4条款清单',['未由本表生成逐项说明或客户确认，请引用原有说明及确认凭据'])
 ]);
}
function duration(ms?:number){return ms==null?'':Math.floor(ms/86400000)+'天 '+Math.floor(ms%86400000/3600000)+'小时 '+Math.floor(ms%3600000/60000)+'分';}
function segment(s:any,v:any){const m=s.order.finalPlanSnapshot.mainCarSnapshot,sub=s.subscription,money=s.money,hs=v?s.handovers.filter((h:any)=>h.luxurySegmentId===v.id):[],bills=v?s.bills.filter((b:any)=>b.luxurySegmentId===v.id&&b.type==='SUBSCRIPTION'):[],recovery=v?s.recoveries?.find((r:any)=>r.segmentId===v.id&&r.status==='COMPLETED'):null,returning=hs.find((h:any)=>h.id===v?.returnHandoverId),why=recovery?'严重违约解除（已独立复核实物收回）':returning?.segmentReturnReason,calendar=v&&!m.billingPolicy?segmentCalendar(day(v.startDate),v.months):[],capacity=sub&&!m.billingPolicy?segmentCapacity(sub.availableMonths,s.segments):null,available=capacity?.remainingMonths,missing=v?[]:['尚无用车段记录'];
 const direct=m.documentRelease==='R8'?directBooking(s,v,hs):undefined;
 return form(v?'segment:'+v.id:'segment:missing','SEGMENT','用车段启用及暂停确认单',v?'第 '+v.sequence+' 段':'尚未启用',[
 row('contract','关联合同 / 用车段',[...(direct?[field('合同编号',direct.number),field('业务订单号',s.checkout?.id),field('用车段序号',v?.sequence)]:[]),field('合同记录',s.contracts.find((c:any)=>c.kind==='SUBSCRIPTION')?.id),field('用车段',v?.id),m.billingPolicy?'按实际用车时长计，不限定整月':field('完整月数',v?.months)],'本订单合同及用车段',missing),
 row('balance','已用 / 可用 / 付款余额',[...(m.billingPolicy?[field('累计用车',duration(s.monthly?.usedMs)),field('剩余时长',duration(s.monthly?.remainingMs)),...(direct?[field('已付未用',duration(s.funding?.prepaidRemainingMs))]:[]),field('到期作废',duration(s.monthly?.expiredMs))]:[field('累计实际扣减月数',capacity?.usedMonths),field('已预约月数',capacity?.reservedMonths),field('未预约可用月数',available)]),field('计入最低承诺实付',cash(money?.paidRentAmount)),field('最低承诺未付',cash(money?.minimumShortfallAmount))],'年度资格与实际财务事实',money?missing:['资格或收付款事实尚未建立']),
 row('booking','预约及确认',direct?.booking??[field('申请启用日',day(v?.requestedStartDate)),field(v?.sequence===1?'首段记录建立时间':'本段预约申请时间',date(v?.createdAt)),m.segmentedPolicy?.scarceVehicle?'稀缺车型（签约规则）':'普通车型（签约规则）',field('确认时间',date(v?.confirmedAt))],source(direct?'原订单及预约确认记录':'用车段（首段初始化时间不代替客户申请时间）',v?[v]:[]),v?.confirmedAt?[]:['预约尚未确认']),
 row('handover','交付及归还',direct?.handover??[field('实际起租',date(v?.actualDeliveryAt)),m.billingPolicy?field('暂停批准时点',date(v?.pauseApprovedAt)):field('约定归还日期',day(v?.endDate)),field('首段签约交还安排',v?.sequence===1?s.order.finalPlanSnapshot.commercialTerms?.handoverArrangement:''),...hs.flatMap((h:any)=>handoverChecklistRows(h.checklist).filter(r=>r.label==='实际交接时间与地点').map(r=>r.value))],source('本段交接记录；首段另列原签约安排',hs),v?.actualDeliveryAt?[]:['尚未实际交付']),
 row('fees','本段主驾费用',bills.map(billText),source('本段账单',bills),bills.length?[]:['尚无本段账单']),
 row('calendar',direct?'暂停及恢复记录':'月界及实际暂停',direct?.pause??[...calendar.map((c:any)=>`第${c.index}服务月：${c.startDay} 至 ${c.endDayExclusive}（结束时点不含）`),field(m.billingPolicy?'实际收车':'实际收车暂停',date(v?.actualReturnAt))],source(direct?'暂停申请、批准及真实交还记录':'冻结服务月日历及收车',v?[v]:[]),v?.actualReturnAt?[]:['尚未实际收车暂停']),
 row('allowance','本段月度额度',[field('每服务月公里',m.mileagePolicy?.monthlyAllowanceKm),field('适用规则',m.documentRelease??m.segmentedPolicy?.commercialRevision),field('特殊限制',m.specialRestrictions)],'签约里程规则',missing),
 row('inspection','交还查验记录',[handovers(s,hs)],source('原交接记录',hs),hs.some((h:any)=>h.type==='RETURN'||h.type==='SWAP_RETURN')?[]:['归还查验尚未建立；能源、损伤、照片按原交接附件核验']),
 row('path','暂停 / 整体解除',[field('归还原因',why),field('申请原因',v?.returnRequestReason),field('解除依据',recovery?.terminationId)],source('原归还原因与收回核定',hs),why?[]:['尚未形成经核验的归还/解除路径']),
 direct?row('paused','暂停后状态',[field('当前剩余时长',duration(s.monthly?.remainingMs)),field('已付未用',duration(s.funding?.prepaidRemainingMs)),
  field('当前保证金可用',cash(money?.depositAvailableAmount)),field('年度截止不变',date(s.monthly?.validUntil))],
  '当前时长及付款余额',v?.actualReturnAt?[]:['尚未实际收车']):row('paused','暂停后状态',[field('本段实际扣减月数',v?.status==='RETURNED'?v.chargedMonths:null),field('当前剩余月数',available),field('当前保证金可用',cash(money?.depositAvailableAmount)),field('年度截止不变',date(sub?.validUntil))],'实际用车段结束及当前年度余额',v?.status==='RETURNED'?[]:['尚未暂停，不预填实际扣减月数'])
 ]);
}
function scene(s:any,v:any){const q=v?.confirmedOutboundQuote?.snapshot,p=q?.price,m=v?.mainCarSnapshotJson??s.order.finalPlanSnapshot.mainCarSnapshot,changes=v?.changes??[],hs=s.handovers.filter((h:any)=>changes.some((c:any)=>c.id===h.changeId)||h.id===v?.finalHandoverId),facts=v?.fulfillmentCase?.facts??[],calendar=q?.scheduling?.holidayCalendar,missing=v?[]:['尚无场景换用预约'];
 const periodDays=q?(Date.parse(q.endAt)-Date.parse(q.startAt))/86400000:null,sameOwner=q?.mainOwnerId&&q.mainOwnerId===q.targetLessorSnapshot?.ownerId,restores=p?.returnDisposition==='RESTORE_MAINCAR';
 const dailyRent=p?.pricingRule===sceneDailyRentPricingRule;
 const priceFacts=[q?.mainMonthlyFen,q?.sceneMonthlyFen,p?.dailyUpgradeFen,p?.upgradeFen];
 if(dailyRent)priceFacts.push(p.sceneDailyRentFen,p.mainDailyCreditFen,p.chargeDays);
 const restoration:string[]=[];if(restores&&calendar){try{const deadline=restorationDeadline(Date.parse(q.endAt),calendar);restoration.push(`约定恢复起算：${date(q.endAt)}`,`七自然日时限（放假停表）：${date(deadline)}`,`国务院放假来源：${calendar.sourceTitle}；${calendar.sourceUrl}；记录 ${calendar.sourceId}`,`本区间停表日期：${calendar.holidayDates.filter((d:string)=>d>=day(q.endAt)&&d<=day(new Date(deadline))).join('、')||'无'}`);}catch{restoration.push('冻结假日日历未覆盖全部恢复时限，须补齐原业务计时依据');}}
 const result=form(v?'scene:'+v.id:'scene:missing','SCENE','场景换用确认单',v?day(v.startAt)+' 场景换用':'尚未预约',[
 row('contract','关联合同 / 当前段',[field('合同记录',s.contracts.find((c:any)=>c.kind==='SUBSCRIPTION')?.id),field('用车段',v?.termsSourceId),field('场景预约',v?.id)],source('场景预约',v?[v]:[]),missing),
 row('vehicles','场景车及原主驾',[field('原主驾冻结标识',q?.oldVehicleIdentification),field('场景车冻结标识',q?.targetVehicleIdentification),...((q?.candidates??[]).map((c:any)=>joined([field('车辆用途',c.role),field('VIN',c.vin),field('年款',c.modelYear),field('出租方',c.lessorSnapshot?.name)]))),sameOwner?'冻结报价载明同一出租方': '',field('车况承诺',m.conditionStandard)],source('已确认场景报价',v?.confirmedOutboundQuote?[v.confirmedOutboundQuote]:[]),q?(!sameOwner?['冻结同一出租方依据待核验']:[]):['场景报价尚未确认']),
 row('dates','换出 / 恢复时点',[field('已确认报价约定换出',date(q?.startAt)),field('已确认报价约定恢复/归还',date(q?.endAt)),field('完整24小时数',periodDays),field('当前预约起止',v?date(v.startAt)+' 至 '+date(v.endAt):''),field('期末安排',p?.returnDisposition??v?.returnDisposition)],'已确认场景报价及当前预约（变更须核对补充约定）',q?[]:['场景报价尚未确认']),
 row('transport','交还地点及板车',[field('预约地点',v?.address),field('报价区域',q?.region),field('计费距离',present(q?.distanceMeters)?q.distanceMeters+' 米':'')],'已确认场景报价及交接记录',['分段运输实际履行与凭据请核对原运输记录；不以报价冒充已履行']),
 row('actual','实际交还与里程',[handovers(s,hs)],source('场景换出/归还交接',hs),hs.length?['请核对交接记录是否完整覆盖主驾交回、场景换出/归还及主驾恢复；未发生不补造']:['尚无场景交接记录']),
 row('upgrade',dailyRent?'场景换用补差':'两车月价 / 升级费',dailyRent?[
  field('主驾签约月费',cash(q.mainMonthlyFen)),field('场景车执行月费',cash(q.sceneMonthlyFen)),field('场景车定价版本',q.sceneProductVersionId),
  field('场景车临租日价',cash(p.sceneDailyRentFen)),field('主驾日抵扣',cash(p.mainDailyCreditFen)),field('每日补差',cash(p.dailyUpgradeFen)),field('计费天数',p.chargeDays),field('本次补差',cash(p.upgradeFen)),
 ]:[field('M',cash(q?.mainMonthlyFen)),field('T',cash(q?.sceneMonthlyFen)),field('向上至50元的升级日费',cash(p?.dailyUpgradeFen)),field('报价升级费',cash(p?.upgradeFen))],'已确认场景报价计算',priceFacts.every(Number.isSafeInteger)&&(!dailyRent||!!q.sceneProductVersionId)?[]:['缺已确认的完整场景价格计算']),
 row('fees','服务 / 板车 / 合计',[field('报价服务费',cash(p?.serviceFeeFen)),field('报价板车费',cash(p?.transportFen)),field('报价额外合计',cash(p?.totalFen)),...s.bills.filter((b:any)=>b.scenarioId===v?.id).map(billText)],'已确认场景报价和实际账单',[p?.serviceFeeFen,p?.transportFen,p?.totalFen].every(Number.isSafeInteger)?[]:['缺已确认的完整场景费用']),
 row('restoration','返回安排 / 替代同意',[field('原主驾标准',m.conditionStandard),...facts.filter((f:any)=>['TEMPORARY_ACCEPTED','TEMPORARY_DELIVERY','READY_NOTICE'].includes(f.kind)).map((f:any)=>joined([field('恢复事实',f.kind),f.id,field('时点',date(f.sourceJson?.notifiedAt??f.sourceJson?.actualAt)),field('车辆',f.sourceJson?.vehicleId)])),...restoration,...(q&&!restores?['本次到期直接归还场景车，无再次交付主驾义务']:[])],'冻结报价返回安排、假日日历和真实恢复事实',q?(restores&&restoration.length<4?['尚无完整冻结恢复计时明细']:[]):['尚无确认的返回安排']),
 row('mileage','里程特殊分段规则',[`同服务月主驾和场景车合并累计；每月 ${m.mileagePolicy?.monthlyAllowanceKm??'待核对'} 公里`,field('签约超额单价',cash(m.excessMileagePriceAmount)),q?.mileagePolicy?.description?field('场景特殊计量约定',q.mileagePolicy.description):'当前冻结规则未列专门里程分配，按本单常规月度规则'],'签约月度规则和场景补充约定',missing)
 ]);
 const applied=changes.filter((c:any)=>c.kind==='LUXURY_SCENE_AMENDMENT'&&c.status==='APPLIED');
 if(applied.length){const remedy=v.effectiveRemedy,p=remedy?.amendmentProof,reference=p?.contractId??ids(applied);
  for(const r of result.rows.filter(r=>['vehicles','dates','upgrade','fees','restoration','mileage'].includes(r.key))){
   r.value='原出程报价历史参考（不能作为变更后的最新约定）：'+r.value+'\n已生效补充协议：'+reference+(remedy?`；有效恢复/归还时点：${date(remedy.effectiveReturnAt)}；返回安排：${display(remedy.effectiveReturnDisposition)}`:'');
   r.state='MISSING';r.source+='；已生效补充协议：'+reference;r.missingHint='存在已生效补充协议，请按该协议核对变更后的车型、时点、费用和恢复计时；本表未将原出程报价替代补充约定。';
  }
  result.missingCount=result.rows.filter(r=>r.state==='MISSING').length;result.status='DRAFT';
 }
 return result;
}
function settlement(s:any,period:any,final:any){const m=s.order.finalPlanSnapshot.mainCarSnapshot,a=final?.source?.amounts,money=final?.source?.money??s.money,pricing=period?.pricingSnapshot,claims=s.claims.filter((c:any)=>c.kind==='ACCIDENT'),terms=s.terminations.filter((t:any)=>t.proposal?.breach),accepted=final?.customerConfirmedAt??final?.resolutionReviewedAt,deadline=accepted?settlementDeadline(accepted,7):null,monthly=!!period,settled=period?.status==='SETTLED',origin=monthly?source('服务月',[period]):source('年度结算',final?[final]:[]),noInstance=!period&&!final;
 const reviewed=!!(final&&['REVIEWED','EXECUTED'].includes(final.status)&&final.reviewedAt&&final.reviewedBy&&final.createdBy&&final.reviewedBy!==final.createdBy),executed=reviewed&&final.status==='EXECUTED'&&!!final.executedAt,phase=final?reviewed?executed?'已执行（独立复核后）':'已复核，待执行':'提案拟计，待独立财务复核':'',amountPrefix=reviewed?'核定':'拟计';
 const finalMissing=final?reviewed?[]:['本版金额尚未经独立财务复核；客户确认不替代财务复核']:['最终承诺补收/减免尚未核定'];
 return form(monthly?'monthly:'+period.id:final?'settlement:'+final.id:'monthly:missing','SETTLEMENT','月度核验及最终结算单',monthly?'第 '+period.sequence+' 服务月':final?'年度结算 · '+final.id:'尚无核验或结算',[
 row('record','结算对应记录',[field('合同记录',s.contracts.find((c:any)=>c.kind==='SUBSCRIPTION')?.id),field('客户',party(s,'CUSTOMER').name),field('用车段',period?.luxurySegmentId),field('服务月',period?.sequence),field('结算编号',final?.id??period?.id),field('结算日期',date(final?.executedAt??period?.settledAt))],origin,noInstance?['尚无月度或最终结算记录']:[]),
 row('path','结算路径',[monthly?'月度核验':field('年度结算类型',final?.kind),field('记录状态',final?.status??period?.status)],origin,noInstance?['尚无结算路径']:[]),
 row('readings','里程依据',[...(period?[`服务月：${day(period.startDate)} 至 ${day(period.effectiveEndDate)}`,field('起止读数',present(period.startReadingKm)&&present(period.endReadingKm)?`${period.startReadingKm} → ${period.endReadingKm} 公里`:''),...(period.segments??[]).map((u:any)=>joined([u.id,field('车辆指派',u.assignmentId),field('读数',present(u.startReadingKm)&&present(u.endReadingKm)?`${u.startReadingKm} → ${u.endReadingKm}`:''),field('交接依据',[u.startHandoverId,u.endHandoverId].filter(Boolean).join('、'))])),...(period.mileages??[]).map((r:any)=>joined([r.id,date(r.recordedAt),field('读数',r.readingKm),field('附件',ids(r.fileIds??[]))]))]:[])],origin,monthly?(present(period.usedKm)?[]:['本月读数尚未核定']):[],!monthly),
 row('mileage','额度及费用',[...(monthly?[field('配置额度',pricing?.baseAllowanceKm??m.mileagePolicy?.monthlyAllowanceKm),field('折算额度',period.verifiedAllowanceKm??pricing?.baseAllowanceKm),field('已核定实用公里',settled?period.usedKm:null),field('已核定超额公里',settled?period.excessKm:null),field('单价',cash(pricing?.excessPriceAmount??m.excessMileagePriceAmount)),field('已核定费用',settled?cash(period.excessAmount):''),field('账单',period.billId)]:[])],origin,monthly&&!settled?['月度费用尚未结算，不把预计值填为应付金额']:[],!monthly),
 row('rent','租费与最低承诺',[field('核算阶段',phase),field('最低承诺总额',cash(m.monthlyFeeAmount*3)),field('已计入实付',cash(money?.paidRentAmount)),field('责任减免抵扣',cash(money?.commitmentCreditAmount)),final?.kind==='MATURITY'?field(amountPrefix+'届满最低承诺差额',cash(a?.minimumShortfallAmount)):'',final?.kind==='MATURITY'?field(reviewed?'扣除已有租费账单后的核定新增应收':'扣除已有租费账单后的拟计金额',cash(a?.chargeAmount)):'',final?.kind==='CUSTOMER_BREACH'?'严重违约解除不追同一未履行最低承诺':final&&final.kind!=='MATURITY'?'本结算路径不补收未履行最低承诺':''],origin,finalMissing),
 row('termination','解约或届满',[field('核算阶段',phase),field('结算路径',final?.kind),final?.kind==='VOLUNTARY_TERMINATION'?field(amountPrefix+'普通提前解约补偿',cash(a?.compensationAmount)):'',final?.kind==='VOLUNTARY_TERMINATION'?field('剩余未履行租金上限',cash(final.source.remainingUnperformedRentAmount)):'',final?.kind==='CUSTOMER_BREACH'?`严重违约${amountPrefix}金额：${cash(a?.chargeAmount)}；${hasMainCarBundle(m.documentRelease)?'合同载明保证金 '+cash(m.depositAmount):'标准 2×M='+cash(m.monthlyFeeAmount*2)}；不叠加普通一月补偿，不追同一未履行最低承诺`:'',field('解除记录',final?.source?.termination?.terminationId)],origin,final?finalMissing:['尚无整体解除或届满核定']),
 row('other','其他款及退补',[monthly?'全单参考，截至本次读取；非本月结算金额':'本订阅当前全部账单参考；已核定时欠款另以本版冻结结算为准',...s.bills.filter((b:any)=>!['DEPOSIT','DEPOSIT_ADJUSTMENT'].includes(b.type)).map(billText)],source('当前全单账单',s.bills),s.bills.length?[]:['尚无费用账单']),
 accidentRow(claims,monthly),
 row('breach','严重违约事实',terms.map((t:any)=>{const b=t.proposal.breach,effective=t.facts?.find((f:any)=>f.kind==='EFFECTIVE');return joined([t.id,field('状态',t.state),field('真实生效',date(effective?.occurredAt)),field('事由',b.category),field('适用条款',b.clause),field('事实理由',t.proposal.reason),field('到期时刻',date(b.dueAt)),field('核定时刻',date(b.determinedAt)),field('到期来源',b.reference?JSON.stringify(b.reference):''),field('事实凭据',ids(t.proposal.evidence??[])),...(t.proposal.notices??[]).map((n:any)=>joined([field('通知对象',n.recipientId),field('送达渠道',n.channel),field('实际到达',date(n.arrivedAt)),field('通知内容',n.content),field('送达凭据',ids(n.arrivalEvidenceFileIds??[])),field('提示到达',date(n.promptArrivedAt)),field('提示凭据',ids(n.promptEvidenceFileIds??[]))])),...(t.facts??[]).filter((f:any)=>f.kind.includes('NOTICE')).map((f:any)=>joined([f.id,f.kind,date(f.occurredAt),field('送达凭据',ids(f.payload.evidence??f.payload.arrivalEvidence??[]))])),...s.recoveries.filter((r:any)=>r.terminationId===t.id).map((r:any)=>`收回 ${r.id}；${display(r.status)}；实际接收 ${date(r.source.receivedAt)}；凭据 ${r.source.receiptId}`)]);}),source('严重违约解除与收回',terms),terms.some((t:any)=>!t.facts?.some((f:any)=>f.kind==='EFFECTIVE'))?['部分解除尚未核验生效，不据草案认定违约成立']:[],!terms.length),
 row('deposit','保证金结算',[monthly?'全单参考，截至本次读取；非本月结算金额':'本版冻结核算及其实际执行记录',field(final?'本版冻结可用余额':'导出时本订阅保证金可用',cash(money?.depositAvailableAmount)),field('本版总债务',cash(a?.totalDebtAmount)),field('本版保证金冲抵',cash(a?.depositAppliedAmount)),field(accepted?'已确认/依据核定应退':'本版待核对应退',cash(a?.refundAmount)),field('不足另付',cash(a?.additionalPaymentAmount)),...s.applications.filter((x:any)=>!final||x.settlementId===final.id).map((x:any)=>`实际冲抵 ${x.id}：${cash(x.amount)} → 账单 ${x.targetBillId}`)],origin,final?(accepted||final.status==='EXECUTED'?[]:['结算尚未取得确认或生效依据，不能标成无争议余额']):['保证金最终冲抵、保留及退还尚未核定']),
 row('deadline','付款时限及记录',[field('真实确认/依据核定日',date(accepted)),field('7工作日退补期限',deadline?.dueAt?date(deadline.dueAt):''),monthly?'以下为全单参考，截至本次读取；非本月结算金额':'以下为当前后续实际收付款，不改变本版冻结核定金额',...s.payments.map((p:any)=>`实收 ${p.id}：${cash(p.amount)}；${date(p.succeededAt)}`),...s.refunds.map((r:any)=>`退款 ${r.id}：${cash(r.amount)}；${display(r.status)}`)],'已核定日期、工作日日历和本订阅当前全部支付退款记录',accepted?deadline?.dueAt?[]:['缺已公布的工作日日历，截止尚不能计算']:['尚无真实结算确认或有效依据核定日期']),
 row('opinions','各方意见与依据',[field('客户实际决定',final?.customerDecision),field('客户意见',final?.customerReason),field('客户确认时点',date(final?.customerConfirmedAt)),field('生效依据',final?.resolution?.reference),field('依据独立复核',date(final?.resolutionReviewedAt))],origin,accepted?[]:['未取得本版结算的客户确认或有效解决依据；不以沉默代替同意'])
 ]);
}
export function buildConfirmationForms(s:any,now=new Date()){
 s={recoveries:[],...s};const forms=[transaction(s),...(s.segments.length?s.segments.map((v:any)=>segment(s,v)):[segment(s,null)]),...(s.scenes.length?s.scenes.map((v:any)=>scene(s,v)):[scene(s,null)]),...s.periods.map((v:any)=>settlement(s,v,null)),...s.settlements.map((v:any)=>settlement(s,null,v))];if(!s.periods.length&&!s.settlements.length)forms.push(settlement(s,null,null));
 const stable={schema:'LUXURY_CONFIRMATION_FORMS_V1',templateVersion:hasMainCarBundle(s.order.finalPlanSnapshot.mainCarSnapshot.documentRelease)?s.order.finalPlanSnapshot.mainCarSnapshot.documentRelease:'V0.4',orderId:s.order.id,notice:confirmationNotice,forms};
 return{...stable,sourceHash:canonicalHash({projection:stable,sources:JSON.parse(JSON.stringify(s))}),generatedAt:now.toISOString()};
}
export function selectConfirmationForm(view:ReturnType<typeof buildConfirmationForms>,id:string,expected:string){ensure(/^[a-f0-9]{64}$/.test(expected)&&view.sourceHash===expected,409,'CONFIRMATION_SOURCE_CHANGED','资料已变化，请刷新后重新导出');const found=view.forms.find((f:any)=>f.id===id);ensure(found,404,'NOT_FOUND','本订单中不存在此表单');return found;}
