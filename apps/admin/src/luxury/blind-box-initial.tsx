import {useCallback,useEffect,useRef,useState,type FormEvent} from 'react';
import {api,can,date,money,type Page} from '../core';
import {GuidanceLink,resourceHref} from '../guidance-link';
import {LuxuryCommand} from '../luxury-command';
import {ErrorNotice,Status} from '../ui';
import {intentUiLease,pendingIntentCurrent,releasePendingIntent,resetPendingIntent,runPendingIntent,sessionPendingIntent,subscribePendingIntent} from '../session-pending-intents';
import {Pager,ReadState,useRead} from './workspace';

const requestsPath='/admin/luxury/blind-box/requests';
const reservationsPath='/admin/luxury/blind-box/reservations';
const luxuryAppId='wxc7275031f0e23983';
const statusNames={
 SUBMITTED:'待接单',IN_REVIEW:'审核中',NEEDS_INFO:'待补资料',QUOTED:'待客户确认',CONFIRMED:'已建单',REJECTED:'未通过',CANCELLED:'已取消',
} as const;
const candidateStatuses:Record<string,string>={DRAFT:'待风险审核',APPROVED:'风险审核通过',NEEDS_INFO:'待补资料',REJECTED:'审核未通过'};
type RequestStatus=keyof typeof statusNames;
const termLabels={customerAddress:'承租人联系地址',handoverLocation:'首次交付地点',platformContact:'平台服务联系方式',payee:'收款权利人',collectionAgent:'代收主体（无代收填“无”）',refundPayer:'退款义务人',refundAgent:'代退主体（无代退填“无”）',channel:'收退款渠道',authorityReference:'收退款授权依据'} as const;
type TermKey=keyof typeof termLabels;
type OrderTerms=Record<TermKey,string>&{totalMonths:number};
type InitialRequest={
 ruleVersionId?:string;orderTerms?:OrderTerms;
 id:string;revision:number;status:RequestStatus;customerId:string;packageName:string;poolVersionId:string;packageHash:string;
 requestedStartDate:string;segmentMonths:number;note:string;createdAt:string;orderId:string|null;orderStatus:string|null;applicationId:string|null;
 applicationStatus:string|null;reservationId:string|null;reservation:{id:string;status:string;revision:number;expiresAt:string}|null;
 candidate:{id:string;revision:number;commercialHash:string;reviewStatus:string;creditVerificationId:string|null}|null;
 quoteHash:string|null;quote:{monthlyFen:number;segmentRentFen:number;depositFen:number;totalFen:number;lessorName:string;startsAt:string;endsAt:string;expiresAt:string}|null;
};
type Reservation={
 id:string;customerId:string;appId:string;poolVersionId:string;packageHash:string;vehicleId:string;status:string;revision:number;
 segmentMonths:number;startsAt:string;endsAt:string;expiresAt:string;orderId:string|null;allocationId:string|null;
};
type Work={kind:'review'|'reservation'|'candidate'|'quote'|'create';request:InitialRequest;label:string;body:Record<string,unknown>};
const id=(value:unknown):value is string=>typeof value==='string'&&!!value.trim()&&value.length<=128&&!value.includes('\0');
const digest=(value:unknown)=>typeof value==='string'&&/^[a-f0-9]{64}$/.test(value);
const revision=(value:unknown)=>typeof value==='number'&&Number.isSafeInteger(value)&&value>=0;
const at=(base:string,value:string)=>base+'/'+encodeURIComponent(value);
const selectedRequest=()=>new URLSearchParams(window.location.hash.split('?')[1]).get('boxRequest')||'';
const canReserve=(row:InitialRequest)=>row.status==='IN_REVIEW'&&!row.reservationId&&!row.applicationId&&!row.orderId;
const held=(row:InitialRequest,now=Date.now())=>row.reservation?.status==='HELD'&&Date.parse(row.reservation.expiresAt)>now;
const sameSource=(next:InitialRequest,prior:InitialRequest)=>next.id===prior.id&&next.customerId===prior.customerId&&
 next.poolVersionId===prior.poolVersionId&&next.packageHash===prior.packageHash&&next.segmentMonths===prior.segmentMonths;

