import {useCallback,useEffect,useState} from 'react';
import {createPortal} from 'react-dom';
import {api,can} from '../core';
import {Command} from '../domain-ui';
import {processReturnTarget,returnToProcess} from '../process-navigation';
import {GuidanceLink} from '../guidance-link';
import {Drawer,ErrorNotice} from '../ui';
import {mainCarR4Documents,workbenchRuleHref,workbenchRuleState,type WorkbenchDocument} from '../luxury-product-workbench-model';
import {blindBoxDocuments,blindBoxDocumentRoles,blindBoxPackagesPath,drawFlexDocuments} from './blind-box-model';
import {directory,useRead} from './workspace';
import './document-library.css';

export const noticeDocuments=[
 {code:'',type:'luxury-application',title:'主驾订阅须知'},
 {code:'',type:'luxury-credit-verification',title:'人工信用核验说明'},
];
function drawDocuments(flex:boolean){
 const docs=flex?drawFlexDocuments:blindBoxDocuments;
 const rows=blindBoxDocumentRoles.map((role,i)=>({code:'B0'+(i+1),type:docs[role].type,title:String(docs[role].label)}));
 if(flex)rows.push({code:'N01',type:'luxury-draw-application',title:'随机抽卡订阅申请须知'});
 return rows;
}
const groups={
 maincar:{title:'主驾合同',docs:mainCarR4Documents,path:'/admin/luxury/maincar/r7/document-drafts',
  note:'R7 适用逐月预付。首次启用有合格档期且能落实交付时，可选当日或之后起租。请逐份核对 M01 至 M06，既有签约按原版本履行。',label:'登记主驾 R7 文书',submit:'登记六份文书草稿',receipt:'已登记主驾 R7 文书草稿。'},
 draw:{title:'抽卡 R5',docs:drawDocuments(true),path:blindBoxPackagesPath+'/r5/document-drafts',
  note:'新版抽卡订阅适用，包含独立的申请须知。',label:'登记 R5 文书',submit:'登记九份文书草稿',receipt:'已登记抽卡 R5 文书。'},
 notice:{title:'申请与授权',docs:noticeDocuments,path:'/admin/luxury/application-notices/drafts',
  note:'核对主驾申请须知和人工信用核验说明。抽卡申请须知请在抽卡 R5 中查看。',label:'登记申请文书',submit:'登记两份草稿',receipt:'已登记申请文书。'},
 history:{title:'历史抽卡 R4',docs:drawDocuments(false),path:blindBoxPackagesPath+'/r4/document-drafts',
  note:'仅用于历史业务核对。新版抽卡请使用 R5，已签约订单沿用签约快照。',label:'登记历史 R4 文书',submit:'登记八份文书草稿',receipt:'已登记历史抽卡 R4 文书。'},
};
const directContract={...groups.maincar,path:'/admin/luxury/maincar/r8/document-drafts',
 label:'登记主驾 R8 文书',receipt:'已登记主驾 R8 文书草稿。',
 note:'主驾直订使用 R8。按正文逐份匹配，沿用相同的已启用版本。已签合同保持原约定。'};
type Matches={edition:'R8';items:{type:string;activeId:string|null;draftId:string|null}[];noticeBound:boolean;noticeReady:boolean};
export async function readOrderDocumentMatches(signal?:AbortSignal){
 const state=await api.request<Matches>('/admin/luxury/maincar/r8/documents',{permission:'legal-documents.read',signal});
 const required=[...mainCarR4Documents.map(doc=>doc.type),'luxury-application'];
 if(state?.edition!=='R8'||!Array.isArray(state.items)||state.items.length!==required.length||
   !required.every(type=>state.items.some(item=>item?.type===type&&
      (item.activeId===null||typeof item.activeId==='string'&&!!item.activeId.trim())))||
   typeof state.noticeReady!=='boolean'||typeof state.noticeBound!=='boolean')
   throw Error('请重新核对直订文书');
 return state;
}
type Group=keyof typeof groups;
const keys=Object.keys(groups) as Group[];
export const documentGroupHref=(group:Group)=>'#legal-documents?productType=LUXURY_SUBSCRIPTION&view='+group+'-drafts';
function groupAtLocation(){
 const params=new URLSearchParams(location.hash.split('?')[1]);
 if(!location.hash.startsWith('#legal-documents?')||params.has('record')||params.get('productType')!=='LUXURY_SUBSCRIPTION')return;
 return keys.find(group=>params.get('view')===group+'-drafts');
}

