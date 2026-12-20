import {useCallback,useEffect,useRef,useState,type ReactNode} from 'react';
import {api,ApiError,type Page,type Session} from '../core';
import {ErrorNotice,Loading} from '../ui';
import {mainCarTerms,type TermMonthlyFees} from './term-pricing';
import {sameScope,verifyScopeWrite,type ScopeWrite} from './scene-scope-model';
import type {Offer} from './models';
import {LuxuryCommand} from '../luxury-command';
import {verifyPackageWrite,type PackageWriteReadback} from './blind-box-model';
import {sessionPendingIntent,subscribePendingIntent,pendingIntentCurrent,intentUiLease,runPendingIntent,releasePendingIntent,resetPendingIntent} from '../session-pending-intents';
import {itemPath,mainCarRights,statusNames} from './models';
import {cases,orderQueueKey,orderQueueQuery,scenarios,settlementRight,settlements,verifyOrderPage,verifyOrderRecord,verifySceneAmendments} from './scene-models';
import '../luxury-operations.css';
import './maincar.css';

export function Gate({children,finance=false}:{children:ReactNode;finance?:boolean}){
 const [epoch,setEpoch]=useState(0);
 useEffect(()=>{const changed=()=>setEpoch(v=>v+1);window.addEventListener('admin-session-change',changed);return()=>window.removeEventListener('admin-session-change',changed);},[]);
 return (finance?settlementRight(api.session?.user,false):mainCarRights(api.session?.user).read)?<div className="luxury-maincar" key={epoch}>{children}</div>:<p role="alert">当前账号无权读取豪车主驾业务。</p>;
}
export async function directory<T>(path:string,permission:string,signal?:AbortSignal):Promise<T[]>{
 const rows:T[]=[];
 for(let page=1;;page++){
  const part=await api.request<Page<T>>(path+(path.includes('?')?'&':'?')+'page='+page+'&pageSize=100',{permission,signal});
  if(!Array.isArray(part.items)||!Number.isSafeInteger(part.total))throw Error('目录响应无效，请重新读取');
  rows.push(...part.items);
  if(rows.length>=part.total)return rows;
  if(!part.items.length)throw Error('目录未读完整，请重新读取');
 }
}
// Key responses to the active selection so a previous record cannot flash or enable a write.
export function useRead<T>(load:(signal?:AbortSignal)=>Promise<T>){
 const [state,set]=useState<{load:typeof load;value?:T;error?:unknown}>();
 const [attempt,retry]=useState(0);
 useEffect(()=>{const controller=new AbortController();set(undefined);load(controller.signal).then(value=>{if(!controller.signal.aborted)set({load,value});},error=>{if(!controller.signal.aborted)set({load,error});});return()=>controller.abort();},[load,attempt]);
 return {...(state?.load===load?state:{}),retry:()=>retry(n=>n+1)};
}
export type Action={scopeWrite?:ScopeWrite;path:string;body:Record<string,unknown>;label:string;readPath:string;source?:boolean;release?:{r8?:{id:string;family?:string;version:number;scenes:string[];fees:TermMonthlyFees;deposits:TermMonthlyFees};expectedOfferId?:string;productId:string;versionId:string;vehicleIds:string[];stockMode?:'MODEL'|'SELECTED'};updatePricingDraftId?:string;reviewProductId?:string;fixedRead?:boolean;relatedReads?:string[];versionChange?:{productId:string;versionId:string;status:'SUSPENDED'|'PUBLISHED'};sourcePublication?:{productId:string;versionId:string};offerVoidId?:string;packageWrite?:PackageWriteReadback};
type PriceDraftRecord={id:string;versions?:Array<Record<string,unknown>&{
 id:string;version:number;revision:number;modelDefinitionIds?:string[];termMonthlyFees?:Record<string,number>;termDepositAmounts?:Record<string,number>;
}>};
function checkSavedPricing(record:PriceDraftRecord,action:Action,resultId:string|undefined){
 const reviewing=!!action.reviewProductId;
 const expected=reviewing?resultId:action.updatePricingDraftId;
 const row=record?.versions?.find(v=>v.id===expected);
 const input=action.body,ids=input.modelDefinitionIds as string[]|undefined;
 if(!expected||!row||record.id!==(action.reviewProductId??resultId)||row.status!=='DRAFT'||row.businessKind!=='LUXURY_MAINCAR'||
   !Number.isSafeInteger(row.revision)||!!action.updatePricingDraftId&&(expected!==action.updatePricingDraftId||row.revision<=Number(input.revision))||
   reviewing&&(!Number.isSafeInteger(row.version)||record.versions!.some(v=>v.version>row.version))||
   !['3','6','12'].every(n=>row.termMonthlyFees?.[n]===(input.termMonthlyFees as Record<string,number>)[n]&&
     row.termDepositAmounts?.[n]===(input.termDepositAmounts as Record<string,number>)[n]))
  throw Error('当前定价草稿与保存内容不一致，请核对本版的月费和保证金。');
 if(!ids?.length||row.modelDefinitionIds?.length!==ids.length||ids[0]!==row.modelDefinitionIds[0]||
   !ids.every(id=>row.modelDefinitionIds!.includes(id)))throw Error('定价适用年款与保存内容不一致，请重新读取。');
 if(['name','energyDescription','conditions','mileagePerMonthKm','excessMileagePriceAmount','scarceVehicle'].some(k=>row[k]!==input[k]))
  throw Error('定价条款与保存内容不一致，请重新读取。');
}
export type Execute=(action:Action)=>Promise<void>;
// A resource can reject an operation while the authenticated session remains valid.
class PermissionDenial extends Error {
 constructor(readonly denied:ApiError){super(denied.message);}
}
function sameSessionGrants(current:Session,verified:Session){
 const grants=(values:string[]|undefined)=>JSON.stringify([...(values||[])].sort());
 return current.csrfToken===verified.csrfToken&&current.user.id===verified.user.id&&current.user.role===verified.user.role
  &&grants(current.user.permissions)===grants(verified.user.permissions)
  &&grants(current.user.partnerCapabilities)===grants(verified.user.partnerCapabilities);
}
export function useQueue<T>(path:string,status:string,page:number,settings?:{finance?:boolean;listPermission?:string;query?:string;orderId?:string;disabled?:boolean;intentScope?:string;detailOnly?:boolean}){
 const [refreshVersion,refresh]=useState(0);
 const finance=settings?.finance===true, permission=finance?'luxury-settlements':'luxury', listPermission=settings?.listPermission||permission+'.read';
 const orderId=settings?.orderId,disabled=settings?.disabled===true;
 const defaultKey=orderQueueKey(permission,path,orderId),key=settings?.intentScope?defaultKey+':'+settings.intentScope:defaultKey;
 const listPath=path+'?page='+page+'&pageSize=20'+(status?'&status='+encodeURIComponent(status):'')+(settings?.query||'')+orderQueueQuery(orderId);
 const read=useCallback(async(signal?:AbortSignal)=>verifyOrderPage(await api.request<Page<T>>(listPath,{permission:listPermission,signal}),orderId),[listPath,listPermission,refreshVersion,orderId]);
 // An embedded record has its own scoped reader. Keep the actual readback
 // checks for writes and conflict recovery without loading a second list.
 const detailOnly=!!settings?.detailOnly;
 const list=useRead(useCallback((signal?:AbortSignal):Promise<Page<T>>=>detailOnly
  ?Promise.resolve({items:[],page:1,pageSize:20,total:0}):read(signal),[detailOnly,read]));
 const [intent,setIntent]=useState(()=>sessionPendingIntent<LuxuryCommand,Action>(key,()=>new LuxuryCommand()));
 const [,render]=useState(0),mounted=useRef(false),scopedReadback=useRef<AbortController|undefined>(undefined);
 useEffect(()=>{
  mounted.current=true;
  const off=subscribePendingIntent(intent,()=>{
   if(api.session===intent.session&&!pendingIntentCurrent(intent)){
    setIntent(sessionPendingIntent<LuxuryCommand,Action>(key,()=>new LuxuryCommand()));
   }else render(n=>n+1);
  });
  return()=>{mounted.current=false;scopedReadback.current?.abort();off();releasePendingIntent(intent);};
 },[intent,key]);
 const [checkedDenial,setCheckedDenial]=useState<PermissionDenial>();
 const checking=useRef(false),[verifying,setVerifying]=useState(false);
 const denied=intent.error instanceof PermissionDenial && intent.error!==checkedDenial ? intent.error : undefined;
 const locked=disabled||!!denied||verifying||intent.busy||intent.command.hasPending||intent.command.phase==='conflict';
 const [error,setError]=useState<unknown>();
 async function readback(action:Action){
  if(orderId&&!mounted.current)throw Error('请回到原订单读取操作结果');
  const controller=orderId?new AbortController():undefined;
  scopedReadback.current=controller;
  const publication=action.sourcePublication;
  const recordId=action.offerVoidId||(!action.fixedRead?intent.resultId:undefined);
  const target=action.reviewProductId?itemPath('/admin/products',action.reviewProductId):action.versionChange?itemPath('/admin/products',action.versionChange.productId):publication?itemPath('/admin/products',publication.productId):recordId?itemPath(action.readPath,recordId):action.readPath;
  try{
   await Promise.all([target,...action.relatedReads||[]].filter(url=>!orderId||url!==path).map(async url=>{
    const result=await api.request(url,{permission:action.source?'products.read':permission+'.read',signal:controller?.signal});
    if(action.scopeWrite&&url===target)verifyScopeWrite(action.scopeWrite,intent.resultId,result as Offer);
    if(action.release){
     const release=action.release;
     if(url===target){
      const offer=result as Offer;
     const expected=release.r8;
     if(expected&&(offer.id===expected.id||!expected.family||offer.offerId!==expected.family||offer.documentRelease!=='R8'||
       !Number.isInteger(offer.version)||offer.version<=expected.version||!Array.isArray(offer.policyDraft?.sceneModelDefinitionIds)||
       !sameScope(offer.policyDraft.sceneModelDefinitionIds,expected.scenes)||
       !mainCarTerms.every(n=>offer.termMonthlyFees?.[n]===expected.fees[n]&&offer.termDepositAmounts?.[n]===expected.deposits[n])))
      throw Error('R8 商品换版结果待核对，请重新读取。');
      if(!intent.resultId||offer.id!==intent.resultId||release.expectedOfferId&&offer.id!==release.expectedOfferId||offer.productVersionId!==release.versionId||offer.status!=='PUBLISHED'||
       release.stockMode&&(offer.policyDraft?.stockMode??'SELECTED')!==release.stockMode||
       offer.vehicleIds?.length!==release.vehicleIds.length||!release.vehicleIds.every(id=>offer.vehicleIds.includes(id)))
       throw Error('商品发布结果待核对，请重新读取。');
     }else{
      const product=result as {id:string;versions:{id:string;status:string;businessKind:string}[]};
      if(product.id!==release.productId||!product.versions?.some(row=>row.id===release.versionId&&row.status==='PUBLISHED'&&row.businessKind==='LUXURY_MAINCAR'))
       throw Error('定价发布结果待核对，请重新读取。');
     }
    }
    if(action.packageWrite&&url===target)verifyPackageWrite(result,action.packageWrite);
    if((action.reviewProductId||action.updatePricingDraftId)&&url===target)
     checkSavedPricing(result as PriceDraftRecord,action,intent.resultId);
    if(action.versionChange&&url===target){
     const change=action.versionChange;
     const record=result as {id:string;versions:{id:string;revision:number;status:string;businessKind:string}[]};
     const version=record.versions?.find(v=>v.id===change.versionId);
     if(!version||record.id!==change.productId||record.id!==intent.resultId||version.businessKind!=='LUXURY_MAINCAR'||
      !Number.isSafeInteger(version.revision)||version.revision<=Number(action.body.revision)||version.status!==change.status)
      throw Error('定价状态尚未核对，请重新读取选中的版本。');
    }
    if(publication&&url===target){
     const source=result as {id?:string;versions?:{id:string;revision:number;status:string;businessKind:string;publishedBy?:string;publishedAt?:string}[]};
     const version=source.versions?.find(row=>row.id===publication.versionId);
     if(source.id!==publication.productId||!version||version.revision<=Number(action.body.revision)||version.status!=='PUBLISHED'||version.businessKind!=='LUXURY_MAINCAR'||!version.publishedBy||!version.publishedAt)throw Error('定价发布结果待核对，请重新读取当前版本。');
    }
    if(action.offerVoidId&&url===target){
     const offer=result as {id:string;status:string;revision:number};
     const confirmed=offer?.id===action.offerVoidId&&offer.status==='VOIDED'&&Number.isInteger(offer.revision)&&offer.revision>Number(action.body.revision);
     if(!confirmed)throw Error('作废结果待核对，请重新读取当前版本。');
    }
    if(!orderId)return;
    const [, , , , id,suffix]=url.split('/');
    if(url.startsWith(scenarios+'/')&&suffix==='amendments')verifySceneAmendments(result,decodeURIComponent(id));
    else if(url.startsWith(settlements+'/'))verifyOrderRecord(result,orderId,decodeURIComponent(id),'settlementId');
    else if(url.startsWith(scenarios+'/')||url.startsWith(cases+'/'))verifyOrderRecord(result,orderId,decodeURIComponent(id));
   }));
   await read(controller?.signal);
   if(action.release&&!action.release.expectedOfferId&&pendingIntentCurrent(intent))intent.resultId=action.release.productId;
   if(action.offerVoidId&&pendingIntentCurrent(intent))intent.resultId=action.offerVoidId;
  }finally{scopedReadback.current=undefined;}
 }
 async function execute(action:Action,verifiedReadback=false){
  const rights=mainCarRights(api.session?.user);
  const readbackOnly=intent.command.phase==='readback';
  if(!mounted.current||disabled||(!readbackOnly&&(!(finance?settlementRight(api.session?.user,true):rights.write)||(action.source&&!rights.source)))||!pendingIntentCurrent(intent)||intent.busy||(denied&&!verifiedReadback))return;
  if(intent.completed)resetPendingIntent(intent,()=>new LuxuryCommand());
  const current=intent.snapshot&&intent.command.hasPending?intent.snapshot:action;
  const lease=intentUiLease(intent,()=>mounted.current);setError(undefined);
  const previouslyUnknown=intent.command.phase==='unknown';
  const post:Parameters<LuxuryCommand['execute']>[2]=async(url,options)=>{
   try{
    const result=await api.request<{id?:string;productId?:string}>(url,{...options,...(current.source&&current.updatePricingDraftId?{method:'PATCH' as const}:{}),permission:current.source?'products.write':permission+'.write'});
    if(pendingIntentCurrent(intent))intent.resultId=current.source&&!current.release&&!current.reviewProductId?result?.productId:result?.id;
    return result;
   }catch(error){
    // A denied replay says nothing about whether the earlier timed-out POST committed.
    if(previouslyUnknown&&error instanceof ApiError&&error.status===403)throw new PermissionDenial(error);
    throw error;
   }
  };
  try{
   await runPendingIntent(intent,current,async()=>{
    try{
     await intent.command.execute(current.path,current.body,post,()=>readback(current));
    }catch(error){
     // Preserve this session's command phase until /auth/me identifies the denial.
     if(error instanceof ApiError&&error.status===403)throw new PermissionDenial(error);
     throw error;
    }
   });
   if(lease())refresh(n=>n+1);
  }catch(e){if(lease())setError(e);}
 }
 async function verifyPermission(){
  if(disabled||!denied||checking.current||!pendingIntentCurrent(intent))return;
  const lease=intentUiLease(intent,()=>mounted.current);
  checking.current=true;setVerifying(true);setError(undefined);
  try{
   const verified=await api.request<Session>('/admin/auth/me');
   if(!lease())return;
   if(!sameSessionGrants(intent.session,verified)){
    // Bootstrap the shell with the live account and discard the old account's drafts.
    api.setSession(verified);window.location.reload();return;
   }
   if(intent.command.phase==='readback'&&intent.snapshot){
    await execute(intent.snapshot,true);return;
   }
   await read();
   if(!lease())return;
   if(intent.command.phase==='unknown'){setCheckedDenial(denied);return;}
   resetPendingIntent(intent,()=>new LuxuryCommand());
   refresh(n=>n+1);
  }catch(e){if(lease())setError(e);}
  finally{checking.current=false;if(lease())setVerifying(false);}
 }
 async function recover(){
  const lease=intentUiLease(intent,()=>mounted.current);
  try{await read();if(lease()){resetPendingIntent(intent,()=>new LuxuryCommand());setError(undefined);refresh(n=>n+1);}}catch(e){if(lease())setError(e);}
 }
 const phase=intent.command.phase;
 const visibleError=error||(intent.error!==checkedDenial?intent.error:undefined);
 const notice=<>{visibleError?<ErrorNotice error={visibleError instanceof PermissionDenial?visibleError.denied:visibleError}/>:null}
 {denied&&<div className="luxury-admin-notice" role="status"><p>{phase==='readback'?'操作已提交，读取结果被拒绝。':phase==='unknown'?'原操作结果未知，重试被拒绝。':'本次写入被拒绝。'}请重新核验当前账号权限。</p><button className="button" disabled={disabled||verifying} onClick={()=>void verifyPermission()}>重新核验权限</button></div>}
 {!denied&&phase!=='idle'&&<div className="luxury-admin-notice" role="status"><p>{intent.snapshot?.label} · {phase==='conflict'?'资料已变化，请重新读取后核对。':phase==='readback'?'操作已提交，等待读回结果。':'请求结果未知，已保留原操作。'}</p><button className="button" disabled={disabled||intent.busy} onClick={()=>phase==='conflict'?void recover():intent.snapshot&&void execute(intent.snapshot)}>{phase==='conflict'?'重新读取并核对':phase==='readback'?'重新读取结果':'按原内容重试'}</button></div>}
 {intent.completed&&<p role="status">{intent.snapshot?.scopeWrite?(intent.snapshot.scopeWrite.stage==='draft'?'换用范围已保存为商品草稿，线上版本未变。':'主驾商品换用范围已发布并核对。'):intent.snapshot?.release?.r8?'R8 商品新版已发布并核对，沿用原定价。':intent.snapshot?.release?'定价、履约车辆和主驾商品已发布并核对。':intent.snapshot?.versionChange?intent.snapshot.label+'，状态已核对。':intent.snapshot?.sourcePublication?'定价版本已发布并核对。请继续准备该版本的履约车辆。':intent.snapshot?.source&&settings?.intentScope==='pricing'?'定价草稿已保存。请在所选产品中核对并发布。':'操作已保存并回读。'}</p>}</>;
 const scope=intent.snapshot?.scopeWrite;
 const scopeError=scope&&visibleError instanceof Error?{baseId:scope.priorId,message:
  phase==='readback'?'已提交，等待读回核对。请在工作台顶部重新读取结果。':
  phase==='unknown'?(scope.stage==='published'?'发布结果待确认':'保存结果待确认')+'，请在工作台顶部按原内容重试。':
  visibleError.message+(scope.stage==='published'?' 商品草稿已保留，请重新核对。':'')}:undefined;
 return {list,locked,execute,notice,refreshVersion,scopeError,completedAction:intent.completed?intent.snapshot:undefined,completedResultId:intent.completed?intent.resultId:undefined,refresh:()=>refresh(n=>n+1)};
}
export function ReadState({error,retry}:{error?:unknown;retry:()=>void}){return error?<ErrorNotice error={error} retry={retry}/>:<Loading/>;}
export function Pager({page,total,locked,change}:{page:number;total:number;locked:boolean;change:(n:number)=>void}){
 return <div className="luxury-admin-page"><button className="button" disabled={page<=1||locked} onClick={()=>change(page-1)}>上一页</button><span>第 {page} 页 · 共 {total} 条</span><button className="button" disabled={page*20>=total||locked} onClick={()=>change(page+1)}>下一页</button></div>;
}
export function StatusFilter({status,values,onChange,disabled,defaultLabel='全部状态'}:{status:string;values:string[];onChange:(v:string)=>void;disabled:boolean;defaultLabel?:string}){
 return <label>状态 <select disabled={disabled} value={status} onChange={e=>onChange(e.target.value)}><option value="">{defaultLabel}</option>{values.map(v=><option key={v} value={v}>{statusNames[v]}</option>)}</select></label>;
}
