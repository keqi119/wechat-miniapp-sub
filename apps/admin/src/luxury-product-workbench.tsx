import {useCallback,useEffect,useRef,useState,type ReactNode} from 'react';
import {api,can} from './core';
import {Command} from './domain-ui';
import {WorkbenchAdmission} from './luxury/workbench-admission';
import {ErrorNotice} from './ui';
import {GuidanceLink} from './guidance-link';
import {directory,useRead,type Execute} from './luxury/workspace';
import {mainCarProductVersions} from './luxury/editors';
import {offersPath,type Offer} from './luxury/models';
import {RestorationCalendarEditor} from './luxury/restoration-calendar';
import type {CalendarDocument} from './luxury/restoration-calendar-model';
import {dailyRentDescription,mainCarR4Documents,workbenchProductProgress,workbenchRules,workbenchRuleHref,workbenchRuleState,workbenchSourceState,type WorkbenchDocument} from './luxury-product-workbench-model';
import type {Desk} from './luxury/workbench-detail';
import {ProductPublishingList,ProductPublishingSteps,type ProductTab,type OfferOperation,type PricingVersion,type WorkbenchSceneOffer} from './luxury-product-publishing';
import './luxury-product-workbench.css';
import './luxury/term-workbench.css';

type Section='pricing'|'offers'|'scene'|'rules';
const count=(value:number|null|undefined)=>value==null?'—':String(value);
const noticeRules=[
 {type:'luxury-application',title:'豪车订阅申请须知'},
 {type:'luxury-credit-verification',title:'人工信用核验说明'},
];
const ruleLabels:Record<string,string>={READY:'已启用',MISSING:'尚未建立',UNCONFIRMED:'待核对启用',CONFLICT:'启用版本冲突',UNKNOWN:'待核实'};
const hashParams=()=>new URLSearchParams(window.location.hash.split('?')[1]);
function restoredOffer():OfferOperation{
 const params=hashParams();
 if(params.get('view')!=='offer')return {};
 const productId=params.get('record'),sourceVersionId=params.get('versionId'),selectedId=params.get('offerVersionId');
 if(![productId,sourceVersionId,selectedId].every(value=>value&&/^[A-Za-z0-9_-]{1,128}$/.test(value)))return {};
 return {productId:productId!,sourceVersionId:sourceVersionId!,selectedId:selectedId!};
}

