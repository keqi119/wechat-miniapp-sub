import {useCallback,useState} from 'react';
import {api,can} from '../core';
import {Command} from '../domain-ui';
import type {BusinessField} from '../domain-commands';
import {ErrorNotice} from '../ui';
import {beijingField} from './blind-box-custody-model';
import {useRead} from './workspace';

const order=['ORIGINAL_RETURN','DESIGNATED_DELIVERY','DESIGNATED_RETURN'] as const;
type Leg=typeof order[number];
type Status='COMPLETED'|'PUBLISHED'|'OBJECTION_SUBMITTED'|'CUSTOMER_CONFIRMED';
const titles={ORIGINAL_RETURN:'原车收回',DESIGNATED_DELIVERY:'指定车交付',DESIGNATED_RETURN:'指定车收回'};
const actions={ORIGINAL_RETURN:'登记原车收回',DESIGNATED_DELIVERY:'登记指定车交付',DESIGNATED_RETURN:'登记指定车收回'};
const labels={COMPLETED:'已完成',PUBLISHED:'待客户核对',CUSTOMER_CONFIRMED:'客户已确认',OBJECTION_SUBMITTED:'客户提出异议'};
const recoveryLabels={READY:'返程待客户办理',DRAWN:'待客户确认返程车',CONFIRMED:'返程车已确认'};
interface Data{
 pauseAt?:number;pausedAt?:number;
 canPrepareReturn?:boolean;recovery?:{id:string;status:keyof typeof recoveryLabels;startsAt:string;endsAt:string};
 orderId:string;designationId:string;version:string;nextLeg:Leg|null;pendingCancellation:boolean;returnKind:string;
 nextVehicle:{plate:string;vin:string;model:string;year:number;lessorName:string}|null;location:string;
 steps:{leg:Leg;status:Status;handoverId:string;plate:string;actualAt:string;revision:number;objection?:string}[];
}

