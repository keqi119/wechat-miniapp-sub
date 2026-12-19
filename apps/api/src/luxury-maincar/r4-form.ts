import {ensure} from '../common/errors';
import type {ArchiveParty} from '../offline-documents/parties';
import {r4Disclosure,r4OrderTerms} from './r4-terms';
import {restorationDeadline} from '../luxury-scenarios/restoration-policy';

type Fields=Record<string,string[]>;
export type MainCarForm={kind:'SUBSCRIPTION'|'SCENE';fields:Fields;primaryNumber?:string;scenarioId?:string};
export function fillR4Form(text:string,fields:Fields){
 const pending=new Set(Object.keys(fields));
 const filled=text.split('\n').map(line=>{
  if(!line.includes('【'))return line;
  const label=line.split(' ｜ ')[0],values=fields[label];
  ensure(pending.delete(label)&&values?.length===line.match(/【[^】]*】/g)?.length&&
   values.every(v=>typeof v==='string'&&v.trim()&&!/[【】{}]/.test(v)),
   409,'MAINCAR_R4_FACTS','请核对签署资料及确认单栏位：'+label);
  let i=0;
  return line.replace(/【[^】]*】/g,()=>values[i++]);
 }).join('\n');
 ensure(!pending.size&&!/[【】]/.test(filled),409,'MAINCAR_R4_FACTS','交易确认单缺少核定栏位');
 return filled;
}
function money(n:number){
 ensure(Number.isSafeInteger(n)&&n>=0,409,'MAINCAR_R4_FACTS','请核对实际收款及应付金额');
 return (n/100).toFixed(2);
}
const local=(value:any)=>new Date(value).toLocaleString('zh-CN',{timeZone:'Asia/Shanghai',hour12:false});
const day=(at:number)=>new Date(at+8*3600000).toISOString().slice(0,10);
const commitment=(s:any)=>[s.models.map((m:any)=>[m.brand,m.name].join(' ')).join('、'),s.yearMin+'—'+s.yearMax+' 款',s.conditionStandard,s.specialRestrictions].filter(Boolean).join('；');
const excess=(s:any)=>s.excessMileagePriceAmount===1500?'无':'本单超额单价 '+money(s.excessMileagePriceAmount)+' 元/公里，按签约月度里程规则结算';
function orderTerms(plan:any){
 const v=r4OrderTerms.safeParse(plan.commercialTerms?.mainCarR4);
 ensure(v.success,409,'MAINCAR_R4_FACTS','请先核对本单保险披露、重点说明及收退款资料');
 return v.data;
}
export async function mainCarForm(tx:any,order:any):Promise<MainCarForm>{
 const b=order.finalPlanSnapshot,s=b.mainCarSnapshot,t=orderTerms(b),v=b.mainCarContractSource.vehicle;
 const payments=await tx.payment.findMany({where:{bill:{orderId:order.id,customerId:order.customerId,type:{in:['DEPOSIT','DEPOSIT_ADJUSTMENT']}},status:'SUCCEEDED'},orderBy:{id:'asc'}});
 ensure(payments.every((p:any)=>p.succeededAt&&!p.reconciliationRequired),409,'MAINCAR_R4_FACTS','请先核实本单保证金到账时间');
 const versions=Object.entries(b.mainCarContractSource.documents).map(([code,ref]:any)=>code+' 第'+ref.version+'版').join('、');
 const direct=s.documentRelease==='R8';
 if(direct)ensure(typeof order.id==='string'&&/^MC[0-9]{8}[0-9A-F]{16}$/.test(order.id),
  409,'MAINCAR_R4_FACTS','主驾直订缺少有效的业务订单号');
 return {kind:'SUBSCRIPTION',fields:{
  '合同编号及版本':['$number',direct?order.id+'，R8 · '+versions:versions],
  '出租方资料':['$owner','$ownerCredential',b.lessorSnapshot.address,b.lessorSnapshot.phone],
  '承租方资料':['$customer','$customerCredential',b.commercialTerms.customerAddress,'$customerContact','$customer'],
  '平台与收退款':[t.platformContact,t.collectionChannel,t.refundPayer],
  '主驾承诺':[commitment(s)+'；'+b.conditions],
  '时长及锁定月费':[String(s.months),money(s.monthlyFeeAmount),money(3*s.monthlyFeeAmount)],
  '生效条件及期限':['依主合同约定','以各方完成有效签署的存证时点为准',s.billingPolicy?'自首次实际交车起满12个月，按月付特别约定执行':'自实际生效时点起满12个月'],
  '履约保证金':[money(payments.reduce((total:number,p:any)=>total+p.amount,0)),payments.map((p:any)=>local(p.succeededAt)+' '+p.id).join('、')||'制单时尚无已核实到账记录'],
  '月度里程及超额价':[String(s.mileagePolicy.monthlyAllowanceKm),excess(s)],
  '车辆及保险':[[v.vin,v.plateNumber||'号牌以实际交付时登记为准',v.modelYear+'款'].join(' / '),t.insuranceDetails+'；'+t.insuranceReference],
  '重点条款说明':[t.explanationReference,'以本人实际签署与确认记录为准',t.insuranceReference]
 }};
}

