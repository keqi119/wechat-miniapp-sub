import {termPriceText} from './term-pricing';
import {actions,readReleasePlan,releaseReady,ReleaseReview} from './maincar-release';
import {useCallback,useEffect,useRef,useState} from 'react';
import {luxuryProductSections,type LuxuryProductSection} from '../luxury-product-framework';
import type {DeskEditor} from './workbench-detail';
import {LuxuryWorkbenchOverview} from '../luxury-product-workbench';
import {api,can,money} from '../core';
import {productWarehouseHref} from '../product-business';
import {directory,Gate,Pager,ReadState,StatusFilter,useQueue,useRead,type Execute} from './workspace';
import {offerReviewGaps,mainCarRights,modelLabel,carLabel,itemPath,offersPath,statusNames,type Offer,type Model,type Car,type Document} from './models';
import {mainCarProductVersions,OfferEditor,SourceEditor,type SourceVersion} from './editors';
import {vehicleStatus} from './stock-status';
import {verifyOfferPublishChecks,vehicleBlockerLink,type OfferPublishChecks} from './offer-publish-checks';
import {dailyRentDescription,mainCarR4Documents,workbenchRuleHref} from '../luxury-product-workbench-model';
import {GuidanceLink} from '../guidance-link';
import {BlindBoxLaunchReview} from './blind-box-launch';