function fields(outbound:boolean):BusinessField[]{
 const rows:BusinessField[]=[
  {key:'actualAt',label:'实际交接时间（北京时间）',kind:'datetime-local',required:true},
  {key:'readingKm',label:'实际仪表里程（公里）',kind:'number',required:true},
  {key:'location',label:'现场交接地点',required:true},
  {key:'agent',label:'交接人及所属单位',required:true},
  {key:'energy',label:'能源读数',required:true},
  {key:'accessories',label:'钥匙、证件与附件',required:true},
  {key:'inspection',label:'内外观、功能与损伤',required:true},
  {key:'opinion',label:'交接意见及待查事项',required:true},
  {key:'fileIds',label:'现场照片或交接凭证',kind:'files',required:true,uploadFields:{purpose:'evidence'}},
  {key:'authorityChecked',label:'已核实本次交接权限',kind:'check',required:true},
 ];
 if(outbound)rows.push({key:'qualificationChecked',label:'已核实驾驶资格及保险披露',kind:'check',required:true});
 return rows;
}
type Props={path:string;orderId:string;id:string;write:boolean;refresh:()=>void;revision:number;history?:boolean};
export function DesignationTransfers(props:Props){
 const [expanded,setExpanded]=useState(false);
 if(!can(api.session?.user.permissions??[],'handovers.read'))return <span>查看交接记录需要车辆交接权限</span>;
 if(props.history&&!expanded)return <button type="button" className="text-button" onClick={()=>setExpanded(true)}>查看交接记录</button>;
 return <Records {...props}/>;
}
function Records({path,id,orderId,write,refresh,revision,history}:Props){
 const endpoint=path+'/designations/'+encodeURIComponent(id)+'/transfers';
 const load=useCallback(async(signal?:AbortSignal)=>{
  const r=await api.request<Data>(endpoint,{signal,permission:'handovers.read'});
  if(r.orderId!==orderId||r.designationId!==id||!/^[a-f0-9]{64}$/.test(r.version)||!Array.isArray(r.steps)||r.steps.length>3||
   r.steps.some((s,i)=>s.leg!==order[i]||!Object.hasOwn(labels,s.status)||!s.handoverId||!Number.isFinite(Date.parse(s.actualAt))||
    s.status!=='COMPLETED'&&(i!==1||r.steps.length!==2)||!Number.isInteger(s.revision)||s.revision<1))
   throw Error('交接资料与本次换车不一致，请刷新核对。');
  const returnable=r.returnKind!=='END_SEGMENT'&&r.steps[1]?.status==='COMPLETED';
  if(r.canPrepareReturn&&(!returnable||r.recovery)||r.recovery&&(!returnable||!r.recovery.id||
   !Object.hasOwn(recoveryLabels,r.recovery.status)||!(Date.parse(r.recovery.startsAt)<Date.parse(r.recovery.endsAt))))
   throw Error('返程配车进度已变化，请刷新核对指定车交付及约定返程。');
  const last=r.steps.at(-1);
  if(r.pausedAt!==undefined&&(!Number.isSafeInteger(r.pausedAt)||last?.leg!=='DESIGNATED_RETURN'||
   r.pausedAt!==Date.parse(last.actualAt)||r.canPrepareReturn||r.recovery||r.pauseAt!==undefined)||
   r.pauseAt!==undefined&&(!Number.isSafeInteger(r.pauseAt)||r.canPrepareReturn||last?.leg!=='DESIGNATED_DELIVERY'||last.status!=='COMPLETED'))
   throw Error('暂停时间与交接记录不一致，请刷新核对。');
  const expected=r.pendingCancellation?null:last?.status==='OBJECTION_SUBMITTED'?'DESIGNATED_DELIVERY':
   !last||last.status==='COMPLETED'?order[r.steps.length]??null:null;
  if(expected!==r.nextLeg||!!r.nextLeg!==!!r.nextVehicle)throw Error('待办已变化，请重新读取交接记录。');
  return r;
 },[orderId,id,endpoint,revision]);
 const read=useRead(load);
 if(read.error)return <ErrorNotice error={read.error} retry={read.retry}/>;
 if(!read.value)return <span>正在读取交接凭据…</span>;
 const {steps,nextLeg:leg,nextVehicle:car,version,location,pendingCancellation,returnKind,recovery,canPrepareReturn,pauseAt,pausedAt}=read.value;
 const last=steps.at(-1),correction=last?.status==='OBJECTION_SUBMITTED',outbound=leg==='DESIGNATED_DELIVERY';
 const allowed=write&&!history&&can(api.session?.user.permissions??[],'handovers.write');
 const state=pausedAt?'指定车已收回 · 暂停已生效':pendingCancellation?'请先核对取消申请':!last?'待收回原车':last.status!=='COMPLETED'?labels[last.status]:
  last.leg==='ORIGINAL_RETURN'?'待交付指定车':last.leg==='DESIGNATED_DELIVERY'?'指定车使用中':
  returnKind==='END_SEGMENT'||history?'交接已完成':'指定车已收回 · 待办理返程';
 return <div className="blind-application-line" aria-label="实车交接">
  <strong>{state}</strong>
  {steps.map(step=><a key={step.leg} href={'#handovers?record='+encodeURIComponent(step.handoverId)}>
   {titles[step.leg]} · {step.plate} · {beijingField(step.actualAt).slice(5,16).replace('T',' ')}
  </a>)}
  {pauseAt&&<span>已安排 {beijingField(new Date(pauseAt).toISOString()).slice(0,16).replace('T',' ')} 交还暂停。请核对实车收回时间，届时无需交付返程车。</span>}
  {pausedAt&&<span>无需另配返程车辆。已发生的换车费用按实际履约结算。</span>}
  {allowed&&canPrepareReturn&&<Command key={'return-'+version} label="安排返程配车" submitLabel="确认安排返程" presentation="drawer"
   path={path+'/designations/'+encodeURIComponent(id)+'/return-allocation'} permission="luxury.write" after={refresh}
   note="原套餐内优先安排原车型，无车时提供免费抽取。客户从本次换车查看配车单。交付返程车前请收回指定车并核对签署归档。"
   build={()=>({version})}/>}
  {recovery&&!pauseAt&&<span>{history?'返程交付已完成':recoveryLabels[recovery.status]} · {beijingField(recovery.startsAt).slice(5,16).replace('T',' ')}</span>}
  {correction&&<span role="alert">{last.objection}</span>}
  {car&&<span>{car.plate} · {car.model} {car.year} 款 · {car.vin} · {car.lessorName}</span>}
  {allowed&&leg&&car&&<Command label={correction?'更正指定车交付':actions[leg]} key={version}
   submitLabel={correction?'提交更正凭据':outbound?'发给客户核对':'确认已实物收车'} presentation="drawer" path={endpoint}
   permission="luxury.write" fields={fields(outbound)} initial={{location}} afterUpload={()=>{}} after={refresh}
   note={car.plate+' · '+car.vin+' · '+car.lessorName+'。'+(outbound?'请核对驾驶资格和实际保单，客户确认本版凭据后再完成交付。':'仅在现场实际收回车辆后登记。收车不代表费用已结清。')}
   build={values=>({...values,leg,version,...(correction?{previousRevision:last.revision}:{})})}/>}
  {allowed&&last?.status==='CUSTOMER_CONFIRMED'&&<Command label="完成指定车交付" presentation="drawer" permission="handovers.write"
   path={'/admin/handovers/'+encodeURIComponent(last.handoverId)+'/complete'} revision={last.revision} after={refresh}
   note="已核对客户本次确认，按现场实际交付时间接续原订阅里程。"/>}
 </div>;
}