function validateRequest(row:InitialRequest,expected?:string){
 if(!id(row?.id)||expected!==undefined&&row.id!==expected||!revision(row.revision)||!Object.hasOwn(statusNames,row.status)||
  !id(row.customerId)||!id(row.poolVersionId)||!digest(row.packageHash)||typeof row.packageName!=='string'||
  !Number.isSafeInteger(row.segmentMonths)||row.segmentMonths<1||row.segmentMonths>12||
  !/^\d{4}-\d{2}-\d{2}$/.test(row.requestedStartDate)||row.reservation&&row.reservation.id!==row.reservationId){
  throw Error('盲盒申请来源或版本无法核对，请重新读取。');
 }
 return row;
}
function beijing(value:string){
 const parsed=new Date(value+':00Z');
 if(!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(value)||!Number.isFinite(+parsed)||parsed.toISOString().slice(0,16)!==value){
  throw Error('请完整填写有效的北京时间。');
 }
 return value+':00+08:00';
}
export function drawTierSummary(row:InitialRequest){
 if(row.ruleVersionId!=='BLIND_BOX_FLEX_30D_V1')return null;
 if(![3,6,12].includes(row.segmentMonths))throw Error('订阅档位已变化，请重新读取。');
 return {days:30*row.segmentMonths,validity:row.segmentMonths===12?15:12};
}

export function reservationCreateBody(row:InitialRequest,vehicleInput:string,startInput:string,expiryInput:string,now=Date.now()){
 validateRequest(row);
 drawTierSummary(row);
 if(!canReserve(row))throw Error('请重新读取本单可预留的审核状态。');
 const vehicleId=vehicleInput.trim(),startsAt=beijing(startInput),expiresAt=beijing(expiryInput);
 if(!id(vehicleId))throw Error('请从年度库存核对并填写预留实车编号。');
 if(Date.parse(expiresAt)<=now||Date.parse(expiresAt)>Date.parse(startsAt))throw Error('预留截止须晚于当前时间，并且不晚于用车开始时间。');
 return {customerId:row.customerId,poolVersionId:row.poolVersionId,packageHash:row.packageHash,
  segmentMonths:row.segmentMonths,vehicleId,startsAt,expiresAt};
}
export function requireMatchingReservation(row:Reservation,request:InitialRequest,selectedId:string,now=Date.now()){
 if(!row||!id(row.id)||row.id!==selectedId||row.customerId!==request.customerId||row.appId!==luxuryAppId||
  row.poolVersionId!==request.poolVersionId||row.packageHash!==request.packageHash||row.segmentMonths!==request.segmentMonths||
  (drawTierSummary(request)&&Date.parse(row.endsAt)-Date.parse(row.startsAt)!==720*3600000)||
  row.status!=='HELD'||!revision(row.revision)||!id(row.vehicleId)||row.orderId!==null||row.allocationId!==null||
  !(Date.parse(row.expiresAt)>now&&Date.parse(row.expiresAt)<=Date.parse(row.startsAt)&&Date.parse(row.startsAt)<Date.parse(row.endsAt))){
  throw Error('当前预留与本申请来源不一致，或已到期、已关联订单。');
 }
 return row;
}
export function verifyInitialReadback(row:InitialRequest,work:Work){
 const source=work.request;
 const matched=sameSource(row,source)&&row.revision>source.revision&&(
  work.kind==='review'&&row.status===work.body.decision&&row.note===work.body.note||
  work.kind==='reservation'&&row.reservationId===work.body.reservationId&&id(row.applicationId)||
  work.kind==='candidate'&&row.status==='IN_REVIEW'&&row.applicationId===source.applicationId&&row.reservationId===source.reservationId&&
   !!row.candidate&&row.candidate.id!==source.candidate?.id&&row.candidate.reviewStatus==='DRAFT'&&digest(row.candidate.commercialHash)||
  work.kind==='quote'&&row.status==='QUOTED'&&row.quoteHash===source.candidate?.commercialHash
 );
 if(!matched)throw Error('本次操作的回读结果尚未核对，请重新读取。');
 return row;
}
export function initialPlanActions(row:InitialRequest,canPrepare:boolean,now=Date.now()){
 const ready=row.status==='IN_REVIEW'&&held(row,now)&&id(row.applicationId);
 return {prepare:ready&&canPrepare,publish:ready&&row.applicationStatus==='AWAITING_CONFIRMATION'&&
  row.candidate?.reviewStatus==='APPROVED'&&digest(row.candidate.commercialHash)};
}
async function readRequest(id:string,signal?:AbortSignal){
 return validateRequest(await api.request<InitialRequest>(at(requestsPath,id),{permission:'luxury.read',signal}),id);
}
async function readReservation(id:string,row:InitialRequest){
 return requireMatchingReservation(await api.request<Reservation>(at(reservationsPath,id),{permission:'luxury.read'}),row,id);
}