function Library({initial,writable,refresh}:{initial:Group;writable:boolean;refresh:()=>void}){
 const [group,select]=useState(initial);
 const read=useRead(useCallback(()=>directory<WorkbenchDocument>('/admin/legal-documents?productType=LUXURY_SUBSCRIPTION','legal-documents.read'),[]));
 const flags=useRead(useCallback(async(signal?:AbortSignal)=>{
  type Availability={scope?:string;documentDraftGroups?:{maincar?:boolean;maincarR7?:boolean;maincarR8?:boolean;orderNotice?:boolean;notice?:boolean;maincarNotice?:boolean}};
  const state=await api.request<Availability>('/admin/luxury/maincar-readiness',{permission:'luxury.read',signal});
  if(state?.scope!=='GLOBAL_CONFIGURATION')throw Error('文书登记范围待读取');
  return state.documentDraftGroups??{};
 },[]));
 const scoped=group==='maincar'||group==='notice';
 const contract=group==='maincar'&&flags.value?.maincarR8===true;
 const notice=group==='notice'&&flags.value?.orderNotice===true;
 const direct=contract||notice;
 const single=!notice&&group==='notice'&&flags.value?.maincarNotice===true;
 const batch=!scoped||contract||(!direct&&(group==='maincar'?flags.value?.maincarR7===true:flags.value?.notice===true));
 const supported=batch||single||notice;
 const matches=useRead(useCallback(async(signal?:AbortSignal)=>{
  if(!direct)return;
  return readOrderDocumentMatches(signal);
 },[direct]));
 const g=contract?directContract:groups[group];
 const rows=g.docs.filter(d=>batch||notice||d.type==='luxury-application').map(d=>{
  const match=direct?matches.value?.items.find(s=>s.type===d.type):undefined;
  const state=workbenchRuleState(d.type,read.value);
  const title=notice&&d.type==='luxury-application'?'主驾下单须知':d.title;
  return {...d,title,...state,match,matched:!!match?.activeId&&state.active?.id===match.activeId};
 });
 const refreshDocuments=()=>{read.retry();matches.retry();refresh();};
 const matched=rows.filter(row=>row.matched).length;
 const noticeMessage=!matches.value?.noticeReady||!rows[0]?.matched?'当前下单须知未匹配，请核对正式正文。':
  matches.value?.noticeBound?'下单须知已匹配，已绑定订单预留时限。':'下单须知已匹配，请在主驾订单中核对预留设置。';
 const write=writable&&can(api.session?.user.permissions??[],'legal-documents.write')&&
  can(api.session?.user.permissions??[],group==='draw'||group==='history'?'luxury.write':'luxury.read');
 return <div className="ld-library">
  {processReturnTarget(location.hash)&&<button className="text-button ld-back" type="button"
   onClick={()=>returnToProcess(api.session?.user.id??'')}>← 返回产品工作台</button>}
  <nav aria-label="配套文书分组">{keys.map(key=><button type="button" key={key} aria-pressed={key===group}
   onClick={()=>select(key)}>{key==='notice'&&flags.value?.orderNotice?'须知与授权':groups[key].title}</button>)}</nav>
  <div className="ld-heading">
   <strong>{notice?'须知与授权':g.title}</strong>
   {contract&&read.value&&matches.value&&<span>R8 匹配 {matched} / {rows.length} 份</span>}
   {supported&&!direct&&read.value&&<span>已启用 {rows.filter(r=>r.state==='READY').length} / {rows.length} 份</span>}
   <button type="button" className="text-button" onClick={()=>{read.retry();flags.retry();matches.retry();}}>刷新版本</button>
  </div>
  <p>{notice?'主驾下单须知、信用核验说明分别核对。登记下单须知不会修改其他文书。':single&&!batch?'本组仅登记主驾申请须知。抽卡须知请在抽卡 R5 中查看。':g.note}</p>
  {!supported?flags.error?<ErrorNotice error={flags.error} retry={flags.retry}/>:<p role="status">{flags.value?'当前服务尚未接入这组文书，暂不能读取版本或登记草稿。':'正在核对文书范围…'}</p>:
   direct&&matches.error?<ErrorNotice error={matches.error} retry={matches.retry}/>:direct&&!matches.value?<p role="status">正在匹配直订版本…</p>:
   read.error?<ErrorNotice error={read.error} retry={read.retry}/>:!read.value?<p role="status">正在读取文书…</p>:
   <div className="ld-list" role="table" aria-label={g.title+'文书版本'}>
    <div role="row"><span role="columnheader">文书</span><span role="columnheader">当前启用</span><span role="columnheader">最新草稿</span></div>
    {rows.map(r=>{
     const draft=read.value?.filter(x=>x.type===r.type&&x.status==='DRAFT').sort((a,b)=>b.version-a.version)[0];
     const matchedDraft=r.match?.draftId?read.value?.find(x=>x.id===r.match?.draftId&&x.type===r.type&&x.status==='DRAFT'):undefined;
     const target=matchedDraft??r.active??draft??r.latest;
     return <div key={r.type} role="row">
      <span role="cell"><GuidanceLink href={workbenchRuleHref(r.type,target?.id)}>{r.code&&<small>{r.code}</small>}{r.title}</GuidanceLink></span>
      <span role="cell">{r.active?<GuidanceLink href={workbenchRuleHref(r.type,r.active.id)}>第 {r.active.version} 版</GuidanceLink>:
       r.state==='CONFLICT'?<em>启用冲突</em>:r.latest?'未启用':'未登记'}
       {r.active&&r.match&&<span className={r.matched?'ld-match':'ld-other'}>{r.matched?'已匹配':'其他版本'}</span>}</span>
      <span role="cell">{draft?<GuidanceLink href={workbenchRuleHref(r.type,draft.id)}>第 {draft.version} 版</GuidanceLink>:'—'}
       {matchedDraft&&(draft?.id===matchedDraft.id?<span className="ld-match">已匹配</span>:<GuidanceLink href={workbenchRuleHref(r.type,matchedDraft.id)}>匹配第 {matchedDraft.version} 版</GuidanceLink>)}</span>
     </div>;
    })}
   </div>}
  {notice&&read.value&&matches.value&&<p className="ld-notice">{noticeMessage}</p>}
  {!supported?null:write?<footer>
   <p>相同正文沿用已有版本。新增内容仅保存为草稿，核对后请在文书详情逐份启用。</p>
   {notice&&<Command key="order-notice" label="登记主驾下单须知" submitLabel="仅登记下单须知草稿" path="/admin/luxury/application-notices/maincar-order-draft" permission="legal-documents.write"
    note="只登记《宁达汽车豪车订阅下单须知》，核对后单独启用。预留时限仍需另行绑定。"
    disabled={!read.value||!matches.value} after={refreshDocuments} successReceipt="已登记主驾下单须知，请核对版本。"/>}
   {single&&<Command key="maincar-notice" label="登记主驾申请须知" submitLabel="仅登记主驾须知草稿" path="/admin/luxury/application-notices/maincar-draft" permission="legal-documents.write"
    note="仅登记《宁达汽车豪车订阅申请须知》。请在文书详情核对版本和正文后单独启用。"
    disabled={!read.value} after={()=>{read.retry();refresh();}} successReceipt="已登记主驾申请须知，请核对版本。"/>}
   {batch&&<Command key={group} label={single?'批量登记两份申请文书':g.label} submitLabel={g.submit} path={g.path} permission="legal-documents.write"
    note={'请核对'+g.title+'的 '+rows.length+' 份文书。登记不会启用文书或修改已签合同。'}
    disabled={!read.value||(contract&&!matches.value)} after={refreshDocuments} successReceipt={g.receipt+'请逐份核对版本。'}/>}
  </footer>:<p>当前账号可查看文书版本。登记需相应产品和文书权限。</p>}
 </div>;
}

