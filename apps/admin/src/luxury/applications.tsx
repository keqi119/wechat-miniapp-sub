import {useCallback,useEffect,useRef,useState,type ReactNode} from 'react';
import {RefreshCw} from 'lucide-react';
import {api,can,money} from '../core';
import {ErrorNotice} from '../ui';
import {MatchedCar} from './matched-car';
import {firstVehiclePayload} from '../luxury-command';
import type {Goods} from '../goods-model';
import {closeRecordLocation,listLocationState,openRecordLocation,processHref,processReturnTarget,recordLocation,rememberListPosition,rememberProcessPosition,restoreListPosition,returnToProcess,syncListLocation} from '../process-navigation';
import {RecordWorkspaceShell} from '../record-workspace-shell';
import {ResourceListLayout} from '../resource-list-layout';
import {carLabel,itemPath,mainCarRights,matchingPlans,modelLabel,offersPath,requestsPath,requestStatus,statusNames,type Car,type MainRequest,type Offer} from './models';
import {directory,Gate,Pager,ReadState,StatusFilter,useQueue,useRead,type Action,type Execute} from './workspace';
import {prepaidTerms} from './maincar-prepaid';
import {MainCarPrepaidSummary} from './maincar-prepaid-summary';

const statuses=['SUBMITTED','IN_REVIEW','FIRST_VEHICLE_CONFIRMED','CANCELLED','REJECTED'];
const confirmPath=(id:string)=>itemPath(requestsPath,id)+'/confirm-first-vehicle';
const linkedApplication=(id:string,hash:string)=>processHref('#applications?record='+encodeURIComponent(id),hash);
const handledConfirmations=new WeakSet<Action>();

function RequestPrice({row}:{row:MainRequest}){
 const terms=prepaidTerms(row.offerSnapshot,row.requestedMonths);
 if(!terms)return <>{money(row.offerSnapshot.monthlyFeeAmount)}</>;
 if(!terms.ok)return <span title={terms.message}>计费资料待核对</span>;
 return <>{terms.months} 个月 · 首月 {money(terms.firstMonthRentFen)}</>;
}