function useCommands(write:boolean,refresh:()=>void){
 const [intent]=useState(()=>sessionPendingIntent<LuxuryCommand,Work>(requestsPath,()=>new LuxuryCommand()));
 const [,render]=useState(0);
 const [error,setError]=useState<unknown>();
 const mounted=useRef(false);
 useEffect(()=>{
  mounted.current=true;
  const unsubscribe=subscribePendingIntent(intent,()=>render(n=>n+1));
  return()=>{mounted.current=false;unsubscribe();releasePendingIntent(intent);};
 },[intent]);
 const phase=intent.command.phase;
 const locked=intent.busy||phase!=='idle';
 const visibleError=error||intent.error;
 async function execute(work:Work){
  if(!mounted.current||!pendingIntentCurrent(intent)||intent.busy||(!write&&intent.command.phase!=='readback'))return;
  if(intent.completed)resetPendingIntent(intent,()=>new LuxuryCommand());
  const saved=intent.command.hasPending&&intent.snapshot?intent.snapshot:work;
  const current=intentUiLease(intent,()=>mounted.current);
  const path=saved.kind==='create'?reservationsPath:at(requestsPath,saved.request.id)+'/'+saved.kind;
  setError(undefined);
  try{
   await runPendingIntent(intent,saved,()=>intent.command.execute(path,saved.body,async(url,options)=>{
    const result=await api.request<{id:string}>(url,options);
    if(saved.kind==='create'&&!id(result?.id))throw Error('预留编号尚未核实，请按原资料重试。');
    if(pendingIntentCurrent(intent))intent.resultId=result?.id;
    return result;
   },async()=>{
    if(saved.kind==='create'){
     if(!id(intent.resultId))throw Error('预留回读编号无效，请重新核对。');
     const row=await readReservation(intent.resultId,saved.request);
     if(row.vehicleId!==saved.body.vehicleId||Date.parse(row.startsAt)!==Date.parse(String(saved.body.startsAt))||
       Date.parse(row.expiresAt)!==Date.parse(String(saved.body.expiresAt)))throw Error('预留结果与本次实车或档期不一致。');
    }else verifyInitialReadback(await readRequest(saved.request.id),saved);
   }));
   if(current())refresh();
  }catch(e){if(current())setError(e);}
 }
 async function recheck(){
  if(!intent.snapshot)return;
  const current=intentUiLease(intent,()=>mounted.current);
  try{await readRequest(intent.snapshot.request.id);if(current()){resetPendingIntent(intent,()=>new LuxuryCommand());setError(undefined);refresh();}}
  catch(e){if(current())setError(e);}
 }
 const notice=<>{visibleError?<ErrorNotice error={visibleError}/>:null}
  {intent.snapshot&&phase!=='idle'?<p role="status">{intent.snapshot.label} · {phase==='conflict'?'申请资料已变化。':phase==='readback'?'已提交，结果待回读。':'结果未知，已保留原请求。'}{' '}
   <button type="button" className="button" disabled={intent.busy} onClick={()=>phase==='conflict'?void recheck():void execute(intent.snapshot!)}>
    {phase==='conflict'?'重新核对':phase==='readback'?'重新回读':'按原请求重试'}</button></p>:null}
  {intent.completed&&intent.snapshot?<p role="status">{intent.snapshot.label}已保存并回读。{intent.snapshot.kind==='create'?<> 预留编号 <code>{intent.resultId}</code>，核对后可关联至本申请。</>:null}</p>:null}</>;
 const creation=intent.completed&&intent.snapshot?.kind==='create'?{requestId:intent.snapshot.request.id,id:intent.resultId}:undefined;
 return {locked,notice,execute,creation};
}

