import {GuidanceLink,resourceHref} from '../guidance-link';
import {SegmentResponsibility} from './segment-responsibility';
import {useCallback,useState} from 'react';
import {api,can,date,money} from '../core';
import {Command,CommandBoundary} from '../domain-ui';
import {ReadState,useRead,directory} from './workspace';
import {Facts,Blockers} from './scene-workspace';
import {mainCarRights,carLabel,type Car} from './models';
import {monthlyBillingPolicy} from './maincar-prepaid';
import {readSubscription,subscriptionPath,segmentStatus,segmentVehicleBody,canApprovePause,useDuration,useLabels,type Segment,type Subscription} from './segmented-model';

function MonthlyOrderFacts({s}:{s:Subscription}){
 const use=s.monthlyUse!,payment=s.monthlyPayment!;
 const ended=s.status==='TERMINATED'||s.status==='EXPIRED'||s.status==='FULFILLED';
 const needsPayment=payment.requiredSequence!==null;
 return <>
  <Facts items={[
    ['用车状态',ended?segmentStatus(s.status):useLabels[use.status]],
    ['订阅周期',s.availableMonths+' 个月 · 每月 30 天'],
    ['已用时长',useDuration(use.usedMs)],
    ['剩余可用时长',useDuration(use.remainingMs)],
    ['首次交付',use.startedAt?date(use.startedAt):'待实车交付'],
    ['有效至',use.validUntil?date(use.validUntil):'首次交付起 12 个月'],
    ['本月剩余时长',useDuration(use.currentMonthRemainingMs)],
    ['已付未用时长',useDuration(payment.prepaidRemainingMs)],
    ['锁定月费',money(s.monthlyFeeAmount)],
    ['保证金',money(s.depositRequiredAmount)],
    ['已付 / 最低承诺',s.paidMonths+' / '+s.minimumPaidMonths+' 个月'],
    ['每月里程',s.monthlyAllowanceKm+' 公里'],
    [use.status==='PAUSED'?'恢复前预付':'当前应付月租',needsPayment?'第 '+payment.requiredSequence+' 期 · '+money(payment.requiredAmount):'暂无待付月租'],
    ['下一缴费时间',payment.nextDueAt?date(payment.nextDueAt):needsPayment&&use.status==='PAUSED'?'恢复用车前':needsPayment&&use.status==='NOT_STARTED'?'首次交付前':'—'],
    ['到期作废时长',useDuration(use.expiredMs)],
    ['合同生效',date(s.contractEffectiveAt)]
  ]}/>
  <p>按月预付，暂停期间保留已付余额与保证金。恢复后接续剩余时长。到期未用时长作废，最低付费不足 3 个月时只补差额。</p>
  {use.status==='PAUSED'&&s.canRequestSegment&&<p>客户可在小程序申请恢复用车，选定开始日期后由运营核对实车。</p>}
  {use.status==='RETURN_REVIEW'&&<p role="alert">已收车，暂停审批与交还记录待核对，暂不能自动恢复用车。</p>}
 </>;
}

function PauseRequest({segment}:{segment:Segment}){
 if(!segment.returnRequestedAt)return null;
 const progress=segment.actualReturnAt?'已实际收车':segment.pauseApprovedAt?'已同意，待实际收车':'暂停申请待审批';
 return <p><strong>{progress}</strong> · 申请时间 {date(segment.returnRequestedAt)} · 预约归还 {segment.requestedReturnDate||'待核对'}
  {segment.returnRequestReason&&' · '+segment.returnRequestReason}{segment.pauseApprovedAt&&' · 同意时间 '+date(segment.pauseApprovedAt)}</p>;
}