export function LuxuryProductWorkbench({center=false}:{center?:boolean}){return <Gate><SourceWorkbench center={center}/></Gate>;}
function SourceWorkbench({center}:{center:boolean}){
 const [hash,setHash]=useState(()=>window.location.hash);
 useEffect(()=>{const read=()=>setHash(window.location.hash);window.addEventListener('hashchange',read);window.addEventListener('process-location',read);return()=>{window.removeEventListener('hashchange',read);window.removeEventListener('process-location',read);};},[]);
 const params=new URLSearchParams(hash.split('?')[1]),recordId=params.get('record');
 const view=params.get('view'),editRecordId=!view||view==='new-version'?recordId||undefined:undefined;
 const section:LuxuryProductSection=luxuryProductSections.find(item=>item.key===params.get('section'))?.key||'pricing';
 const selectSource=(id?:string)=>{
  params.set('section','pricing');
  params.delete('versionId');
  params.delete('offerVersionId');
  if(id){params.set('record',id);params.set('view','new-version');}
  else {params.delete('record');if(center)params.set('view','create');else params.delete('view');}
  window.location.hash='#luxury-product-workbench?'+params;
 };
 const user=api.session?.user,rights=mainCarRights(user),canReadSources=can(user?.permissions||[],'products.read');
 const canDraft=rights.source&&canReadSources;
 const blindBox=hash.split('?')[0]==='#luxury-draw-workbench'||params.get('line')==='blind-box';
 const q=useQueue<Offer>(offersPath,'',1,{intentScope:'pricing'});
 const [albumLocked,setAlbumLocked]=useState(false);
 const [offerLocked,setOfferLocked]=useState(false),locked=q.locked||offerLocked||albumLocked;
 const [seenScope,markScope]=useState<string>();
 const savedScope=q.completedAction?.scopeWrite&&q.completedResultId;
 const [dirty,markDirty]=useState(false);
 const leaveEditor=()=>{
  if(!dirty)return true;
  if(!window.confirm((blindBox?'套餐':'定价')+'有未保存的修改，确认放弃这些修改？'))return false;
  markDirty(false);return true;
 };
 useEffect(()=>{
  if(!dirty)return;
  const warn=(e:BeforeUnloadEvent)=>{e.preventDefault();e.returnValue='';};
  const navigating=(e:MouseEvent)=>{
   if(!center||e.defaultPrevented||e.ctrlKey||e.metaKey||e.shiftKey||e.altKey||e.button!==0)return;
   const a=(e.target as Element)?.closest<HTMLAnchorElement>('a[href]');
   if(a&&a.target!=='_blank'&&a.hash&&a.hash!==window.location.hash&&!leaveEditor()){e.preventDefault();e.stopPropagation();}
  };
  window.addEventListener('beforeunload',warn);
  document.addEventListener('click',navigating);
  return ()=>{window.removeEventListener('beforeunload',warn);document.removeEventListener('click',navigating);};
 },[dirty,center,blindBox]);
 return <section className="luxury-admin luxury-workbench-host">
  <header><div><h1>{center?blindBox?'豪车抽卡订阅':'豪车主驾订阅':'豪车产品工作台'}</h1></div><div className="luxury-admin-actions"><button className="button" disabled={locked} onClick={()=>{if(leaveEditor())q.refresh();}}>刷新工作台</button>
   {canReadSources&&!blindBox&&(!center||!recordId)?<a className="button" href={productWarehouseHref('LUXURY',recordId||undefined)} aria-disabled={locked} onClick={event=>{if(locked||!center&&!leaveEditor())event.preventDefault();}}>{center?'历史版本':'返回豪车产品仓库'}</a>:null}

  </div></header>
  {q.notice}
  {!center&&<nav className="luxury-workbench-row-actions" aria-label="豪车产品线">
   <a className={'button '+(!blindBox?'primary':'')} href="#luxury-product-workbench" aria-current={!blindBox?'page':undefined} aria-disabled={locked} onClick={event=>{if(locked||!leaveEditor())event.preventDefault();}}>主驾订阅</a>
   <a className={'button '+(blindBox?'primary':'')} href="#luxury-product-workbench?line=blind-box" aria-current={blindBox?'page':undefined} aria-disabled={locked} onClick={event=>{if(locked||!leaveEditor())event.preventDefault();}}>随机抽卡订阅</a>
  </nav>}
  {blindBox?<BlindBoxLaunchReview center={center} onDirty={markDirty} refreshVersion={q.refreshVersion} write={rights.write} locked={locked} onLockedChange={setOfferLocked}/>:<LuxuryWorkbenchOverview center={center} dirty={dirty}
    scopeResult={{id:savedScope,review:!!savedScope&&seenScope!==savedScope&&!!q.completedAction?.scopeWrite?.confirm,
     dismiss:()=>markScope(savedScope),feedback:q.scopeError}}
    inlinePricing={(id,inline)=><SourceVersionEditor onDirty={markDirty} key={id+':'+q.refreshVersion} id={id} execute={q.execute} locked={locked} inline={inline}/>}
    leaveEditor={leaveEditor} albumDisabled={q.locked||offerLocked} guardAlbum={setAlbumLocked} section={section} recordId={editRecordId} refreshVersion={q.refreshVersion} locked={locked} canDraft={canDraft} canOffer={rights.write} onPricingRecord={selectSource} executePricing={q.execute}
   savedProductId={q.completedAction?.source&&!q.completedAction.scopeWrite&&!q.completedAction.sourcePublication&&!q.completedAction.versionChange?(q.completedAction.reviewProductId??q.completedResultId):undefined} savedReviewVersion={q.completedAction?.reviewProductId?q.completedResultId:undefined}
   pricing={canDraft?editRecordId?<SourceVersionEditor onDirty={markDirty} key={editRecordId+':'+q.refreshVersion} id={editRecordId} execute={q.execute} locked={locked}/>:<SourceEditor onDirty={markDirty} key={q.refreshVersion} execute={q.execute} locked={locked}/>:<p>当前账号的权限仅支持查阅所授权的豪车产品资料。</p>}
   offers={(selection,opened)=><Products embedded {...selection} onCommitted={id=>{q.refresh();if(id)opened(id);}} onLockedChange={setOfferLocked}/>}/>}
 </section>;
}
function SourceVersionEditor({id,execute,locked,onDirty,inline}:{inline?:DeskEditor;id:string;execute:Execute;locked:boolean;onDirty:(value:boolean)=>void}){
 const read=useCallback(async()=>{
  const record=await api.request<{id:string;revision:number;versions:SourceVersion[];luxuryPricingModelId?:string|null}>(itemPath('/admin/products',id),{permission:'products.read'});
  if(record.id!==id||!Number.isInteger(record.revision)||!record.versions.length||record.versions.some(v=>v.productId!==id||v.businessKind!=='LUXURY_MAINCAR'||![1,3].includes(v.configurationVersion)))throw Error('此产品无法作为主驾来源，请在豪车产品仓库核对业务与版本。');
  if(!record.luxuryPricingModelId&&(record.versions.some(v=>v.modelDefinitionIds.length!==1)||new Set(record.versions.flatMap(v=>v.modelDefinitionIds)).size!==1))throw Error('历史定价的车型范围不一致。请在豪车产品仓库核对各版本，再按具体车型维护定价。');
  const version=record.versions.reduce((latest,current)=>current.version>latest.version?current:latest);
  const suggestions=new Set<boolean>();
  if(typeof version.scarceVehicle!=='boolean'){
   const offers=await directory<Offer>(offersPath+'?status=PUBLISHED','luxury.read').catch(()=>[]);
   const priceIds=new Set(record.versions.map(row=>row.id));
   for(const offer of offers)if(priceIds.has(offer.productVersionId)&&typeof offer.policyDraft?.scarce==='boolean')suggestions.add(offer.policyDraft.scarce);
  }
  return {id,revision:record.revision,versions:record.versions,version:{...version,luxuryPricingModelId:record.luxuryPricingModelId},suggestedScarcity:suggestions.size===1?[...suggestions][0]:undefined};
 },[id]);
 const source=useRead(read);
 if(source.value&&inline&&source.value.version.id!==inline.expectedVersion)return <p role="alert">已产生新版本，请刷新工作台后继续。</p>;
 return source.value?<SourceEditor inline={inline} onDirty={onDirty} execute={execute} locked={locked} prior={source.value}/>:<ReadState {...source}/>;
}