export function BlindBoxInitialQueue({refreshVersion,write,onLockedChange,intake=false,detailId}:{detailId?:string;intake?:boolean;refreshVersion:number;write:boolean;onLockedChange:(value:boolean)=>void}){
 const [current,setSelected]=useState(selectedRequest);
 const selected=detailId||current;
 const [page,setPage]=useState(1),[status,setStatus]=useState(intake?'OPEN':''),[epoch,reload]=useState(0);
 const refresh=useCallback(()=>reload(n=>n+1),[]);
 const commands=useCommands(write,refresh);
 useEffect(()=>{onLockedChange(commands.locked);return()=>onLockedChange(false);},[commands.locked,onLockedChange]);
 useEffect(()=>{
  const sync=()=>setSelected(selectedRequest());
  window.addEventListener('hashchange',sync);
  window.addEventListener('process-location',sync);
  return()=>{window.removeEventListener('hashchange',sync);window.removeEventListener('process-location',sync);};
 },[]);
 const list=useRead(useCallback(async(signal?:AbortSignal)=>{
  if(detailId)return {items:[],page:1,pageSize:20,total:0};
  const query=new URLSearchParams({page:String(page),pageSize:'20',...(status==='OPEN'?{queue:'open'}:status?{status}:{})});
  const result=await api.request<Page<InitialRequest>>(requestsPath+'?'+query,{permission:'luxury.read',signal});
  if(!Array.isArray(result?.items)||result.page!==page||result.pageSize!==20||!revision(result.total)||
    result.items.length>result.pageSize||new Set(result.items.map(row=>validateRequest(row).id)).size!==result.items.length){
   throw Error('盲盒申请列表暂无法核对，请重新读取。');
  }
  return result;
 },[epoch,page,refreshVersion,status,detailId]));
 const detail=useRead(useCallback((signal?:AbortSignal)=>selected?readRequest(selected,signal):Promise.resolve(null),[epoch,refreshVersion,selected]));
 function choose(value:string){
  if(commands.locked)return;
  const [route,query]=window.location.hash.split('?'),params=new URLSearchParams(query);
  if(value)params.set('boxRequest',value);else params.delete('boxRequest');
  window.history.replaceState(window.history.state,'',route+'?'+params);
  setSelected(value);
 }
 return <section className={intake&&!selected?'mc-board':'luxury-workbench-card'} aria-label="豪车抽卡订阅申请">
  <header><h2>豪车抽卡订阅申请</h2><div className="luxury-workbench-row-actions">
   {selected&&!detailId?<button type="button" className="button" disabled={commands.locked} onClick={()=>choose('')}>返回申请列表</button>:null}
   <button type="button" className="button" disabled={commands.locked} onClick={refresh}>刷新{selected?'申请':'列表'}</button>
  </div></header>
  {commands.notice}
  {selected?detail.value?<InitialDetail key={detail.value.id+':'+detail.value.revision} row={detail.value} write={write}
   locked={commands.locked} execute={commands.execute} createdId={commands.creation?.requestId===selected?commands.creation.id:undefined}/>:<ReadState {...detail}/>:
   <><div className={intake?'mc-search':undefined}><label htmlFor="draw-intake-status">申请状态</label><select id="draw-intake-status" value={status} disabled={commands.locked} onChange={e=>{setStatus(e.target.value);setPage(1);}}>
    <option value="OPEN">待办理</option><option value="">全部状态</option>{Object.entries(statusNames).map(([value,label])=><option key={value} value={value}>{label}</option>)}
   </select>{intake&&<span>共 {list.value?.total??'—'} 笔</span>}</div>
   {!list.value?<ReadState {...list}/>:list.value.items.length?<><div className={intake?'mc-grid':'luxury-publishing-table'}><table aria-label="豪车抽卡申请列表">
    <thead><tr><th scope="col">订阅包</th><th scope="col">客户编号</th><th scope="col">期望档期</th><th scope="col">申请状态</th><th scope="col">提交时间</th><th scope="col">操作</th></tr></thead>
    <tbody>{list.value.items.map(row=><tr key={row.id}><th scope="row">{row.packageName}</th><td>{row.customerId}</td><td>{row.requestedStartDate} · {row.segmentMonths} 个月</td>
     <td>{statusNames[row.status]}</td><td>{date(row.createdAt)}</td><td><button type="button" className="button" disabled={commands.locked} onClick={()=>choose(row.id)}>查看申请</button></td></tr>)}</tbody>
   </table></div><Pager page={page} total={list.value.total} locked={commands.locked} change={setPage}/></>:intake?<div className="mc-grid"><div className="mc-blank">{status==='OPEN'?<><strong>暂无待办理的抽卡申请</strong><br/>选择「全部状态」可查历史申请，已建单的业务可在「正式订单」中办理。</>:'当前状态暂无申请。'}</div></div>:<p>当前状态暂无申请。</p>}</>}
 </section>;
}