export function MainCarApplicationsPage({embedded=false}:{embedded?:boolean}){return <Gate><Applications embedded={embedded}/></Gate>;}
function Applications({embedded}:{embedded:boolean}){
 const [hash,setHash]=useState(()=>window.location.hash);
 useEffect(()=>{
  const sync=()=>setHash(window.location.hash);
  const events=['hashchange','process-location','popstate'];
  for(const event of events)window.addEventListener(event,sync);
  return()=>{for(const event of events)window.removeEventListener(event,sync);};
 },[]);
 const id=new URLSearchParams(hash.split('?')[1]).get('record')||'';
 const query=listLocationState(hash),{page}=query;
 const status=statuses.includes(query.status)?query.status:'';
 const user=api.session?.user,userId=user?.id||'';
 const canOpenApplications=can(user?.permissions??[],'applications.read');
 const q=useQueue<MainRequest>(requestsPath,status,page,{detailOnly:embedded});
 useEffect(()=>{if(!id)return restoreListPosition(userId,hash);},[id,userId,hash]);
 const returnTarget=processReturnTarget(hash);
 const open=(record:string)=>{
  if(q.locked)return;
  rememberListPosition(userId,hash);
  openRecordLocation(record);
 };
 const back=()=>{
  if(q.locked)return;
  if(returnTarget)returnToProcess(userId);
  else closeRecordLocation();
 };
 const list=q.list.value;
 return <>
  {!embedded&&<div className="resource-list-host" hidden={!!id}>
   <ResourceListLayout title="豪车主驾申请" count={list?.total}
    actions={<button type="button" className="button" disabled={q.locked} onClick={q.refresh}><RefreshCw size={16}/>刷新列表</button>}
    toolbar={<div className="table-toolbar"><StatusFilter status={status} values={statuses} disabled={q.locked} onChange={value=>syncListLocation({...query,status:value,page:1})}/></div>}
    pagination={list&&<Pager page={page} total={list.total} locked={q.locked} change={next=>syncListLocation({...query,page:next})}/>}>
    {!id&&q.notice}
    {!list?<ReadState {...q.list}/>:list.items.length?
     <div className="table-scroll"><table>
      <thead><tr><th>申请商品</th><th>客户</th><th>意向起始日</th><th>订阅周期与月费</th><th>状态</th><th>操作</th></tr></thead>
      <tbody>{list.items.map(row=><tr key={row.id}>
       <td>{row.offerSnapshot.title}</td><td>{row.customerId}</td><td>{String(row.requestedStartDate).slice(0,10)}</td>
       <td><RequestPrice row={row}/></td><td>{requestStatus(row.status,row.application)}</td>
       <td><div className="luxury-admin-actions">
        <button type="button" className="text-button" disabled={q.locked} onClick={()=>open(row.id)}>查看申请</button>
        {!q.locked&&canOpenApplications&&row.applicationId&&<a className="text-button" href={linkedApplication(row.applicationId,recordLocation(hash,row.id))} onClick={()=>rememberListPosition(userId,hash)}>关联申请</a>}
       </div></td>
      </tr>)}</tbody>
     </table></div>:<p className="workspace-read-notice">当前状态下暂无主驾申请。</p>}
   </ResourceListLayout>
  </div>}
  {id&&<Detail key={id+':'+q.refreshVersion} id={id} hash={hash} locked={q.locked} execute={q.execute} completedAction={q.completedAction}
   notice={q.notice} back={back} backLabel={returnTarget?'返回上一步':'返回列表'} refresh={q.refresh}/>}
 </>;
}
function Detail({id,hash,locked,execute,completedAction,notice,back,backLabel,refresh}:{id:string;hash:string;locked:boolean;execute:Execute;completedAction?:Action;notice:ReactNode;back:()=>void;backLabel:string;refresh:()=>void}){
 const read=useCallback(async()=>{
  const result=await api.request<MainRequest>(itemPath(requestsPath,id),{permission:'luxury.read'});
  if(result?.id!==id)throw Error('申请记录不匹配，请重新读取');
  if(!Number.isSafeInteger(result.revision)||result.revision<0)throw Error('申请版本无效，请重新读取');
  return result;
 },[id]);
 const detail=useRead(read),r=detail.value;
 const user=api.session?.user;
 const href=r?.applicationId&&can(user?.permissions??[],'applications.read')?linkedApplication(r.applicationId,hash):'';
 useEffect(()=>{
  if(locked||!href||!completedAction||completedAction.path!==confirmPath(id)||handledConfirmations.has(completedAction)||window.location.hash!==hash)return;
  handledConfirmations.add(completedAction);
  rememberProcessPosition(user?.id||'');
  window.location.hash=href;
 },[completedAction,hash,href,id,locked,user?.id]);
 return <RecordWorkspaceShell title="豪车主驾申请详情" subtitle={r?.offerSnapshot.title} status={r&&requestStatus(r.status,r.application)}
  onBack={back} backLabel={backLabel} backDisabled={locked}
  actions={<button type="button" className="button" disabled={locked} onClick={refresh}><RefreshCw size={16}/>刷新详情</button>}>
  <div className="detail-workspace detail-workspace-page"><div className="detail-panel-scroll">
   {notice&&<div className="workspace-read-notice">{notice}</div>}
   <div className="detail-tab-panel">
    {r?<ApplicationDetails request={r} href={href} locked={locked} execute={execute}/>:<ReadState {...detail}/>}
   </div>
  </div></div>
 </RecordWorkspaceShell>;
}
function ApplicationDetails({request:r,href,locked,execute}:{request:MainRequest;href:string;locked:boolean;execute:Execute}){
 const [action,setAction]=useState('IN_REVIEW'),[note,setNote]=useState('');
 const snap=r.offerSnapshot,plan=r.application?.finalPlan;
 const prepaid=prepaidTerms(snap,r.requestedMonths);
 const writable=mainCarRights(api.session?.user).write&&!r.applicationId&&['IN_REVIEW','SUBMITTED'].includes(r.status);
 return <>
  <h2 className="detail-section-title">申请信息</h2>
  <MainCarPrepaidSummary terms={prepaid}/>
  <dl className="domain-facts">
   <div><dt>意向起始日</dt><dd>{String(r.requestedStartDate).slice(0,10)}</dd></div>
   {!prepaid&&snap.schema==='LUXURY_MAINCAR_SEGMENTED_V1'&&<div><dt>本次用车月数</dt><dd>{r.requestedMonths}个月</dd></div>}
   <div><dt>客户</dt><dd><a href={'#customers?record='+encodeURIComponent(r.customerId)}>核对客户资料</a></dd></div>
   <div><dt>车型与年款</dt><dd>{snap.models.map(modelLabel).join('、')} · {snap.yearMin}–{snap.yearMax} 款</dd></div>
   {prepaid?<div><dt>锁定月费</dt><dd>{money(snap.monthlyFeeAmount)}</dd></div>:<div><dt>冻结费用与期限</dt><dd>月费 {money(snap.monthlyFeeAmount)} · 保证金 {money(snap.depositAmount)} · {snap.schema==='LUXURY_MAINCAR_SEGMENTED_V1'?`12个月内可用${snap.months}个月，最低付费3个月`:`${snap.months}个月`}</dd></div>}
   <div><dt>里程规则</dt><dd>{snap.schema==='LUXURY_MAINCAR_SEGMENTED_V1'?`每服务月 ${snap.mileagePolicy.monthlyAllowanceKm} 公里，不结转`:`每 ${snap.mileagePolicy.quarterMonths} 个月 ${snap.mileagePolicy.quarterAllowanceKm} 公里`} · 超里程 {money(snap.excessMileagePriceAmount)}/公里</dd></div>
   <div><dt>车况与限制</dt><dd>{snap.conditionStandard} · {snap.specialRestrictions}</dd></div>
   <div><dt>风险审核</dt><dd>{plan?(statusNames[plan.reviewStatus]||plan.reviewStatus||'待核对'):'尚无最终方案'}{r.application&&' · '+r.application.statusText}</dd></div>
   <div><dt>交易条件</dt><dd>{r.orderReadiness.ready?'已就绪':r.orderReadiness.blockers.map(b=>b.message).join('、')||'待核对'}</dd></div>
   {r.note&&<div><dt>审核记录</dt><dd>{r.note}</dd></div>}
  </dl>
  {href&&!locked&&<a className="button" href={href} onClick={()=>rememberProcessPosition(api.session?.user.id||'')}>进入关联申请与最终方案</a>}
  {writable&&<section className="domain-command">
   <h2 className="detail-section-title">办理申请</h2>
   <div className="domain-form-grid"><label className="domain-field">办理事项<select value={action} disabled={locked} onChange={e=>setAction(e.target.value)}>
    <option value="IN_REVIEW">{r.status==='SUBMITTED'?'受理申请':'更新审核记录'}</option>
    {r.status==='IN_REVIEW'&&<option value="CONFIRM" disabled={prepaid?.ok===false}>确认首车</option>}
    <option value="REJECTED">拒绝申请</option>
   </select></label></div>
   {action==='CONFIRM'?<ConfirmCar request={r} execute={execute} locked={locked||prepaid?.ok===false}/>:<form onSubmit={e=>{
    e.preventDefault();
    if(locked||!note.trim())return;
    void execute({path:itemPath(requestsPath,r.id)+'/review',readPath:requestsPath,body:{revision:r.revision,decision:action,note:note.trim()},label:'保存审核决定'});
   }}>
    <label className="domain-field">审核说明<textarea required maxLength={500} disabled={locked} value={note} onChange={e=>setNote(e.target.value)}/></label>
    <div className="form-footer"><button className="button primary" disabled={locked||!note.trim()}>{action==='REJECTED'?'拒绝此申请':'保存审核记录'}</button></div>
   </form>}
  </section>}
 </>;
}
function ConfirmCar(props:{request:MainRequest;locked:boolean;execute:Execute}){
 if(props.request.stockMode==='MODEL')return <MatchedCar key={props.request.id} {...props}/>;
 return <SelectedCar {...props}/>;
}
function SelectedCar({request,locked,execute}:{request:MainRequest;locked:boolean;execute:Execute}){
 const offerId=request.offerSnapshot.offerVersionId;
 const read=useCallback(async()=>{
  const [offer,cars]=await Promise.all([api.request<Offer>(itemPath(offersPath,offerId),{permission:'luxury.read'}),directory<Car>('/admin/vehicles','vehicles.read')]);
  if(offer?.id!==offerId||!offer.productVersionId)throw Error('来源商品不匹配，请重新读取');
  return {offer,cars:cars.filter(c=>offer.vehicleIds.includes(c.id)&&!c.virtualAcceptanceScopeId&&offer.modelDefinitionIds.includes(c.modelDefinitionId))};
 },[offerId]);
 const sources=useRead(read),[vehicle,setVehicle]=useState('');
 if(!sources.value)return <ReadState {...sources}/>;
 return <><label className="domain-field">实际首车<select value={vehicle} disabled={locked} onChange={e=>setVehicle(e.target.value)}><option value="">选择符合承诺的实际车辆</option>{sources.value.cars.map(c=><option value={c.id} key={c.id}>{carLabel(c)}</option>)}</select></label>
 {!sources.value.cars.length&&<p>此商品范围内无可选实车，请核对<a href="#vehicles">车辆台账</a>。</p>}
 {vehicle&&<PlanSelection key={vehicle} vehicle={vehicle} source={sources.value.offer.productVersionId} request={request} execute={execute} locked={locked}/>}</>;
}
function PlanSelection({vehicle,source,request,execute,locked}:{vehicle:string;source:string;request:MainRequest;execute:Execute;locked:boolean}){
 const read=useCallback(async()=>{
  const [car,goods]=await Promise.all([api.request<Car>(itemPath('/admin/vehicles',vehicle),{permission:'vehicles.read'}),directory<Goods>('/admin/goods?vehicleId='+encodeURIComponent(vehicle),'goods.read')]);
  if(car.id!==vehicle||!Number.isInteger(car.revision))throw Error('车辆资料或版本无效，请重新读取');
  return {car,plans:matchingPlans(goods,vehicle,source)};
 },[vehicle,source]);
 const data=useRead(read),[selected,setSelected]=useState(''),[error,setError]=useState<unknown>(),[busy,setBusy]=useState(false);
 const mounted=useRef(false);
 useEffect(()=>{mounted.current=true;return()=>{mounted.current=false;};},[]);
 async function confirm(){
  if(busy||locked||!data.value?.plans.some(p=>p.subscriptionPlanId===selected))return;
  const initialHash=window.location.hash;
  setBusy(true);setError(undefined);
  try{
   const fresh=await api.request<Car>(itemPath('/admin/vehicles',vehicle),{permission:'vehicles.read'});
   if(!mounted.current||window.location.hash!==initialHash)return;
   if(fresh.id!==vehicle||fresh.revision!==data.value.car.revision){setSelected('');data.retry();throw Error('车辆资料已变化，请重新核对并选择方案');}
   await execute({path:confirmPath(request.id),readPath:itemPath(requestsPath,request.id),fixedRead:true,body:firstVehiclePayload(request,fresh,selected),label:'确认实际首车'});
  }catch(e){if(mounted.current)setError(e);}finally{if(mounted.current)setBusy(false);}
 }
 const terms=prepaidTerms(request.offerSnapshot,request.requestedMonths);
 return <>{error?<ErrorNotice error={error}/>:null}{!data.value?<ReadState {...data}/>:<><label className="domain-field">对应已上架套餐<select value={selected} disabled={locked||busy} onChange={e=>setSelected(e.target.value)}><option value="">选择实际车辆套餐</option>{data.value.plans.map(g=><option key={g.id} value={g.subscriptionPlanId}>{g.productVersion.name} · {money(terms?.ok?terms.firstMonthRentFen:g.plan.monthlyFeeAmount)}/月 · {terms?.ok?`客户选定 ${terms.months} 个月`:`${g.plan.months} 个月`}</option>)}</select></label>
 {!data.value.plans.length&&<p>请在<a href="#goods">车辆基本套餐</a>核对本车与冻结来源版本的商品上架状态。</p>}
 <p>车辆资料版本 {data.value.car.revision} · 确认后创建关联申请并占用实车。</p><div className="form-footer"><button type="button" className="button primary" disabled={locked||busy||!selected} onClick={()=>void confirm()}>确认首车并转入申请</button></div></>}</>;
}