export function LuxuryDocumentLibrary({productType,writable,refresh}:{productType:string;writable:boolean;refresh:()=>void}){
 const [group,setGroup]=useState(groupAtLocation);
 const close=useCallback(()=>{
  setGroup(undefined);
  if(groupAtLocation()){
   const url=new URL(location.href),params=new URLSearchParams(url.hash.split('?')[1]);
   params.delete('view');url.hash='legal-documents?'+params.toString();history.replaceState(history.state,'',url);
  }
 },[]);
 useEffect(()=>{
  const sync=()=>setGroup(groupAtLocation());
  window.addEventListener('hashchange',sync);window.addEventListener('process-location',sync);
  return ()=>{window.removeEventListener('hashchange',sync);window.removeEventListener('process-location',sync);};
 },[]);
 const permissions=api.session?.user.permissions??[];
 if(productType&&productType!=='LUXURY_SUBSCRIPTION'||!can(permissions,'legal-documents.read')||!can(permissions,'luxury.read'))return null;
 return <>
  <button className="button" type="button" onClick={()=>setGroup('maincar')}>豪车配套文书</button>
  {group&&createPortal(<Drawer title="豪车配套文书" subtitle="合同模板与协议" size="compact" onClose={close}>
   <Library key={group} initial={group} writable={writable} refresh={refresh}/>
  </Drawer>,document.body)}
 </>;
}