function InitialDetail({row,write,locked,execute,createdId}:{row:InitialRequest;write:boolean;locked:boolean;execute:(work:Work)=>Promise<void>;createdId?:string}){
 const [note,setNote]=useState(''),[confirmQuote,setConfirmQuote]=useState(false);
 const tier=drawTierSummary(row);
 const [inputs,setTerms]=useState<Partial<OrderTerms>>(()=>row.orderTerms??{});
 const terms=tier?{...inputs,totalMonths:row.segmentMonths}:inputs;
 const r4=!!tier||row.ruleVersionId==='BLIND_BOX_R4';
 const termKeys=Object.keys(termLabels) as TermKey[];
 const termsReady=!r4||(termKeys.every(key=>terms[key]?.trim())&&Number.isInteger(terms.totalMonths)&&terms.totalMonths!>=Math.max(3,row.segmentMonths)&&terms.totalMonths!<=12);
 const user=api.session?.user,permissions=user?.permissions||[];
 const reviewable=['SUBMITTED','IN_REVIEW','NEEDS_INFO','QUOTED'].includes(row.status);
 const {prepare:candidateReady,publish:quoteReady}=initialPlanActions(row,can(permissions,'applications.write'));
 function run(kind:Work['kind'],label:string,body:Work['body']={}){
  if(!write||locked)return;
  void execute({kind,request:row,label,body:{revision:row.revision,...body}});
 }
 const review=(decision:string,label:string)=>run('review',label,{decision,note:note.trim()});
 function prepareCandidate(){
  if(row.candidate?.reviewStatus==='APPROVED'&&!window.confirm('重新生成方案后，新版本需再次进行风险审核。继续吗？'))return;
  if(termsReady)run('candidate','准备风险审核方案',r4?{orderTerms:terms}:{});
 }
 return <>
  <div className="luxury-publishing-table"><table aria-label="盲盒申请资料"><tbody>
   <tr><th scope="row">订阅包</th><td>{row.packageName} · 版本 {row.poolVersionId}</td><th scope="row">状态</th><td>{statusNames[row.status]}</td></tr>
   <tr><th scope="row">客户编号</th><td>{row.customerId}</td><th scope="row">{tier?'订阅意向':'用车意向'}</th><td>{row.requestedStartDate} · {row.segmentMonths} 个月</td></tr>
   <tr><th scope="row">预留</th><td>{row.reservation?<>{row.reservation.id} · {held(row)?'已占位':'待核对'} · 截止 {date(row.reservation.expiresAt)}</>:'待关联'}</td>
    <th scope="row">关联记录</th><td className="luxury-workbench-row-actions">
     {row.applicationId&&can(permissions,'applications.read')?<GuidanceLink href={resourceHref('applications',row.applicationId,row.candidate?'risk':'credit')}>资格、信用与风险审核</GuidanceLink>:null}
     {row.orderId&&row.orderStatus?<Status value={row.orderStatus} resource="orders"/>:null}
     {row.orderId&&can(permissions,'orders.read')?<GuidanceLink href={resourceHref('orders',row.orderId,'contracts')}>关联订单与电子合同</GuidanceLink>:null}
     {!row.applicationId&&!row.orderId?'待生成':null}
    </td></tr>
   {row.note?<tr><th scope="row">客户可见说明</th><td colSpan={3}>{row.note}</td></tr>:null}
  </tbody></table></div>
  {tier?<p>首次实车交付起 {tier.validity} 个月内可用 {tier.days} 天。首车预留 720 小时，首期仅收首月订阅费及履约保证金。续费按累计使用天数办理。</p>:null}
  {row.quote?<p>{tier?'首月订阅费':'首段租金'} {money(row.quote.segmentRentFen)} · 保证金 {money(row.quote.depositFen)} · 合计 {money(row.quote.totalFen)} · 订阅合同出租方 {row.quote.lessorName} · {date(row.quote.startsAt)} 至 {date(row.quote.endsAt)} · 确认截止 {date(row.quote.expiresAt)}</p>:null}
  {write&&reviewable?<details className="luxury-workbench-guide" open={row.status==='SUBMITTED'||undefined}>
   <summary>申请审核</summary>
   <label>客户可见说明 <input maxLength={500} value={note} disabled={locked} onChange={e=>setNote(e.target.value)}/></label>
   <div className="luxury-workbench-row-actions">
    {row.status!=='IN_REVIEW'?<button type="button" className="button" disabled={locked} onClick={()=>review('IN_REVIEW','接单审核')}>接单审核</button>:null}
    <button type="button" className="button" disabled={locked||!note.trim()} onClick={()=>review('NEEDS_INFO','通知补充资料')}>通知补充资料</button>
    <button type="button" className="button" disabled={locked||!note.trim()} onClick={()=>review('REJECTED','驳回申请')}>驳回申请</button>
   </div>
  </details>:null}
  {write&&canReserve(row)?<ReservationEditor row={row} locked={locked} execute={execute} createdId={createdId}/>:null}
  {row.candidate?<p>候选方案第 {row.candidate.revision} 版 · {candidateStatuses[row.candidate.reviewStatus]||'状态待核对'}</p>:null}
  {r4&&write&&candidateReady?<fieldset className="luxury-workbench-guide"><legend>本单签约与交付参数</legend>
   <div className="form-grid">{termKeys.map(key=><label key={key}>{termLabels[key]}<input value={terms[key]??''} required maxLength={200} disabled={locked} onChange={e=>setTerms({...terms,[key]:e.target.value})}/></label>)}
   <label>{tier?'客户选定的订阅周期（月）':'总可用服务月'}<input type="number" required min={Math.max(3,row.segmentMonths)} max={12} value={terms.totalMonths??''} disabled={locked||!!tier} onChange={e=>setTerms({...terms,totalMonths:e.target.value===''?undefined:Number(e.target.value)})}/></label></div>
  </fieldset>:null}
  {write&&(candidateReady||quoteReady)?<div className="luxury-workbench-row-actions">
   {candidateReady?<button type="button" className="button" disabled={locked||!termsReady} onClick={prepareCandidate}>{row.candidate?'重新准备风险审核方案':'准备风险审核方案'}</button>:null}
   {quoteReady?(confirmQuote?<><span>发布后，客户可核对并确认本版报价。</span><button type="button" className="button primary" disabled={locked} onClick={()=>{setConfirmQuote(false);run('quote','发布客户报价');}}>确认发布</button>
    <button type="button" className="button" disabled={locked} onClick={()=>setConfirmQuote(false)}>收起</button></>:<button type="button" className="button primary" disabled={locked} onClick={()=>setConfirmQuote(true)}>发布客户报价</button>):null}
  </div>:null}
 </>;
}