export function MainCarProductsPage(){return <Gate><Products/></Gate>;}
type ProductsProps={
 embedded?:boolean;
 selectedId?:string;
 productId?:string;
 sourceVersionId?:string;
 create?:boolean;
 append?:boolean;
 upgradeDaily?:boolean;
 onCommitted?:(id?:string)=>void;
 onLockedChange?:(locked:boolean)=>void;
};
type OfferPanel={type:'offer'|'detail'|'version';epoch:number;scope:string;id?:string};
export function Products({embedded=false,selectedId,productId,sourceVersionId,create=false,append=false,upgradeDaily=false,onCommitted,onLockedChange}:ProductsProps){
 const [page,setPage]=useState(1),[status,setStatus]=useState('');
 const [panel,setPanel]=useState<OfferPanel>();
 const q=useQueue<Offer>(offersPath,status,page),rights=mainCarRights(api.session?.user);
 const scope=JSON.stringify([productId,sourceVersionId,selectedId,create,append,upgradeDaily]);
 const active=panel?.epoch===q.refreshVersion&&panel.scope===scope?panel:undefined;
 useEffect(()=>{
  if(selectedId)setPanel({type:append?'version':'detail',epoch:q.refreshVersion,scope,id:selectedId});
  else if(create&&sourceVersionId)setPanel({type:'offer',epoch:q.refreshVersion,scope});
  else setPanel(undefined);
 },[scope]);
 useEffect(()=>{
  onLockedChange?.(q.locked);
  return ()=>onLockedChange?.(false);
 },[q.locked,onLockedChange]);
 const seenAction=useRef(q.completedAction);
 useEffect(()=>{
  const done=q.completedAction;
  if(!done||seenAction.current===done)return;
  seenAction.current=done;
  if(done.offerVoidId)setPage(1);
  if(q.completedResultId)setPanel({type:'detail',epoch:q.refreshVersion,scope,id:q.completedResultId});
  onCommitted?.(q.completedResultId);
 },[q.completedAction,q.completedResultId,q.refreshVersion,onCommitted,scope]);
 const open=(type:OfferPanel['type'],id?:string)=>setPanel({type,epoch:q.refreshVersion,scope,id});
 const change=(p:number)=>{setPage(p);setPanel(undefined);};
 function refresh(){
  q.refresh();
  if(active?.type==='detail')setPanel({...active,epoch:q.refreshVersion+1});
 }
 return <section className="luxury-admin"><header><div>{embedded?<h2>商品版本与发布</h2>:<h1>主驾商品</h1>}{!embedded?<a href="#luxury-packages">历史固定套餐</a>:null}</div><div className="luxury-admin-actions"><button className="button" disabled={q.locked} onClick={refresh}>刷新</button>{!productId&&rights.source&&<a className="button" href="#luxury-product-workbench" aria-disabled={q.locked} onClick={event=>{if(q.locked)event.preventDefault();}}>登记来源产品</a>}{rights.write&&(!productId||create&&!selectedId)&&<button className="button primary" disabled={q.locked} onClick={()=>open('offer')}>新建商品草稿</button>}</div></header>
 {q.notice}{active&&<div><button className="button" disabled={q.locked} onClick={()=>setPanel(undefined)}>关闭当前面板</button>
 {active.type==='offer'?rights.write?<OfferEditor locked={q.locked} execute={q.execute} productId={productId} sourceVersionId={sourceVersionId}/>:<p>当前账号无新建商品草稿权限。</p>:<OfferDetail key={active.id+':'+q.refreshVersion} id={active.id!} upgradeDaily={upgradeDaily} productId={productId} sourceVersionId={sourceVersionId} edit={active.type==='version'} writable={rights.write} locked={q.locked} execute={q.execute} newVersion={()=>open('version',active.id)} refresh={refresh}/>}</div>}
 {!productId&&<><StatusFilter status={status} values={['DRAFT','PUBLISHED','VOIDED']} defaultLabel="草稿及已发布" disabled={q.locked} onChange={v=>{setStatus(v);change(1);}}/>
 {!q.list.value?<ReadState {...q.list}/>:<><div className="luxury-admin-list">{q.list.value.items.map(row=><article className="panel luxury-admin-card" key={row.id}><small>对客商品名</small><strong>{row.title} · 商品第 {row.version} 版</strong><span>{statusNames[row.status]} · {row.yearMin===row.yearMax?row.yearMin:row.yearMin+'–'+row.yearMax} 款</span>{row.status==='PUBLISHED'&&<span>{termPriceText(row.termMonthlyFees)||money(row.monthlyFeeAmount)+" / 月"} · {row.canApply?'可申请':'暂不可申请'}</span>}<button className="button" disabled={q.locked} onClick={()=>open('detail',row.id)}>{row.status==='VOIDED'?'查看版本':'核对版本'}</button></article>)}</div>{!q.list.value.items.length&&<p>当前状态下暂无主驾商品。</p>}<Pager page={page} total={q.list.value.total} change={change} locked={q.locked}/></>}</>}
 </section>;
}
function OfferDetail({id,productId,sourceVersionId,upgradeDaily,edit,writable,locked,execute,newVersion,refresh}:{
 id:string;productId?:string;sourceVersionId?:string;upgradeDaily?:boolean;edit:boolean;writable:boolean;locked:boolean;execute:Execute;newVersion:()=>void;refresh:()=>void;
}){
 const [confirmVoid,setConfirmVoid]=useState(false);
 const fetchDetail=useCallback(async(signal?:AbortSignal)=>{
  const result=await api.request<Offer>(itemPath(offersPath,id),{permission:'luxury.read',signal});
  if(result.id!==id)throw Error('商品读取结果与当前记录不一致');
  if(!edit&&sourceVersionId&&sourceVersionId!==result.productVersionId)throw Error('商品与当前定价版本不一致，请返回车型重新核对。');
  if(productId){
   const versions=await mainCarProductVersions();
   if(!versions.some(version=>version.id===result.productVersionId&&version.productId===productId))
    throw Error('此商品不属于当前车型产品，请重新选择');
  }
  if(edit&&result.status!=='VOIDED'){
   const checks=await getPublishChecks(result,signal);
   if(!checks.latest||checks.revision!==result.revision)throw Error('商品版本已变化，请刷新后重新核对。');
  }
  return result;
 },[id,productId,edit,sourceVersionId]);
 const detail=useRead(fetchDetail),row=detail.value;
 if(!row)return <ReadState {...detail}/>;
 if(edit&&writable&&row.status!=='VOIDED')return <OfferEditor prior={row} upgradeDaily={upgradeDaily} productId={productId} sourceVersionId={sourceVersionId} locked={locked} execute={execute}/>;
 return <article className="panel luxury-admin-form"><div><span className="lc-governance">对客商品名</span><h2 className="lc-good-name">{row.title} · 第 {row.version} 版</h2></div><p>{row.description}</p><p>{row.category==='BUSINESS'?'商务':'性能'} · {row.yearMin===row.yearMax?row.yearMin:row.yearMin+'–'+row.yearMax} 款 · {statusNames[row.status]}</p><p>车况承诺 · {row.conditionStandard}</p><p>特殊限制 · {row.policyDraft.specialRestrictions||'待核定'}</p>
 <OfferApproval row={row} execute={execute} writable={writable} locked={locked||confirmVoid} newVersion={newVersion} refresh={refresh}/>
 {row.status==='DRAFT'&&writable&&<div>
  {!confirmVoid?<button type="button" className="button danger" disabled={locked} onClick={()=>setConfirmVoid(true)}>作废草稿</button>:
   <div className="luxury-admin-notice" role="alertdialog" aria-label="作废主驾商品草稿">
    <p>确认作废“{row.title} · 第 {row.version} 版”？作废后保留版本记录，可在“已作废”中查看，本版无法再发布。</p>
    <div className="luxury-admin-actions">
     <button type="button" className="button" disabled={locked} onClick={()=>setConfirmVoid(false)}>取消</button>
     <button type="button" className="button danger" disabled={locked} onClick={()=>void execute({
      path:itemPath(offersPath,row.id)+'/void',
      body:{revision:row.revision},
      readPath:offersPath,
      label:'作废主驾商品草稿',
      offerVoidId:row.id,
     })}>确认作废</button>
    </div>
   </div>}
 </div>}
 </article>;
}
type ReviewCar=Car&{cooperationOwner?:{id:string}|null;cooperationRegistration?:{owners:{id:string}[]}|null};
async function getPublishChecks(row:Offer,signal?:AbortSignal){
 const result=await api.request<OfferPublishChecks>(itemPath(offersPath,row.id)+'/publish-checks',{permission:'luxury.read',signal});
 return verifyOfferPublishChecks(result,row.id,row.vehicleIds);
}
function OfferApproval({row,execute,writable,locked,newVersion,refresh}:{
 row:Offer;execute:Execute;writable:boolean;locked:boolean;newVersion:()=>void;refresh:()=>void;
}){
 const load=useCallback(async()=>{
  const [versions,models,cars,docs]=await Promise.all([mainCarProductVersions(),directory<Model>('/admin/model-definitions','model-definitions.read'),directory<ReviewCar>('/admin/vehicles','vehicles.read'),directory<Document>('/admin/legal-documents?productType=LUXURY_SUBSCRIPTION','legal-documents.read')]);
  return {product:versions.find(v=>v.id===row.productVersionId),models,cars,docs};
 },[row]);
 const sources=useRead(load);
 const voided=row.status==='VOIDED';
 const loadChecks=useCallback(async(signal?:AbortSignal)=>voided?undefined:await getPublishChecks(row,signal),[row,voided]);
 const checks=useRead(loadChecks),sameRevision=checks.value?.revision===row.revision;
 const legacy=sameRevision?checks.value:undefined;
 const current=!!legacy?.latest;
 const selectedSource=sources.value?.product;
 const combined=row.status==='DRAFT'&&!!(selectedSource?.termMonthlyFees||row.termMonthlyFees);
 const [review,setReview]=useState(false);
 const loadPlan=useCallback(async(signal?:AbortSignal)=>{
  if(!combined||!current)return;
  if(!selectedSource?.termMonthlyFees||!selectedSource.termDepositAmounts)throw Error('请先核对商品引用的三档定价及保证金。');
  return readReleasePlan(selectedSource,row.policyDraft.stockMode??'SELECTED',signal,row);
 },[combined,current,row,selectedSource]);
 const release=useRead(loadPlan),plan=release.value;
 // The direct endpoint checks an already linked car. A tiered draft must use the
 // transaction's own plan instead. Never fall back to a separate per-car publish.
 const checked=combined&&current?plan&&legacy?{...legacy,sourceBlockers:plan.blockers,vehicles:plan.vehicles}:undefined:legacy;
 if(!sources.value)return <ReadState {...sources}/>;
 const {product,models,cars,docs}=sources.value,policy=row.policyDraft;
 const doc=(id?:string)=>{const d=docs.find(v=>v.id===id);return d?<GuidanceLink href={workbenchRuleHref(d.type,d.id)}>{d.title} · 第 {d.version} 版</GuidanceLink>:'待核对';};
 const limit=policy.conditionLimits;
 const gaps=offerReviewGaps(row,product,docs);
 const canRelease=mainCarRights(api.session?.user).source&&can(api.session?.user.permissions??[],'goods.write');
 const complete=current&&checked?.canPublish&&!gaps.length&&!checked.sourceBlockers.length&&checked.vehicles.every(vehicle=>!vehicle.blockers.length)
  &&(!combined||canRelease&&releaseReady(plan));
 const draft=row.status==='DRAFT';
 const sourceHref=product?productWarehouseHref('LUXURY',product.productId)+'&'+new URLSearchParams({versionId:product.id}):productWarehouseHref('LUXURY');
 const pricingHref=product?'#luxury-product-workbench?'+new URLSearchParams({record:product.productId,view:'details'}):'#luxury-product-workbench';
 const segmented=product?.configurationVersion===3||row.schema==='LUXURY_MAINCAR_SEGMENTED_V1';
 const currentPolicy=policy.commercialRevision==='LUXURY_MAINCAR_COMMERCIAL_V2';
 const daily=docs.some(doc=>doc.id===policy.scenePolicyDocumentId&&doc.type==='luxury-scene-policy-v3');
 const mileageType=segmented?'usage-policy-luxury-maincar-monthly-v'+(daily?'3':currentPolicy?'2':'1'):'usage-policy-luxury-maincar-quarter-v1';
 const sceneType='luxury-scene-policy-v'+(daily?'3':currentPolicy?'2':'1');
 function policyHref(type:string,docId?:string){
  const doc=docs.find(row=>row.id===docId)||docs.filter(row=>row.type===type).sort((a,b)=>b.version-a.version)[0];
  return workbenchRuleHref(type,doc?.id);
 }
 const mileageHref=policyHref(mileageType,segmented?policy.monthlyPolicyDocumentId:policy.quarterPolicyDocumentId);
 const sceneHref=policyHref(sceneType,policy.scenePolicyDocumentId);
 const sceneModels=policy.sceneModelDefinitionIds;
 const sceneScope=sceneModels===undefined?row.status==='DRAFT'?'待选择':'沿用本版原约定':sceneModels.length?sceneModels.map(id=>{
  const model=models.find(item=>item.id===id);
  return model?modelLabel(model):'车型资料待核对';
 }).join('、'):'仅主驾';
 const gapActions=gaps.map(gap=>({...gap,href:gap.message.startsWith('来源产品')?sourceHref:
  gap.message.startsWith('场景服务政策')?sceneHref:gap.href==='#legal-documents'?mileageHref:gap.href}));
 const backendAction=(code:string,message:string)=>{
  if(code.startsWith('MAINCAR_R4_')){
   const document=mainCarR4Documents.find(doc=>message.startsWith(doc.code));
   return document?{href:policyHref(document.type),action:'核对'+document.title}:{href:'#luxury-product-workbench?section=rules',action:'核对主驾文书'};
  }
  return code==='MAINCAR_MILEAGE_POLICY_UNAPPROVED'?{href:mileageHref,action:'核对里程政策'}:
  code==='MAINCAR_SCENE_POLICY_UNAPPROVED'?{href:sceneHref,action:'核对场景政策'}:
  code==='MAINCAR_TEMPLATE_REQUIRED'?{href:policyHref('ELECTRONIC_LUXURY_MAINCAR_SEGMENTED_V3'),action:'核对新版主驾合同'}:
  code==='SCENE_TEMPLATE_REQUIRED'?{href:policyHref('ELECTRONIC_LUXURY_SEGMENTED_SCENE_V3'),action:'核对新版场景确认书'}:
  code.startsWith('LUXURY_PRICING_')?{href:pricingHref,action:'办理当前车型定价'}:
  code==='MAINCAR_PRODUCT_UNAPPROVED'?{href:sourceHref,action:'核对定价版本'}:undefined;
 };
 return <><p>内部定价方案 · {product?<GuidanceLink href={sourceHref}>{product.name} · 定价第 {product.version} 版</GuidanceLink>:'未找到，请核对豪车产品仓库'}</p><p>月费 {termPriceText(row.termMonthlyFees??product?.termMonthlyFees)||money(row.monthlyFeeAmount??product?.monthlyFeeAmount)} · 超里程 {money(row.excessMileagePriceAmount??product?.excessMileagePriceAmount)}/公里</p>
 <p>车型 · {row.modelDefinitionIds.map(id=>{const m=models.find(m=>m.id===id);return m?modelLabel(m):'车型资料缺失';}).join('、')}</p><p>实车 · {row.vehicleIds.map(id=>{const c=cars.find(c=>c.id===id);return c?carLabel(c):'车辆资料缺失';}).join('、')||'待配置'}</p>
 <p>允许换用的车型 · {sceneScope}</p>
 {daily?<p>临租日价补差 · {dailyRentDescription}</p>:null}
 <p>车况限制 · {limit?['火烧'+(limit.allowFireDamage?'允许':'禁用'),'水淹'+(limit.allowFloodDamage?'允许':'禁用'),'结构损伤'+(limit.allowStructuralDamage?'允许':'禁用')].join('、'):'待核定'}</p>
 <p>{segmented?'月度里程政策':'季度里程政策'} · {doc(segmented?policy.monthlyPolicyDocumentId:policy.quarterPolicyDocumentId)}<br/>场景服务政策 · {doc(policy.scenePolicyDocumentId)}</p>
 {!voided&&<section className="luxury-source-gaps" data-stock-ready={combined&&complete?true:undefined} aria-label={draft?'发布前核对':'当前商品核对'}>
  <strong>{draft?'发布前核对':'当前商品核对'}</strong>
  {!checks.value?<ReadState error={checks.error} retry={refresh}/>:null}
  {checks.value&&!sameRevision?<p>商品版本已变化，请刷新后重新核对。</p>:null}
  {checked&&!checked.latest?<p>此版本已有更新版本，请核对最新商品草稿。</p>:null}
  {combined&&current&&!plan?<ReadState error={release.error} retry={refresh}/>:null}
  {combined&&plan&&<p>按车型发布，已勾选 {plan.vehicles.length} 台实车。确认后自动关联本版定价，无需逐车上架。</p>}
  {draft&&checked?.latest&&(!checked.canPublish||combined&&!canRelease)?<p>当前账号无权发布主驾商品。</p>:null}
  {combined&&plan&&!plan.canPublish&&plan.blockers.length===0&&plan.vehicles.every(v=>!v.blockers.length)&&canRelease&&<p>当前版本未通过发布核对，请刷新确认商品状态和发布权限。</p>}
  {gapActions.length>0&&<ul>{gapActions.map(gap=><li key={gap.message}><span>{gap.message}</span> {gap.href?<GuidanceLink href={gap.href}>{gap.action}</GuidanceLink>:null}</li>)}</ul>}
  {checked&&checked.sourceBlockers.length>0&&<ul>{checked.sourceBlockers.map((blocker,index)=>{
   const link=backendAction(blocker.code,blocker.message);
   return <li key={blocker.code+':'+index}><span>{blocker.message}</span> {link?<GuidanceLink href={link.href}>{link.action}</GuidanceLink>:null}</li>;
  })}</ul>}
  {checked&&checked.vehicles.length>0&&<ul>{checked.vehicles.map(vehicle=>{
   const car=cars.find(item=>item.id===vehicle.id);
   const owners=car?.cooperationRegistration?.owners;
   const ownerId=car?.cooperationOwner?.id||(owners?.length===1?owners[0].id:undefined);
   const stock=plan?.vehicles.find(item=>item.id===vehicle.id);
   return <li key={vehicle.id}><strong>{car?carLabel(car):'未找到车辆 · '+vehicle.id}</strong> <span>{vehicle.blockers.length?'待补齐':stock?actions[stock.action]:'已通过当前核对'}</span>
    {vehicle.occupancy&&<div>{vehicleStatus(vehicle)}</div>}
      {vehicle.blockers.length>0&&<ul>{vehicle.blockers.map((blocker,index)=>{
     const link=vehicleBlockerLink(vehicle.id,row.productVersionId,blocker,ownerId);
     return <li key={blocker.code+':'+index}><span>{blocker.message}</span> <GuidanceLink href={link.href}>{link.action}</GuidanceLink></li>;
    })}</ul>}
   </li>;
  })}</ul>}
  {draft&&gaps.length>0?<p>补齐来源后，可基于此版追加草稿。</p>:null}
 </section>}
 {draft&&writable&&<button type="button" className="button primary" disabled={locked||!complete} onClick={()=>{
  if(locked||!complete)return;
  if(combined){setReview(true);return;}
  void execute({path:itemPath(offersPath,row.id)+'/publish',body:{revision:row.revision},readPath:offersPath,label:'发布主驾商品'});
 }}>发布主驾商品</button>}
 {review&&combined&&product&&<ReleaseReview source={product} offers={[row]} draft={row} models={models} locked={locked||!complete} close={()=>setReview(false)} execute={execute}/>}
 {writable&&!voided&&<button className="button" disabled={locked||!current} onClick={newVersion}>基于此版追加草稿</button>}
 </>;
}