export function LuxuryWorkbenchOverview({center=false,inlinePricing,dirty=false,leaveEditor,guardAlbum,albumDisabled,section,recordId,savedProductId,refreshVersion,locked,canDraft,canOffer,pricing,offers,onPricingRecord,executePricing}:{
 center?:boolean;inlinePricing?:Desk['inlinePricing'];dirty?:boolean;guardAlbum:(value:boolean)=>void;albumDisabled:boolean;leaveEditor:()=>boolean;
 section:Section;recordId?:string;savedProductId?:string;refreshVersion:number;locked:boolean;canDraft:boolean;canOffer:boolean;
 pricing:ReactNode;offers:(options:OfferOperation,opened:(id:string)=>void)=>ReactNode;onPricingRecord:(id?:string)=>void;executePricing:Execute;
}){
 const [operation,setOperation]=useState<'pricing'|'offers'|null>(()=>recordId||center&&hashParams().get('view')==='create'?'pricing':section==='offers'||restoredOffer().selectedId?'offers':null);
 const [offerOperation,setOfferOperation]=useState<OfferOperation>(restoredOffer);
 const [productId,setProductId]=useState(()=>hashParams().get('record')||'');
 const [versionId,setVersionId]=useState(()=>hashParams().get('versionId')||'');
 const [tab,setTab]=useState<ProductTab>(()=>{
  const view=hashParams().get('view');
  return view==='preview'||view==='album'||center&&view==='rules'?view:view==='supply'||view==='stock'||view==='offer'?'supply':'pricing';
 });
 const [preferred,prefer]=useState(()=>hashParams().get('view')==='preview'?hashParams().get('offerVersionId')??undefined:undefined);
 const [showStock,setShowStock]=useState(()=>hashParams().get('view')==='stock');
 const [saved,setSaved]=useState<CalendarDocument[]>([]);
 const [noticeReceipts,setNoticeReceipts]=useState<WorkbenchDocument[]>([]);
 const [registered,setRegistered]=useState<WorkbenchDocument[]>([]);
 const operationRef=useRef<HTMLElement>(null);

 const loadSources=useCallback(()=>mainCarProductVersions() as Promise<PricingVersion[]>,[refreshVersion]);
 const loadOffers=useCallback(()=>directory<Offer>(offersPath,'luxury.read'),[refreshVersion]);
 const loadScenes=useCallback(()=>directory<WorkbenchSceneOffer>('/admin/luxury/scene-offers','luxury.read'),[refreshVersion]);
 const loadDocuments=useCallback(async()=>{
  const documents=await directory<WorkbenchDocument>('/admin/legal-documents?productType=LUXURY_SUBSCRIPTION','legal-documents.read');
  const needed=new Set<string>([...workbenchRules,...mainCarR4Documents,...noticeRules].map(rule=>rule.type));
  return Promise.all(documents.filter(doc=>needed.has(doc.type)).map(async doc=>{
   if(doc.content!==undefined)return doc;
   try{return {...doc,...await api.request<WorkbenchDocument>('/admin/legal-documents/'+encodeURIComponent(doc.id),{permission:'legal-documents.read'})};}
   catch{return {...doc,bodyReadFailed:true};}
  }));
 },[refreshVersion]);
 const sources=useRead(loadSources),offerRead=useRead(loadOffers),sceneRead=useRead(loadScenes),documentRead=useRead(loadDocuments);
 const documents=documentRead.value?[...documentRead.value,...saved.filter(row=>!documentRead.value!.some(doc=>doc.id===row.id))]:undefined;
 const calendarDocuments=useRef<WorkbenchDocument[]|undefined>(undefined);
 if(documents)calendarDocuments.current=documents;

 const sourceState=workbenchSourceState(sources.value);
 const products=workbenchProductProgress(sources.value||[],offerRead.value,sceneRead.value);
 const selected=products.find(row=>row.id===productId)||(!center&&!productId?products[0]:undefined);
 const selectedSource=selected?.versions.find(row=>row.id===versionId)||selected?.latest;
 const rules=workbenchRules.map(rule=>({...rule,...workbenchRuleState(rule.type,documents)}));
 const dayRules=mainCarR4Documents.map(rule=>({...rule,...workbenchRuleState(rule.type,documents)}));
 const dayRulesReady=dayRules.filter(rule=>rule.state==='READY').length;
 const canUpgrade=dayRules.every(rule=>rule.state==='READY'&&!registered.some(item=>item.type===rule.type&&item.id!==rule.active?.id));
 const dailyRentPolicyIds=new Set(documents?.filter(doc=>doc.type==='luxury-scene-policy-v3').map(doc=>doc.id));
 const selectedOffers=selected?.published.filter(offer=>offer.productVersionId===selectedSource?.id)??[];
 const selectedTemplatesReady=documents?selectedOffers.every(offer=>
  dailyRentPolicyIds.has(offer.policyDraft?.scenePolicyDocumentId??'')?dayRules[0].state==='READY':rules[3].state==='READY'):undefined;
 const readyRules=documents?dayRulesReady:null;
 const offerCounts=sources.value&&offerRead.value?products.reduce(
  (total,product)=>({published:total.published+(center?Number(!!product.published.length):product.published.length),drafts:total.drafts+(center?Number(!!product.drafts.length):product.drafts.length)}),
  {published:0,drafts:0},
 ):undefined;
 const availableScenes=sceneRead.value?.filter(row=>row.availableActions.includes('REQUEST_SCENE'));
 const readState=(read:{value?:unknown;error?:unknown;retry:()=>void})=>read.error?<ErrorNotice error={read.error} retry={read.retry}/>:read.value===undefined?<p className="luxury-workbench-loading" role="status">正在读取实际配置…</p>:null;
 const scroll=(id:string)=>requestAnimationFrame(()=>document.getElementById(id)?.scrollIntoView({block:'start'}));
 const focusOperation=()=>requestAnimationFrame(()=>operationRef.current?.scrollIntoView({block:'start'}));
 const rememberProduct=(id:string,version?:string,view='details',offerId?:string,compareId?:string)=>{
  const params=hashParams();
  const entering=center&&!params.has('record');
  params.delete('section');
  params.set('record',id);
  params.set('view',view);
  if(version)params.set('versionId',version);else params.delete('versionId');
  if(offerId)params.set('offerVersionId',offerId);else params.delete('offerVersionId');
  if(compareId)params.set('compareId',compareId);else params.delete('compareId');
  const hash='#luxury-product-workbench?'+params;
  if(window.location.hash!==hash){window.history[entering?'pushState':'replaceState'](window.history.state,'',hash);window.dispatchEvent(new Event('process-location'));}
 };
 const chooseProduct=(id:string,version?:string,next:ProductTab='pricing',offer?:string)=>{
  setTab(next);prefer(offer);
  setProductId(id);setVersionId(version||'');setOperation(null);setShowStock(false);rememberProduct(id,version,next==='pricing'?'details':next,offer);
 };
 useEffect(()=>{
  if(recordId){setProductId(recordId);setVersionId('');setOperation('pricing');focusOperation();}
  else if(section==='offers'){setOfferOperation({});setOperation('offers');focusOperation();}
  if(section==='scene'||section==='rules')scroll(section==='scene'?'luxury-workbench-calendar':'luxury-workbench-rules');
 },[section,recordId]);
 useEffect(()=>{
  if(savedProductId){chooseProduct(savedProductId);scroll('luxury-product-steps');}
 },[savedProductId]);
 const [settings,setSettings]=useState(()=>!center||section==='rules'||section==='scene');
 const storedScroll=useRef<{element:Element;top:number;left:number}[]>([]);
 const keepPosition=()=>{
  let node=document.getElementById('luxury-workbench-pricing')?.querySelector('.lt-products');
  storedScroll.current=[];
  while(node){storedScroll.current.push({element:node,top:node.scrollTop,left:node.scrollLeft});node=node.parentElement;}
 };
 const restorePosition=()=>requestAnimationFrame(()=>{for(const {element,top,left} of storedScroll.current){element.scrollTop=top;element.scrollLeft=left;}});
 const backToList=()=>{
  if(!center){scroll('luxury-workbench-pricing');return;}
  if(!leaveEditor())return;
  const query=hashParams();
  for(const field of ['record','view','versionId','compareId','offerVersionId','section'])query.delete(field);
  const path='#luxury-product-workbench'+(query.toString()?'?'+query:'');
  window.history.replaceState(window.history.state,'',path);
  window.dispatchEvent(new Event('process-location'));
  setProductId('');setVersionId('');setOperation(null);setOfferOperation({});prefer(undefined);setShowStock(false);
  restorePosition();
 };
 useEffect(()=>{
  if(!center)return;
  const sync=()=>{
   const p=hashParams(),view=p.get('view'),record=p.get('record');
   setProductId(record??'');setVersionId(p.get('versionId')??'');
   setOperation(view==='create'||record&&(!view||view==='new-version')?'pricing':p.get('section')==='offers'||restoredOffer().selectedId?'offers':null);
   setOfferOperation(restoredOffer());setShowStock(view==='stock');
   setTab(view==='preview'||view==='album'||view==='rules'?view:view==='supply'||view==='stock'||view==='offer'?'supply':'pricing');
   prefer(view==='preview'?p.get('offerVersionId')??undefined:undefined);
   if(!record)restorePosition();
  };
  window.addEventListener('hashchange',sync);
  return ()=>window.removeEventListener('hashchange',sync);
 },[center]);
 useEffect(()=>{if(section==='rules'||section==='scene')setSettings(true);},[section]);
 const openPricing=(id?:string)=>{
  if(operation==='pricing'&&id===recordId){focusOperation();return;}
  if(!leaveEditor())return;
  prefer(undefined);setProductId(id??'');setVersionId('');setTab('pricing');setShowStock(false);setOperation('pricing');onPricingRecord(id);focusOperation();};
 const openOffers=(options:OfferOperation)=>{
  if(selected&&selectedSource)rememberProduct(selected.id,selectedSource.id,options.selectedId&&!options.append?'offer':'details',options.append?undefined:options.selectedId);
  setOfferOperation(options);setOperation('offers');focusOperation();
 };
 const closeOperation=()=>{
  if(!leaveEditor())return;
  setOperation(null);
  if(selected&&selectedSource)rememberProduct(selected.id,selectedSource.id,showStock?'stock':tab==='pricing'?'details':tab);
  scroll('luxury-product-steps');
 };
 const rememberSavedOffer=(id:string)=>{
  const {productId,sourceVersionId}=offerOperation;
  if(!productId||!sourceVersionId)return;
  rememberProduct(productId,sourceVersionId,'offer',id);
  setOfferOperation({productId,sourceVersionId,selectedId:id});
 };
 const openCalendar=()=>{
  setSettings(true);
  const details=document.querySelector<HTMLDetailsElement>('#luxury-workbench-calendar > details');
  if(details)details.open=true;
  scroll('luxury-workbench-calendar');
 };

 return <div className="luxury-workbench-overview">
  <section hidden={center&&!!(selected||operation)} className="luxury-workbench-card" aria-labelledby="luxury-publishing-title" id="luxury-workbench-pricing">
   <header><h2 id="luxury-publishing-title">主驾车型</h2><div className="luxury-workbench-row-actions">
    {center?<button className="button" disabled={locked} aria-expanded={settings} aria-controls="lt-global" onClick={()=>setSettings(!settings)}>全局设置</button>:<>
     <button className="button" disabled={locked} onClick={()=>scroll('luxury-workbench-rules')}>规则与文书</button>
     <button className="button" disabled={locked||!documents} onClick={()=>openCalendar()}>配置排期日历</button></>}
    {canDraft?<button className="button primary" disabled={locked} onClick={()=>openPricing()}>{center?'新建产品':'新增车型定价'}</button>:null}
   </div></header>
   {readState(sources)}{readState(offerRead)}{readState(sceneRead)}
   {products.length?<ProductPublishingList center={center} products={products} selected={selected?.id} initialOffer={preferred} locked={locked} edit={canDraft?openPricing:undefined}
    choose={(id,next,version,offer)=>{if(!leaveEditor())return;if(center){keepPosition();setSettings(false);}chooseProduct(id,version,next,offer);scroll('luxury-product-steps');}}/>:sources.value?<p className="luxury-workbench-empty">点击“新增车型定价”建立首个主驾产品。</p>:null}
   {productId&&sources.value&&!selected?<p className="luxury-workbench-warning">未找到所选豪车产品，请在上方重新选择。</p>:null}
  </section>
  <div id="luxury-product-steps">{!operation&&selected&&selectedSource?<ProductPublishingSteps tab={tab} preferred={preferred} desk={center?{inlinePricing,dirty,documents}:undefined}
    comparison={tab==='preview'?hashParams().get('compareId')??undefined:undefined}
    onCompare={value=>rememberProduct(selected.id,selectedSource.id,'preview',preferred,value)} backToList={backToList} setTab={next=>{setTab(next);rememberProduct(selected.id,selectedSource.id,next==='pricing'?'details':next,next==='preview'?preferred:undefined);}} guardAlbum={guardAlbum} albumDisabled={albumDisabled} key={selectedSource.id} product={selected} source={selectedSource} mainTemplateReady={selectedTemplatesReady} upgradeAvailable={offer=>canUpgrade&&(!dailyRentPolicyIds.has(offer.policyDraft.scenePolicyDocumentId??'')||offer.policyDraft.monthlyPolicyDocumentId!==dayRules[2].active?.id)} refreshVersion={refreshVersion} locked={locked} canDraft={canDraft} canOffer={canOffer} offersKnown={!!offerRead.value} showStock={showStock} toggleStock={()=>{setShowStock(!showStock);rememberProduct(selected.id,selectedSource.id,showStock?'details':'stock');}} chooseSource={(id,next=tab)=>{if(leaveEditor())chooseProduct(selected.id,id,next);}} openPricing={()=>openPricing(selected.id)} openOffers={options=>{if(leaveEditor())openOffers(options);}} openCalendar={openCalendar} executePricing={executePricing}/>:null}</div>
  {operation?<section className="luxury-workbench-operation" ref={operationRef} aria-label={operation==='pricing'?'主驾定价操作区':'主驾商品操作区'}>
   <header><h2>{operation==='pricing'?'主驾定价配置':'主驾商品配置'}</h2><button className="button" disabled={locked} onClick={center&&!selected?backToList:closeOperation}>{center&&!selected?'返回车型列表':'返回车型详情'}</button></header>{operation==='pricing'?pricing:offers(offerOperation,rememberSavedOffer)}
  </section>:null}
  <div id="lt-global" hidden={!settings}>
  {center&&<header className="lt-global-actions"><h2>全局设置</h2><button className="button" onClick={()=>setSettings(false)}>收起设置</button></header>}
  <div id="lt-platform-status">
  <div className="luxury-workbench-stats" aria-label="豪车产品结构概况">
   <div><span>车型定价产品</span><strong>{count(sourceState.total)}</strong><small>{count(sourceState.currentPublished)} 个已发布分段版本{sourceState.legacyPublished?` · ${sourceState.legacyPublished} 个连续版本待追加`:''}</small></div>
   <div><span>主驾商品</span><strong>{count(offerCounts?.published)}</strong><small>已发布 · {count(offerCounts?.drafts)} 个草稿</small></div>
   <div><span>场景车型</span><strong>{count(availableScenes?.length)}</strong><small>当前可申请</small></div>
   <div><span>新版文书</span><strong>{count(readyRules)}<em> / 6</em></strong><small>{readyRules==null?'配置状态待读取':`${readyRules} 类已启用 · 日历${ruleLabels[rules[2].state]}`}</small></div>
  </div>
  <WorkbenchAdmission products={sources.value} refreshVersion={refreshVersion} locked={locked} scenes={sceneRead.value}
   offers={offerRead.value} showRules={()=>scroll('luxury-workbench-rules')} showCalendar={openCalendar} showProducts={()=>scroll('luxury-workbench-pricing')}/>
  </div>
  <section className="luxury-workbench-rules" id="luxury-workbench-rules" aria-labelledby="luxury-rules-title">
   <header><div><h2 id="luxury-rules-title">规则配置与当前版本</h2><p>新商品选用配套的里程与场景政策。已签订单按签约版本履行。</p></div><button className="button" disabled={locked} onClick={documentRead.retry}>刷新规则状态</button></header>
   {readState(documentRead)}
   <section className="luxury-workbench-r4" aria-label="豪车申请文书">
    <header><strong>申请须知与独立授权</strong>
     <span>主驾订阅与随机抽卡共用</span>
     {can(api.session?.user.permissions??[],'legal-documents.write')?<Command
       label="登记申请文书" submitLabel="登记两份草稿" permission="legal-documents.write"
       path="/admin/luxury/application-notices/drafts" after={documentRead.retry} disabled={locked}
       onResult={result=>{const items=(result as {items?:WorkbenchDocument[]})?.items;if(Array.isArray(items))setNoticeReceipts(items);}}
       note="仅登记豪车申请须知和人工信用核验说明。相同正文沿用已有版本，核对后请分别启用。"
       successReceipt="已核对登记结果。草稿须单独启用，不影响电车申请和已签合同。"/>:null}
    </header>
    <p>申请须知用于提交申请。人工核验须客户另行授权，仅用于资格审核。履约保证金按合同载明的固定金额收取。</p>
    <div className="luxury-workbench-row-actions">{noticeRules.map(rule=>{
      const row=workbenchRuleState(rule.type,documents);
      const receipt=noticeReceipts.find(item=>item.type===rule.type);
      const target=receipt?(documents?.find(item=>item.id===receipt.id)??receipt):row.latest;
      const status=row.state==='CONFLICT'?ruleLabels.CONFLICT:target?.status==='DRAFT'?'草稿待核对':ruleLabels[row.state];
      return <GuidanceLink key={rule.type} href={workbenchRuleHref(rule.type,target?.id)}>{rule.title} · {target?'第 '+target.version+' 版 · ':''}{status}</GuidanceLink>;
    })}</div>
   </section>
   <section className="luxury-workbench-r4" aria-label="主驾 R4 文书">
    <header><strong>主驾 R4 · 临租日价补差</strong>
     <span>{canUpgrade?'可从已发布商品追加新版，发布时核验正文':'逐份核对并启用 M01 至 M06，随后追加商品新版'}</span>
     {can(api.session?.user.permissions??[],'legal-documents.write')?<Command
      label="登记主驾 R4 文书" submitLabel="登记六份文书草稿" permission="legal-documents.write"
      path="/admin/luxury/maincar/r4/document-drafts" after={documentRead.retry} disabled={locked}
      onResult={result=>{const items=(result as {items?:WorkbenchDocument[]})?.items;if(Array.isArray(items))setRegistered(items);}}
      note="登记 M01–M06 六份主驾文书草稿，同一正文沿用已有版本。请分别核对后启用。"
      successReceipt="已登记主驾文书，请逐份核对版本。此操作不会启用草稿。"/>:null}
    </header>
    <p>{dailyRentDescription}</p>
    <div className="luxury-workbench-row-actions">{dayRules.map(rule=>{
     const receipt=registered.find(item=>item.type===rule.type);
     const target=receipt?documents?.find(item=>item.id===receipt.id)??receipt:rule.latest?.status==='DRAFT'?rule.latest:rule.active??rule.latest;
     return <GuidanceLink key={rule.type} href={workbenchRuleHref(rule.type,target?.id)}>{rule.code} {rule.title} · {target?.status==='DRAFT'?'草稿待核对':ruleLabels[rule.state]}</GuidanceLink>;
    })}</div>
   </section>
   <p>原分段版规则与平台共用日历</p>
   <div className="luxury-workbench-rule-grid">{rules.slice(0,3).map(rule=><article key={rule.key}>
    <header><h3>{rule.title}</h3><span className={'luxury-workbench-badge '+(rule.state==='READY'?'is-ready':'is-pending')}>{ruleLabels[rule.state]}</span></header>
    <div className="luxury-workbench-rule-facts">{rule.active?<><strong>当前第 {rule.active.version} 版 · {rule.active.title}</strong>{rule.facts.length?<ul>{rule.facts.map((fact,index)=><li key={index}>{fact}</li>)}</ul>:<p>{rule.active.bodyReadFailed?'正文读取失败，需打开原文核对。':'请打开原文核对正文。'}</p>}</>:<p>{rule.state==='MISSING'?'尚未建立规则版本':rule.state==='UNCONFIRMED'?`已有第 ${rule.latest?.version} 版，待核对启用`:rule.state==='CONFLICT'?'存在多个已启用版本，须先核对冲突':'正在核实规则来源'}</p>}{rule.latest&&rule.active&&rule.latest.id!==rule.active.id?<p className="luxury-workbench-warning">另有第 {rule.latest.version} 版待核对。</p>:null}</div>
    <p className="luxury-workbench-configurable">{rule.configure}</p>
    <div className="luxury-workbench-row-actions">{rule.key==='calendar'?<button className="button" disabled={locked||!documents} onClick={openCalendar}>配置覆盖日期</button>:null}<GuidanceLink href={rule.href}>{rule.active?'查看已启用正文':rule.latest?'核对待启用版本':'打开规则档案'}</GuidanceLink></div>
    <details className="luxury-workbench-guide"><summary>下一步怎么配置</summary><p>{rule.instruction}</p></details>
   </article>)}</div>
   <div className="luxury-workbench-templates" aria-label="签署文书状态">{rules.slice(3).map(rule=><div key={rule.key}><strong>{rule.title}</strong><span className={'luxury-workbench-badge '+(rule.state==='READY'?'is-ready':'is-pending')}>{ruleLabels[rule.state]}{rule.active?` · 第 ${rule.active.version} 版`:''}</span><GuidanceLink href={rule.href}>{rule.latest?'查看对应正文':'打开文书档案'}</GuidanceLink></div>)}</div>
   <aside className="luxury-workbench-attention"><strong>平台统一日历</strong><p>所有豪车商品共用此日历的日期安排。车型的预约提前量随定价确定，场景库存随实车档期更新。首次和分段启用主驾沿用系统年度工作日历。</p></aside>
   <div id="luxury-workbench-calendar">{calendarDocuments.current?<><RestorationCalendarEditor docs={calendarDocuments.current} disabled={!documents} onSaved={row=>setSaved(current=>[...current.filter(doc=>doc.id!==row.id),row])}/>{!documents?<p className="luxury-workbench-warning">已填写的日历内容保留在本页。规则档案尚未重新核实，暂时不能保存。</p>:null}</>:<p className="luxury-workbench-warning">请先读取规则档案，再配置日历。</p>}</div>
  </section>
  </div>
 </div>;
}