function ReservationEditor({row,locked,execute,createdId}:{row:InitialRequest;locked:boolean;execute:(work:Work)=>Promise<void>;createdId?:string}){
 const [reservationId,setId]=useState(createdId||'');
 const [selected,setSelected]=useState<Reservation>();
 const [vehicle,setVehicle]=useState(''),[start,setStart]=useState(''),[expiry,setExpiry]=useState('');
 const [checking,setChecking]=useState(false),[error,setError]=useState<unknown>();
 useEffect(()=>{if(createdId){setId(createdId);setSelected(undefined);}},[createdId]);
 async function check(){
  const value=reservationId.trim();
  if(!id(value)||locked||checking)return;
  setChecking(true);setSelected(undefined);setError(undefined);
  try{setSelected(await readReservation(value,row));}
  catch(e){setError(e);}
  finally{setChecking(false);}
 }
 async function attach(){
  if(locked||checking||!selected)return;
  setChecking(true);setError(undefined);
  try{
   const current=await readReservation(selected.id,row);
   if(current.revision!==selected.revision)throw Error('预留版本已变化，请重新核对。');
   await execute({kind:'reservation',request:row,label:'关联预留档期',body:{revision:row.revision,reservationId:current.id,reservationRevision:current.revision}});
  }catch(e){setSelected(undefined);setError(e);}
  finally{setChecking(false);}
 }
 async function create(event:FormEvent){
  event.preventDefault();
  if(locked||checking)return;
  setChecking(true);setError(undefined);
  try{
   const body=reservationCreateBody(row,vehicle,start,expiry);
   const latest=await readRequest(row.id);
   if(!sameSource(latest,row)||latest.revision!==row.revision||!canReserve(latest))throw Error('申请来源已变化，请刷新后核对。');
   await execute({kind:'create',request:row,label:'创建签约前预留',body});
  }catch(e){setError(e);}
  finally{setChecking(false);}
 }
 return <details className="luxury-workbench-guide">
  <summary>核对并关联签约前预留</summary>
  {error?<ErrorNotice error={error}/>:null}
  <div className="luxury-workbench-row-actions">
   <label>预留编号 <input value={reservationId} maxLength={128} disabled={locked||checking} onChange={e=>{setId(e.target.value);setSelected(undefined);}}/></label>
   <button type="button" className="button" disabled={locked||checking||!reservationId.trim()} onClick={()=>void check()}>核对预留</button>
   {selected?<button type="button" className="button primary" disabled={locked||checking} onClick={()=>void attach()}>关联至本申请</button>:null}
  </div>
  {selected?<p>实车 {selected.vehicleId} · {date(selected.startsAt)} 至 {date(selected.endsAt)} · 预留截止 {date(selected.expiresAt)}</p>:null}
  <details className="luxury-workbench-guide"><summary>创建新预留</summary>
   <p>从 <GuidanceLink href="#luxury-inventory">豪车年度库存</GuidanceLink> 核对可覆盖全段的合格实车。建预留后，继续将预留编号关联至本申请。</p>
   <form onSubmit={create}>
    <fieldset className="luxury-package-fields" disabled={locked||checking}>
     <label>预留实车编号<input value={vehicle} maxLength={128} required onChange={e=>setVehicle(e.target.value)}/></label>
     <label>用车开始（北京时间）<input type="datetime-local" value={start} required onChange={e=>setStart(e.target.value)}/></label>
     <label>预留截止（北京时间）<input type="datetime-local" value={expiry} required onChange={e=>setExpiry(e.target.value)}/></label>
    </fieldset>
    <button type="submit" className="button" disabled={locked||checking||!vehicle.trim()||!start||!expiry}>创建预留</button>
   </form>
  </details>
 </details>;
}