export async function sceneForm(tx:any,source:any):Promise<MainCarForm>{
 const {order,s,q,change,booking}=source,b=order.finalPlanSnapshot,t=orderTerms(b),main=booking.mainCarSnapshotJson;
 const p=s.price,d=r4Disclosure.safeParse(s.r4Disclosure),out=s.candidates.find((v:any)=>v.role==='OUTBOUND');
 const sub=await tx.luxurySubscription.findUnique({where:{orderId:order.id}});
 const archive=await tx.archiveVersion.findUnique({where:{id:change.originalArchiveVersionId}});
 ensure(sub&&sub.customerId===order.customerId&&archive?.contractNumber&&d.success&&out&&q.confirmedAt,409,'MAINCAR_R4_FACTS','缺少主合同号、场景车或本次保险披露和说明凭证');
 const {subscriptionMoneyFacts}=await import('../luxury-subscription/finance');
 const cash=await subscriptionMoneyFacts(tx,sub);
 const first=day(Date.parse(s.startAt)),last=day(Date.parse(s.endAt)-1);
 const periods=await tx.usagePeriod.findMany({where:{orderId:order.id,luxurySegmentId:s.termsSourceId,startDate:{lte:new Date(last)},effectiveEndDate:{gte:new Date(first)}},orderBy:{sequence:'asc'}});
 const months=periods.map((m:any)=>m.startDate.toISOString().slice(0,10)+' 至 '+m.effectiveEndDate.toISOString().slice(0,10)).join('、');
 const restores=p.returnDisposition==='RESTORE_MAINCAR',calendar=s.scheduling?.holidayCalendar;
 ensure(!restores||calendar,409,'SCENE_HOLIDAY_SOURCE','缺少本次主驾恢复日历');
 const end=Date.parse(s.endAt),deadline=restores?restorationDeadline(end,calendar):null;
 const dates=deadline?calendar.holidayDates.filter((v:string)=>v>=day(end)&&v<=day(deadline-1)).join('、'):'';
 const prior=await tx.bill.findUnique({where:{scenarioQuoteId:q.id},include:{payments:{where:{status:'SUCCEEDED'}}}});
 const paid=prior?.payments.reduce((n:number,p:any)=>n+p.amount,0)??0;
 ensure(!prior||prior.orderId===order.id&&prior.customerId===order.customerId&&prior.payments.every((v:any)=>v.succeededAt&&!v.reconciliationRequired),409,'MAINCAR_R4_FACTS','请核对场景账单及实收来源');
 const restored=restores?local(end):'段末直接归还，无恢复安排';
 return {kind:'SCENE',primaryNumber:archive.contractNumber,scenarioId:booking.id,fields:{
  '关联合同及本单':[archive.contractNumber,order.id,booking.id,s.termsSourceId,'M02 第'+s.template.version+'版 / '+s.sceneProductVersionId],
  '签署主体与权限':['$ownerIdentity','$customerIdentity','$customerPhone'+'；出租方 '+b.lessorSnapshot.phone+'；平台 '+t.platformContact],
  '主驾承诺及实际归还':[commitment(main),s.oldVehicleIdentification],
  '场景车辆与保险':[s.targetVehicleIdentification+' / '+out.modelYear+'款',out.vin+' / '+s.targetVehicleIdentification,'$owner',d.data.insuranceDetails,d.data.insuranceReference],
  '申请与档期':[local(booking.requestedAt),local(q.confirmedAt),s.scheduling.scarce?'稀缺':'常规',local(s.startAt)+' 至 '+local(end),String(p.chargeDays),local(booking.serviceEndAt)+' / '+local(sub.validUntil)],
  '原主驾签约月费A':[money(s.mainMonthlyFen)],
  '目标车型月费B':[money(s.sceneMonthlyFen),s.sceneProductVersionId+'，仅适用于本单确认的换用期间'],
  '场景车临租日价D':[money(p.sceneDailyRentFen)],
  '主驾日抵扣C':[money(p.mainDailyCreditFen)],
  '每日补差P与正常补差':[money(p.dailyUpgradeFen),money(p.upgradeFen)],
  '服务及运输费':[s.region==='INSIDE_OUTER_RING'?'外环内':'外环外',s.address+'，运距凭证 '+s.evidence.id+'，'+(s.distanceMeters/1000),money(p.transportFen)],
  '合计与支付':[money(p.totalFen),'本单未另列',local(s.expiresAt),'按本单账单列示，交付前结清',t.collectionChannel,t.refundPayer,money(paid),money(p.totalFen-paid)],
  '履约保证金':[money(cash.deposits.reduce((n:number,v:any)=>n+v.originalAmount,0)),money(cash.depositAvailableAmount)],
  '主驾恢复或段末直接归还':[restores?commitment(main):'段末直接归还',restored,s.address+'；'+t.platformContact],
  '恢复计时与代步':[calendar?.sourceTitle||'本单无需恢复',dates||'无','制单时未起算',deadline?local(deadline):'不适用',deadline?'自约定恢复起算，放假日期暂停，累计168小时；日历 '+calendar.sourceId:'段末直接归还','如实际发生，另按接收记录确认'],
  '里程与特殊规则':[months||'依本段实际启用日按服务月核定',String(main.mileagePolicy.monthlyAllowanceKm),periods.length&&periods.every((m:any)=>Number.isSafeInteger(m.usedKm))?String(periods.reduce((n:number,m:any)=>n+m.usedKm,0)):'待交接里程核实，按本月跨车记录合计',excess(main)],
  '提示说明及附件':[d.data.explanationReference,'按客户实际确认及签署存证', [q.id,archive.contractNumber,s.rule.document.documentId,d.data.insuranceReference,s.scheduling.documentId].join('、')],
  '实际交接及后续结算':['尚未交接，按本场景单后续实际交还记录登记']
 }};
}
export function signedFormFields(form:MainCarForm,number:string,parties:ArchiveParty[]){
 const owner=parties.find(v=>v.role==='OWNER'),customer=parties.find(v=>v.role==='CUSTOMER');
 const credential=owner?.subjectType==='INDIVIDUAL'?owner.identityNumber:owner?.creditCode;
 ensure(owner?.name&&credential&&customer?.name&&customer.identityNumber&&customer.phone,409,'MAINCAR_R4_FACTS','请核对双方实名、证件及联系方式');
 const fields=structuredClone(form.fields);
 if(form.kind==='SUBSCRIPTION'){
  fields['合同编号及版本'][0]=number;
  fields['出租方资料'].splice(0,2,owner.name,credential);
  const client=fields['承租方资料'];
  client.splice(0,2,customer.name,customer.identityNumber);
  client.splice(3,2,customer.phone+' / 平台账户 '+customer.partyId,customer.name);
 }else{
  const partiesRow=fields['签署主体与权限'];
  partiesRow.splice(0,3,owner.name+' / '+credential,customer.name+' / '+customer.identityNumber,partiesRow[2].replace('$customerPhone',()=>customer.phone!));
  fields['场景车辆与保险'][2]=owner.name;
 }
 return fields;
}