export function SegmentedOrder({orderId,refreshKey,disabled=false}:{orderId:string;refreshKey:number;disabled?:boolean}){
 const [epoch,refresh]=useState(0),path=subscriptionPath(orderId);
 const load=useCallback(async(signal?:AbortSignal)=>readSubscription(await api.request(path,{permission:'luxury.read',signal}),orderId),[path,orderId,refreshKey,epoch]);
 const read=useRead(load),s=read.value,rights=mainCarRights(api.session?.user),after=async()=>{readSubscription(await api.request(path,{permission:'luxury.read'}),orderId);refresh(n=>n+1);};
 if(!s)return <ReadState {...read}/>;
 const monthly=s.billingPolicy===monthlyBillingPolicy;
 return <section className="luxury-admin luxury-scene">
  <header><h3>{monthly?'主驾月付与用车余额':'年度资格与分段用车'}</h3><button className="button" disabled={disabled} onClick={()=>refresh(n=>n+1)}>刷新本单</button></header>
  {monthly?<MonthlyOrderFacts s={s}/>:<><Facts items={[["订阅状态",segmentStatus(s.status)],["合同生效",date(s.contractEffectiveAt)],["资格有效至",date(s.validUntil)],["锁定主驾月费",money(s.monthlyFeeAmount)],["保证金（两个锁定月费）",money(s.depositRequiredAmount)],["已用 / 可用月数",`${s.usedMonths} / ${s.availableMonths} 个月`],["剩余可预约",`${s.remainingMonths} 个月`],["最低付费承诺",`${s.minimumPaidMonths} 个月`],[["EXPIRED","TERMINATED"].includes(s.status)?"实收租金折合月数":"已付 / 尚未付足",["EXPIRED","TERMINATED"].includes(s.status)?`${s.paidMonths} 个月`:`${s.paidMonths} / ${s.minimumUnpaidMonths} 个月`],["每服务月里程",`${s.monthlyAllowanceKm} 公里`]]}/><p>分段暂停后保留年度资格与保证金。本段租金须全部核验到账后才能交付；实际交还以交接记录为准。最低未付金额与实际已用月份分别核算。</p></>}
  {monthly&&s.blockers.length>0&&<strong>下次启用待处理</strong>}
  <Blockers items={s.blockers}/><CommandBoundary disabled={disabled}>
  {s.segments.length?s.segments.map(segment=><section className="panel" key={segment.id}>
   <h4>第 {segment.sequence} 段 · {monthly&&segment.status==='CONFIRMED'?'已确认，待交付':segmentStatus(segment.status)}</h4>
   <Facts items={[
    ...(monthly?[]:[['本次月数',segment.months+' 个月']] as [string,string][]),
    ['期望开始',String(segment.requestedStartDate).slice(0,10)],
    [monthly?'计划用车区间':'本段日期',segment.startDate?String(segment.startDate).slice(0,10)+' 至 '+String(segment.endDate).slice(0,10)+'（结束日不含）':'待确认'],
    ['车辆',segment.vehicleTitle||'待确认'],
    ...(!monthly||segment.status==='CONFIRMED'?[[monthly?'交付资金':'本段资金',segment.fundingReady?'已核验':'待核验']] as [string,string][]:[]),
    ['实际交付',segment.actualDeliveryAt?date(segment.actualDeliveryAt):'未交付'],
    ['实际归还',segment.actualReturnAt?date(segment.actualReturnAt):'未归还']
   ]}/>
   {monthly?<PauseRequest segment={segment}/>:segment.requestedReturnDate?<p>客户预约归还：{String(segment.requestedReturnDate).slice(0,10)} · {segment.returnRequestReason||''}（尚待实际交接）</p>:null}
   <div className="luxury-admin-actions">
    {segment.bills.map(b=>can(api.session?.user.permissions||[],'bills.read')?<a className="button" key={b.id} href={'#bills?record='+encodeURIComponent(b.id)}>{monthly&&b.sequence?'第 '+b.sequence+' 期':'本段账单'} {money(b.amount)}{monthly&&b.dueDate?' · '+String(b.dueDate).slice(0,10)+' 应付':''}</a>:null)}
    {[segment.deliveryHandoverId,segment.returnHandoverId].filter(Boolean).map(id=><a className="button" key={id} href={'#handovers?record='+encodeURIComponent(id!)}>查看{segment.deliveryHandoverId===id?'交付':'归还'}交接</a>)}
   </div>
   {rights.write&&canApprovePause(s,segment)&&<Command label="同意暂停申请" permission="luxury.write" disabled={disabled}
    path={path+'/segments/'+encodeURIComponent(segment.id)+'/approve-pause'} revision={segment.revision} after={after}
    note="请核对客户申请和预约归还日期。审批后仍按实际用车计时，完成收车交接才暂停并保留余额。"
    successReceipt="已同意暂停申请，请按约定时间收车并完成交接。"/>}
   {rights.write&&segment.canConfirm&&<ConfirmSegment key={segment.id+':'+segment.revision} segment={segment} path={path} after={after} disabled={disabled} monthly={monthly}/>}
 {rights.write&&segment.canCancel&&<Command label="取消本段预约" permission="luxury.write" path={path+'/segments/'+encodeURIComponent(segment.id)+'/cancel'} revision={segment.revision} after={after} fields={[{key:'reason',label:'取消原因',kind:'textarea',required:true},{key:'costAmount',label:'已实际发生且无法避免的成本（元）',kind:'money'},{key:'evidenceFileIds',label:'实际成本凭据',kind:'files'}]} initial={{costAmount:0}} note="确认前不收取消费；确认后只能登记有凭据的实际不可避免成本，不免除最低付费承诺。"/>}
 {segment.responsibilityFinanceAvailable&&can(api.session?.user.permissions||[],'luxury-settlements.read')&&<SegmentResponsibility orderId={orderId} segmentId={segment.id} disabled={disabled}/>}
 {segment.status==='ACTIVE'&&!segment.returnHandoverId&&(!monthly||segment.pauseApprovedAt)?<p>暂停归还请在本订单“<GuidanceLink href={resourceHref('orders',orderId,'handover')}>交还车</GuidanceLink>”分区建立实际归还记录。{monthly?'收车后按实际用车时间保留余额，有效期不顺延。':'归还完成后本段结束，年度订阅继续保留。'}</p>:null}</section>):<p>尚无分段预约，客户可从本订单提出启用申请。</p>}
 </CommandBoundary></section>;
}
function ConfirmSegment({segment,path,after,disabled,monthly}:{monthly:boolean;segment:Segment;path:string;after:()=>Promise<void>;disabled:boolean}){
 const cars=useRead(useCallback(()=>directory<Car>('/admin/vehicles','vehicles.read'),[]));
 if(!cars.value)return <ReadState {...cars}/>;
 return <Command label="核对车辆并确认预约" disabled={disabled} permission="luxury.write" path={path+'/segments/'+encodeURIComponent(segment.id)+'/confirm'} revision={segment.revision} after={after} fields={[{key:'vehicleId',label:'履约实车',required:true,kind:'select',choices:cars.value.filter(c=>!c.virtualAcceptanceScopeId).map(c=>({value:c.id,label:carLabel(c)}))}]} build={v=>{const car=cars.value!.find(c=>c.id===v.vehicleId);if(!car)throw Error('请重新读取实际车源');return segmentVehicleBody(segment,car);}} note={monthly?"确认后按已付余额及当前应付期次核对资金，实际交付后接续用车计时。":"确认以服务端核验库存、车型、预约提前量和版本为准；确认后生成本段账单，不能直接视为已交车。"}/>;
}
