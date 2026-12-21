import {requiresMainCarDisclosure} from './r4-disclosure.ts';
import {formalMain} from '../order-line-navigation';
import {GuidanceLink,resourceHref} from '../guidance-link';
import {r4InsuranceFields,savedR4Text} from './r4-disclosure';
import {SceneEarlyFinance} from './scene-early-finance';
import {useCallback,useEffect,useRef,useState} from 'react';
import {api,date,money,can} from '../core';
import {mainCarRights,modelLabel,offersPath} from './models';
import {Gate,Pager,ReadState,useQueue,useRead} from './workspace';
import {addr,Blockers,command,Facts,Form,Header,Link,options,useDocument,useRecord,type Field,type Work} from './scene-workspace';
import {carOptions,offerOptions,useDirectory,usePublishedOffers,type SceneCar} from './scene-sources';
import {buildSceneQuote,caseRoute,inputDate,iso,nameOf,scenarios,sceneRoute,type Row,type ScopedSceneProps} from './scene-models';
import {SceneReceiptReview} from './scene-receipt-review';
export function SceneBookingsPage(props:ScopedSceneProps={}){return <Gate><Bookings key={props.orderId||'all'} {...props}/></Gate>;}
export function InventorySceneBooking({id,vehicleId,onChanged}:{id:string;vehicleId?:string;onChanged:()=>void}){
 const q=useQueue<Row>(scenarios,'',1),previous=useRef(q.completedAction);
 useEffect(()=>{
  if(q.completedAction&&previous.current!==q.completedAction)onChanged();
  previous.current=q.completedAction;
 },[q.completedAction,onChanged]);
 return <div className="luxury-scene">{q.notice}<Booking key={id+':'+q.refreshVersion} id={id} preferredSceneVehicleId={vehicleId} work={q} write={mainCarRights(api.session?.user).write} updated={()=>{q.refresh();onChanged();}}/></div>;
}
function Bookings({orderId,selectedRecordId,onOpenRecord,disabled}:ScopedSceneProps){
 const [page,setPage]=useState(1),[newReplacement,replace]=useState(false),record=useRecord(!!orderId,selectedRecordId);
 const q=useQueue<Row>(scenarios,'',page,{orderId,disabled}),write=mainCarRights(api.session?.user).write;
 return <section className="luxury-admin luxury-scene"><Header title="场景预约" refresh={q.refresh} locked={q.locked} embedded={!!orderId}/>{q.notice}
 <nav>{!orderId&&<a href="#luxury-schedule">车辆排期</a>}{write&&<button className="button" disabled={q.locked} onClick={()=>replace(!newReplacement)}>故障／保养替换</button>}</nav>
 {newReplacement&&write&&(orderId?<OrderReplacement key={q.refreshVersion} orderId={orderId} work={q}/>:<Replacement key={q.refreshVersion} work={q}/>)}
 {record&&onOpenRecord&&<button className="text-button" type="button" onClick={()=>onOpenRecord(sceneRoute,'')}>收起预约详情</button>}
 {record&&<Booking key={record+':'+q.refreshVersion} id={record} orderId={orderId} onOpenRecord={onOpenRecord} work={q} write={write} updated={q.refresh}/>}
 {!q.list.value?<ReadState {...q.list}/>:<><div className="luxury-admin-list">{q.list.value.items.map(s=><article className="panel" key={s.id}><h3>{nameOf(s.reason)}</h3><p>{date(s.startAt)} 至 {date(s.endAt)}</p><p>{s.address} · {nameOf(s.status)}</p><Link view={sceneRoute} id={s.id} onOpenRecord={onOpenRecord}>查看预约 {s.id}</Link></article>)}</div>{!q.list.value.items.length&&<p>暂无场景预约。</p>}<Pager page={page} total={q.list.value.total} locked={q.locked} change={setPage}/></>}</section>;
}
const eligibleOrder=(o:Row)=>o.businessKind==='LUXURY_MAINCAR'&&o.originAppId==='wxc7275031f0e23983'&&o.status==='ACTIVE'&&Number.isInteger(o.revision);
function Replacement({work}:{work:Work}){
 const orders=useDirectory<Row>('/admin/orders?status=ACTIVE&line=maincar','orders.read');
 if(!orders.value)return <ReadState {...orders}/>;
 const active=orders.value.filter(o=>eligibleOrder(o)&&o.vehicleContext==='CURRENT'&&o.vehicle?.id);
 return <ReplacementForm work={work} active={active}/>;
}
function OrderReplacement({orderId,work}:{orderId:string;work:Work}){
 const order=useRead(useCallback(async(signal?:AbortSignal)=>{
  const value=await api.request<Row>(addr('/admin/orders',orderId),{permission:'orders.read',signal});
  if(value.id!==orderId)throw Error('返回的替换来源与当前订单不一致，请刷新核对');
  return value;
 },[orderId]));
 if(!order.value)return <ReadState {...order}/>;
 const o=order.value;
 if(!eligibleOrder(o)||!o.currentAssignmentId||!o.vehicleId)return <p>尚无可核验的在租主驾和当前车辆。</p>;
 return <ReplacementForm work={work} active={[{...o,vehicle:{id:o.vehicleId}}]} orderId={orderId}/>;
}
function ReplacementForm({work,active,orderId}:{work:Work;active:Row[];orderId?:string}){
 const vehicleId=active[0]?.vehicle?.id;
 const works=useDirectory<Row>('/admin/asset-work-orders'+(orderId?'?'+new URLSearchParams({vehicleId}):''),'asset-work-orders.read'),offers=usePublishedOffers();
 if(!works.value)return <ReadState {...works}/>;if(!offers.value)return <ReadState {...offers}/>;
 if(!active.length)return <p>没有可核验的在租主驾订单。<GuidanceLink href={'#'+formalMain}>核对订单来源</GuidanceLink></p>;
 const applicable=(id:string)=>works.value!.filter(w=>w.vehicleId===active.find(o=>o.id===id)?.vehicle?.id&&['REPAIR','MAINTENANCE'].includes(w.kind)&&['PENDING','IN_PROGRESS','WAITING_EXTERNAL','PENDING_ACCEPTANCE'].includes(w.status));
 return <Form title="从有效工单建立替换预约" locked={work.locked} fields={v=>[
 ...(!orderId?[{key:'orderId',label:'在租主驾订单',options:active.map(o=>({value:o.id,label:o.id+' · '+[o.vehicle.brand,o.vehicle.model,o.vehicle.plateNumber,o.vehicle.vin].filter(Boolean).join(' ')}))}]:[]),
 {key:'workOrderId',label:'当前车辆故障或保养工单',options:applicable(orderId||v.orderId).map(i=>({value:i.id,label:i.workOrderNo+' · '+i.title}))},
 {key:'sceneOfferVersionId',label:'替换车型标准',options:offerOptions(offers.value!)},{key:'address',label:'交接地址'},
 {key:'startAt',label:'计划出程',type:'time'},{key:'endAt',label:'计划结束',type:'time'}]} submit={v=>{
 const o=active.find(o=>o.id===(orderId||v.orderId));if(!o||!applicable(o.id).some(i=>i.id===v.workOrderId)||iso(v.endAt)<=iso(v.startAt))throw Error('请重新核对在租订单、有效工单及起止时间');
 return work.execute({path:scenarios+'/replacements',readPath:scenarios,label:'建立替换预约',body:{...v,orderId:o.id,startAt:iso(v.startAt),endAt:iso(v.endAt),revision:o.revision}});
 }}><a href="#asset-work-orders">核对或登记内部工单</a></Form>;
}
function PromiseView({title,p,orderId}:{title:string;p?:Row;orderId:string}){
 return <section><h3>{title}</h3>{p?<><p>{(p.models||[]).map(modelLabel).join('、')} · {p.yearMin}–{p.yearMax} 款</p><p>{p.conditionStandard} · {p.specialRestrictions}</p><p>月费 {money(p.monthlyFeeAmount)} · 保证金 {money(p.depositAmount)}</p></>:<p>请在<GuidanceLink href={resourceHref('orders',orderId,'contracts')}>订单合同</GuidanceLink>中核对冻结承诺。</p>}</section>;
}
function ContractLink({orderId,id}:{orderId:string;id?:string}){return id?<a href={'#orders?record='+encodeURIComponent(orderId)+'&view=contracts'}>核对合同 {id}</a>:null;}
function QuoteView({q,title,orderId}:{q:Row;title:string;orderId:string}){
 const dailyRent=q.price?.pricingRule==='SCENE_DAILY_RENT_V1';
 const dayPrices:[string,string][]=dailyRent?[
  ['场景车临租日价',money(q.price.sceneDailyRentFen)],['主驾日抵扣',money(q.price.mainDailyCreditFen)],
  ['每日补差',money(q.price.dailyUpgradeFen)],['计费天数',String(q.price.chargeDays)],
 ]:[];
 return <section id={'scene-quote-'+q.id}><h3>{title}</h3><ContractLink orderId={orderId} id={q.contractId}/><Facts items={[[ '报价',q.id],['状态',nameOf(q.status)],['商业摘要',q.commercialHash],...dayPrices,['服务费',money(q.price?.serviceFeeFen)],[dailyRent?'补差费用合计':'升级费',money(q.price?.upgradeFen)],['运输费',money(q.price?.transportFen)],['总额',money(q.price?.totalFen)],['报价截止',date(q.expiresAt)]]}/>{q.vehicles?.map((c:Row)=><p key={c.role}>{nameOf(c.role)} · {c.vin} · {c.modelYear} 款</p>)}{q.r4Disclosure?<Facts items={r4InsuranceFields.map(({key,label})=>[label,savedR4Text(q.r4Disclosure[key])])}/>:null}{typeof q.document?.body==='string'&&<details><summary>查看冻结协议正文 · v{q.document.version}</summary><p>{q.document.body}</p></details>}</section>;
}
type BookingProps={work:Work;write:boolean;updated:()=>void;preferredSceneVehicleId?:string}&Pick<ScopedSceneProps,'orderId'|'onOpenRecord'>;
function Booking({id,...props}:BookingProps&{id:string}){
 const path=addr(scenarios,id),read=useDocument<Row>(path,'luxury.read',{orderId:props.orderId,recordId:id});
 if(read.value&&read.value.id!==id)return <p role="alert">返回的预约资料与当前记录不一致，请刷新后核对。</p>;
 return read.value?<BookingDetail {...props} path={path} s={read.value}/>:<ReadState {...read}/>;
}
function BookingDetail({s,path,orderId,onOpenRecord,work,write,updated,preferredSceneVehicleId}:BookingProps&{s:Row;path:string}){
 const changes=useDocument<{items:Row[]}>(path+'/amendments','luxury.read',orderId?{bookingId:s.id}:undefined);
 const submit=(suffix:string,title:string,body:Row)=>command(work,path+'/'+suffix,title,{revision:s.revision,...body},path,[path+'/amendments']);
 return <article className="panel"><h2>{nameOf(s.reason)} · {s.id}</h2><nav><Link view="orders" id={s.orderId}>订单 {s.orderId}</Link><Link view="customers" id={s.customerId}>客户资料</Link><ContractLink orderId={s.orderId} id={s.originalContractId}/>{s.quote&&<button className="text-button" onClick={()=>document.getElementById('scene-quote-'+s.quote.id)?.scrollIntoView()}>核对出程报价 {s.quote.id}</button>}<ContractLink orderId={s.orderId} id={s.amendmentProof?.contractId}/></nav>
 <Facts items={[[ '状态',nameOf(s.status)],['原定出程',date(s.startAt)],['原定结束',date(s.endAt)],['现行结束',date(s.effectiveReturnAt)],[s.serviceScope==='SEGMENT'?'本次用车段截止':'订阅到期',date(s.serviceEndAt)],['现行终局',nameOf(s.effectiveReturnDisposition)],['地址',s.address],['最初确认报价',s.confirmedOutboundQuoteId],['最初确认摘要',s.confirmedOutboundQuoteHash]]}/>
 <PromiseView orderId={s.orderId} title="原主驾承诺" p={s.originalMainCarSnapshot??(!s.amendmentProof?s.effectiveMainCarSnapshot:undefined)}/>{s.terminationProof&&<Facts items={[[ '解除记录',s.terminationProof.terminationId],['解除生效',date(s.terminationProof.effectiveAt)],['生效事实摘要',s.terminationProof.factHash]]}/>} {s.amendmentProof&&<PromiseView orderId={s.orderId} title="现行主驾标准" p={s.effectiveMainCarSnapshot}/>}
 {s.earlyReturnFinanceAvailable&&can(api.session?.user.permissions||[],'luxury-settlements.read')&&<SceneEarlyFinance orderId={s.orderId} bookingId={s.id} disabled={work.locked}/>}
 {s.acceptedQuote&&<QuoteView orderId={s.orderId} title="已确认报价" q={s.acceptedQuote}/>}
 {s.quote?.id&&s.quote.id!==s.acceptedQuote?.id&&<QuoteView orderId={s.orderId} title="待确认报价" q={s.quote}/>}
 {s.returnQuote&&<section><h3>返程约定 {s.returnQuote.id}</h3><p>{nameOf(s.returnQuote.status)} · {s.returnQuote.vehicleIdentification} · {date(s.returnQuote.effectiveReturnAt)}</p><ContractLink orderId={s.orderId} id={s.returnQuote.contractId}/></section>}<Blockers items={s.blockers}/>
 {write&&!s.closedAt&&['DRAFT','AWAITING_CONFIRMATION','AWAITING_SIGNATURE'].includes(s.status)&&<QuoteForm s={s} work={work} preferredSceneVehicleId={preferredSceneVehicleId}/>}
 {write&&s.quote?.status==='PUBLISHED'&&Date.parse(s.quote.expiresAt)<=Date.now()&&<button className="button" disabled={work.locked} onClick={()=>submit('expire','释放逾期报价',{quoteId:s.quote.id})}>释放逾期报价预留</button>}
 {s.outboundChangeId&&<SceneReceiptReview key={s.outboundChangeId} changeId={s.outboundChangeId} bookingPath={path} leg="出程" locked={work.locked} updated={updated}/>}
 {s.returnChangeId&&<SceneReceiptReview key={s.returnChangeId} changeId={s.returnChangeId} bookingPath={path} leg="返程" locked={work.locked} updated={updated}/>}
 {s.reason==='PROVIDER_REPLACEMENT'&&<section>
 <Blockers items={s.adminBlockers}/>
 {s.terminalReceipt&&<><h3>故障代用到期收车记录</h3><Facts items={[[ '第三次交接',<Link view="handovers" id={s.terminalReceipt.handoverId}>查看收车交接 {s.terminalReceipt.handoverId}</Link>],['实际收车',date(s.terminalReceipt.receivedAt)],['收车读数',s.terminalReceipt.readingKm+' 公里'],['结案时间',date(s.closedAt)]]}/></>}
 {write&&!s.closedAt&&s.adminAvailableActions?.includes('replacement-expiry')&&<><p>按第三次交接的实际收车凭据结束故障代用，释放本次返程预留。</p><button className="button" disabled={work.locked} onClick={()=>submit('replacement-expiry','故障代用到期结算',{})}>故障代用到期结算</button></>}
 {(s.terminalReceipt||s.adminAvailableActions?.includes('replacement-expiry'))&&<p>应收、退补及保证金另在<a href={'#orders?record='+encodeURIComponent(s.orderId)+'&view=funds'}>订单资金工作台</a>核对。</p>}
 </section>}
 {s.reason==='CUSTOMER_SCENE'&&(s.fulfillmentCaseId?<Link view={caseRoute} id={s.fulfillmentCaseId} onOpenRecord={onOpenRecord}>处理履约异常</Link>:write&&s.confirmedOutboundQuoteId&&<button className="button" disabled={work.locked} onClick={()=>submit('exception','建立履约异常记录',{})}>建立履约异常记录</button>)}
 {!changes.value?<ReadState {...changes}/>:<><h3>履约中补充约定</h3>{changes.value.items.map(c=><section key={c.id}><strong>{nameOf(c.kind)} · {nameOf(c.status)}</strong><p>{c.reason} · 报价 {c.quoteId}</p><p>冻结摘要 {c.commercialHash}</p>{typeof c.template?.body==='string'&&<details><summary>补充报价与签署正文 · v{c.template.version}</summary><p>{c.template.body}</p></details>}<ContractLink orderId={s.orderId} id={c.contractId}/><Facts items={[[ '原定返程',date(c.previousReturnAt)],['变更返程',date(c.returnAt)],['延长期费用',money(c.charge?.amountFen)],['生效时间',date(c.effectiveAt)],['新主驾标准',c.replacementPromise?.conditionStandard]]}/><Blockers items={c.blockers}/>
 {write&&!s.closedAt&&['AWAITING_CONFIRMATION','AWAITING_SIGNATURE'].includes(c.status)&&<Form title="撤回待办约定" fields={[{key:'reason',label:'撤回原因'}]} locked={work.locked} submit={v=>submit('amendments/'+encodeURIComponent(c.id)+'/cancel','撤回待办约定',v)}/>}</section>)}
 {write&&s.status==='APPLIED'&&!s.closedAt&&s.effectiveReturnDisposition==='RESTORE_MAINCAR'&&!changes.value.items.some(c=>!['APPLIED','CANCELLED','REJECTED'].includes(c.status))&&<Amend work={work} submit={v=>submit('amendments','发布补充约定',v)}/>}</>}
 </article>;
}
function Amend({work,submit}:{work:Work;submit:(v:Row)=>unknown}){
 const offers=usePublishedOffers();if(!offers.value)return <ReadState {...offers}/>;
 return <Form title="发布补充约定" locked={work.locked} fields={v=>[{key:'kind',label:'变更事项',options:options(['RETURN_EXTENSION','PERMANENT_MAINCAR_CHANGE'])},{key:'reason',label:'原因'},...(v.kind==='RETURN_EXTENSION'?[{key:'returnAt',label:'新的返程时间',type:'time'},{key:'chargeStartAt',label:'收费起点（可选）',type:'time',optional:true}]:v.kind==='PERMANENT_MAINCAR_CHANGE'?[{key:'offerVersionId',label:'新主驾承诺',options:offerOptions(offers.value!)}]:[])] as Field[]} submit={v=>submit(v.kind==='RETURN_EXTENSION'?{kind:v.kind,reason:v.reason,returnAt:iso(v.returnAt),...(v.chargeStartAt?{chargeStartAt:iso(v.chargeStartAt)}:{})}:v)}/>;
}
function QuoteForm({s,work,preferredSceneVehicleId}:{s:Row;work:Work;preferredSceneVehicleId?:string}){
 const cars=useDirectory<SceneCar>('/admin/vehicles','vehicles.read'),offer=useDocument<Row>(addr(offersPath,s.sceneOfferVersionId),'luxury.read');
 if(!cars.value)return <ReadState {...cars}/>;if(!offer.value)return <ReadState {...offer}/>;
 const target=offer.value,modelStock=s.reason==='CUSTOMER_SCENE'&&typeof (target.segmentedPolicy?.scarceVehicle??target.scarceVehicle)==='boolean';
 const scope=s.reason==='CUSTOMER_SCENE'?s.effectiveMainCarSnapshot?.sceneModelDefinitionIds:undefined;
 const allowedModels=Array.isArray(scope)?new Set<string>(scope):undefined;
 const ownVehicles=new Set(s.quote?.vehicles?.map((car:Row)=>car.vehicleId));
 const scene=carOptions(cars.value.filter(car=>{
  const matches=target.vehicleIds?.includes(car.id)||(modelStock&&target.modelDefinitionIds?.includes(car.modelDefinitionId));
  return matches&&(!allowedModels||allowedModels.has(car.modelDefinitionId))&&
   (ownVehicles.has(car.id)||car.status==='PUBLISHED'&&car.catalogPublished&&!car.reservedOrderId&&!car.holdId);
 }));
 const mainIds=new Set(s.effectiveMainCarSnapshot?.models?.map((m:Row)=>m.id));
 const returning=carOptions(cars.value.filter(c=>mainIds.has(c.modelDefinitionId)));
 const picked=scene.some(option=>option.value===preferredSceneVehicleId)?preferredSceneVehicleId:undefined;
 if(!scene.length)return <p role="status">当前没有可分配的场景实车。车辆实际释放后可重新核对档期并报价。</p>;
 const r4=requiresMainCarDisclosure(s.documentRelease)&&s.reason==='CUSTOMER_SCENE';
 // Switching vehicles must not carry insurance facts from another vehicle into this quote.
 const disclosureKey=(key:string,id:string)=>key+'@'+id;
 return <Form key={s.id+':'+s.revision} title="发布完整报价" locked={work.locked} fields={v=>{
 const end=v.endAt??inputDate(s.endAt),restore=!!end&&Date.parse(iso(end))<Date.parse(s.serviceEndAt);
 const vehicle=v.sceneVehicleId??picked;
 const previous=vehicle&&s.quote?.vehicles?.some((car:Row)=>car.role==='OUTBOUND'&&car.vehicleId===vehicle)?s.quote.r4Disclosure:undefined;
 return [{key:'startAt',label:'计划出程',type:'time',value:inputDate(s.startAt)},{key:'endAt',label:'计划结束',type:'time',value:inputDate(s.endAt)},{key:'sceneVehicleId',label:'场景实车与 VIN',options:scene,value:picked},
 ...(restore?[{key:'returnVehicleId',label:'返程实车与 VIN',options:returning.filter(o=>o.value!==(v.sceneVehicleId??picked))}]:[]),{key:'region',label:'交接区域',options:[{value:'INSIDE_OUTER_RING',label:'外环以内'},{value:'OUTSIDE_OUTER_RING',label:'外环以外'}]},
 {key:'distanceMeters',label:'核定运距（米）',type:'integer'},{key:'distanceEvidenceId',label:'本次运距依据',type:'file'},{key:'expiresAt',label:'报价截止',type:'time'},
 ...(r4&&vehicle?r4InsuranceFields.map(({key,label})=>({key:disclosureKey(key,vehicle),label,value:savedR4Text(previous?.[key])})):[])];
 }} submit={v=>{
  const disclosure=r4?Object.fromEntries(r4InsuranceFields.map(({key})=>[key,v[disclosureKey(key,v.sceneVehicleId)]])):{};
  const body=buildSceneQuote({...v,...disclosure},s.revision,s.serviceEndAt,s.reason,Date.now(),s.documentRelease);
  return command(work,addr(scenarios,s.id,'quote'),'发布完整报价',body,addr(scenarios,s.id));
 }}>{s.reason==='CUSTOMER_SCENE'&&<p>客户预约须为3至14个完整24小时。</p>}
 {r4?<p>选定场景实车后，核对本次保险披露材料和接收记录，每项最多 500 字。</p>:null}
 <p>报价变更后须由客户重新确认，实车占用以发布结果为准。</p></Form>;
}
