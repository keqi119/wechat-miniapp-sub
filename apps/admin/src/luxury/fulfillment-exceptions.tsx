import {useState} from 'react';
import {api,date,money} from '../core';
import {Gate,ReadState} from './workspace';
import {CaseQueue} from './case-queue';
import {addr,command,Form,Link,options,useDocument,type Work,type Field,type Option} from './scene-workspace';
import {carOptions,latestOffers,offerOptions,useDirectory,usePublishedOffers,type SceneCar} from './scene-sources';
import {cases,deferralOptions,financeRoute,iso,nameOf,ref,schedule,settlementRight,type Fact,type ScheduleRow,type Row,type ScopedSceneProps} from './scene-models';
export function FulfillmentExceptionsPage(props:ScopedSceneProps={}){return <Gate><CaseQueue {...props} render={(c,w,write)=><ExceptionActions c={c} work={w} write={write} onOpenRecord={props.onOpenRecord}/>}/></Gate>;}
type Task={c:Row;work:Work};
const titles:Record<string,string>={responsibilities:'登记责任区间','temporary-offers':'提出临代方案','temporary-delivery':'绑定实际临代交付','ready-notices':'发布备妥通知',settlements:'提出结算草案','natural-expiry':'登记自然到期',termination:'登记已生效解除'};
const factChoices=(facts:Fact[]):Option[]=>facts.map(f=>({value:f.id,label:nameOf(f.kind)+' · '+(f.source.notice?.id||f.source.vehicleId||f.source.offerId||nameOf(f.source.kind||''))+' · '+date(f.source.startAt||f.source.respondedAt)+' · '+f.id}));
function ExceptionActions({c,work,write,onOpenRecord}:Task&{write:boolean;onOpenRecord?:ScopedSceneProps['onOpenRecord']}){
 const [action,setAction]=useState(''),allowed=(c.availableActions as string[]).filter(a=>titles[a]);
 const path=addr(cases,c.id),submit=(data:Row)=>command(work,path+'/'+action,titles[action],{revision:c.revision,...data},path);
 return <section><h3>异常办理</h3>{c.settlements.map((s:Row)=><p key={s.id}>{settlementRight(api.session?.user,false)?<Link view={financeRoute} id={c.id} onOpenRecord={onOpenRecord}>结算 {s.id}</Link>:'结算 '+s.id} · {nameOf(s.status)} · {money(s.calculation?.netFen)} · {s.customerResponse||'待回应'}</p>)}
 {write&&allowed.length>0&&<label>办理事项<select value={action} disabled={work.locked} onChange={e=>setAction(e.target.value)}><option value="">请选择</option>{allowed.map(a=><option key={a} value={a}>{titles[a]}</option>)}</select></label>}
 {write&&allowed.includes(action)&&<div key={action}>{action==='responsibilities'?<Responsibility c={c} work={work} submit={submit}/>:action==='temporary-offers'?<TemporaryOffer work={work} submit={submit}/>:action==='temporary-delivery'?<Delivery c={c} work={work} submit={submit}/>:action==='ready-notices'?<ReadyNotice c={c} work={work} submit={submit} onOpenRecord={onOpenRecord}/>:action==='settlements'?<Form title={titles[action]} fields={[{key:'asOf',label:'核算截止时间',type:'time'}]} locked={work.locked} submit={v=>submit({asOf:iso(v.asOf)})}/>:action==='termination'&&c.terminationCommand?<Form title={titles[action]} fields={[]} locked={work.locked} submit={()=>submit({exitFactHash:c.terminationCommand.exitFactHash,terminationId:c.terminationCommand.terminationId,effectiveFactHash:c.terminationCommand.effectiveFactHash})}><p>客户解除请求与已生效解约事实 {c.terminationCommand.terminationId}</p><Link view="orders" id={c.orderId}>核对订单解除文书</Link></Form>:action==='natural-expiry'?<Form title={titles[action]} fields={[]} locked={work.locked} submit={()=>submit({})}><p>依当前服务到期、已签协议及真实占车事实办理。</p></Form>:null}</div>}</section>;
}
type Submit={submit:(data:Row)=>unknown};
function Responsibility({c,work,submit}:Task&Submit){
 const facts=c.facts as Fact[],deferred=deferralOptions(facts),old=facts.filter(f=>f.kind==='RESPONSIBILITY');
 return <Form title={titles.responsibilities} locked={work.locked} fields={v=>[
 {key:'kind',label:'实际责任',options:options(['CUSTOMER_LATE','PLATFORM_CANNOT_RECEIVE','PLATFORM_RESTORE_DELAY',...(deferred.length?['CUSTOMER_DEFERRED_HANDOVER']:[])])},
 ...(v.kind==='CUSTOMER_DEFERRED_HANDOVER'?[{key:'deferral',label:'客户对具体备妥通知的延期回应',options:factChoices(deferred)}]:[]),
 {key:'startAt',label:'实际开始',type:'time'},{key:'endAt',label:'实际结束（仍持续时留空）',type:'time',optional:true},{key:'evidenceId',label:'本次责任事实依据',type:'file'},
 {key:'replaces',label:'更正已有责任区间（可选）',options:factChoices(old),optional:true}]} submit={v=>{
 const d=deferred.find(f=>f.id===v.deferral),r=old.find(f=>f.id===v.replaces);if(v.kind==='CUSTOMER_DEFERRED_HANDOVER'&&!d)throw Error('缺少匹配的客户延期回应');
 return submit({kind:v.kind,startAt:iso(v.startAt),endAt:v.endAt?iso(v.endAt):null,evidenceId:v.evidenceId,...(d?{deferral:ref(d)}:{}),...(r?{replaces:ref(r)}:{})});
 }}/>;
}
function TemporaryOffer({work,submit}:{work:Work}&Submit){
 const offers=usePublishedOffers(),cars=useDirectory<SceneCar>('/admin/vehicles','vehicles.read');
 if(!offers.value)return <ReadState {...offers}/>;if(!cars.value)return <ReadState {...cars}/>;
 const group=(id:string)=>cars.value!.filter(c=>latestOffers(offers.value!).find(o=>o.id===id)?.vehicleIds?.includes(c.id));
 return <Form title={titles['temporary-offers']} locked={work.locked} fields={v=>[{key:'offerVersionId',label:'已发布临代车型标准',options:offerOptions(offers.value!)},{key:'vehicleId',label:'临代实车与 VIN',options:carOptions(group(v.offerVersionId))}]} submit={v=>{if(!group(v.offerVersionId).some(c=>c.id===v.vehicleId))throw Error('请选择该标准下的实际车辆');return submit(v);}}/>;
}
function ReadyNotice({c,work,submit,onOpenRecord}:Task&Submit&{onOpenRecord?:ScopedSceneProps['onOpenRecord']}){
 const read=useDirectory<ScheduleRow>(schedule+'?orderId='+encodeURIComponent(c.orderId),'luxury.read');if(!read.value)return <ReadState {...read}/>;
 const holds=read.value.find(s=>s.scenario.id===c.bookingId&&s.scenario.orderId===c.orderId)?.holds.filter(h=>h.role==='RETURN'&&h.exclusive)||[];
 if(!holds.length)return <p>本预约尚无可核对的返程独占记录。{onOpenRecord?<Link view="luxury-schedule" id={c.bookingId} onOpenRecord={onOpenRecord}>查看排期</Link>:<a href="#luxury-schedule">查看排期</a>}</p>;
 return <Form title={titles['ready-notices']} fields={[{key:'holdId',label:'已占用返程车辆',options:holds.map(h=>({value:h.id,label:h.vehicleId+' · '+h.id}))},{key:'place',label:'交接地点'},{key:'evidenceId',label:'备妥依据',type:'file'}]} locked={work.locked} submit={submit}/>;
}
function Delivery({c,work,submit}:Task&Submit){
 const read=useDirectory<Row>('/admin/handovers?orderId='+encodeURIComponent(c.orderId),'handovers.read');
 if(!read.value)return <ReadState {...read}/>;
 const facts=c.facts as Fact[],accepted=facts.filter(f=>f.kind==='TEMPORARY_ACCEPTED'&&!facts.some(h=>h.kind==='TEMPORARY_DELIVERY'&&h.source.responseId===f.id));
 const sources=(id:string)=>{const chosen=accepted.find(f=>f.id===id),offer=facts.find(f=>f.id===chosen?.source.offerId&&f.sourceHash===chosen.source.offerHash);
 return read.value!.filter(h=>h.orderId===c.orderId&&h.vehicleId===offer?.source.vehicleId&&h.status==='COMPLETED'&&['DELIVERY','SWAP_DELIVERY'].includes(h.type));};
 return <Form title={titles['temporary-delivery']} locked={work.locked} fields={v=>[{key:'response',label:'客户接受记录',options:factChoices(accepted)},{key:'handover',label:'同一订单与实车的已完成交付',options:sources(v.response).map(h=>({value:h.id,label:h.id+' · '+date(h.actualAt)}))}]} submit={async v=>{
 const response=accepted.find(f=>f.id===v.response),selected=sources(v.response).find(h=>h.id===v.handover);if(!response||!selected)throw Error('请核对接受记录及真实交接');
 const {api}=await import('../core');const h=await api.request<Row>(addr('/admin/handovers',selected.id),{permission:'handovers.read'});
 if(h.id!==selected.id||!['DELIVERY','SWAP_DELIVERY'].includes(h.type)||h.orderId!==c.orderId||h.vehicleId!==selected.vehicleId||h.status!=='COMPLETED'||!h.manifestHash)throw Error('交接原件及清单摘要待核对');
 return submit({responseId:response.id,responseHash:response.sourceHash,handoverId:h.id,manifestHash:h.manifestHash});
 }}><Link view="orders" id={c.orderId}>查看本单交接与分配记录</Link></Form>;
}
