import {lazy,Suspense,useCallback,useEffect,useState,type ReactNode} from 'react';
import {SceneScopePanel} from './luxury/scene-scope';
import './luxury/product-album.css';
import {api,can,money} from './core';
import {applicationStatus} from './luxury/application-status';
import {ReleaseReview} from './luxury/maincar-release';
import {DraftRuleReview,PriceDelta,RuleLedger,VersionLedger,type Desk,type DraftPrice} from './luxury/workbench-detail';
import {GuidanceLink} from './guidance-link';
import {productWarehouseHref} from './product-business';
import {useListField} from './luxury/list-location';
import {SceneStock} from './luxury/model-stock';
import {ProductStockStep} from './luxury/product-stock-step';
import {currentMainCarPricing,modelSceneDailyRent,type Offer,type Product} from './luxury/models';
import {startingRate,termPriceText,pricingRows,termsFor,mainCarTerms,type DisplayTerm} from './luxury/term-pricing';
import {displayOnly,MiniProgramPreview} from './luxury/term-preview';
import type {Execute} from './luxury/workspace';
import {workbenchProductProgress} from './luxury-product-workbench-model';

const ProductAlbum=lazy(()=>import('./luxury/product-album').then(mod=>({default:mod.ProductAlbum})));

export type PricingVersion=Product&{revision?:number;energyDescription?:string;conditions?:string};
export type ProductProgress=ReturnType<typeof workbenchProductProgress<PricingVersion,Offer>>[number];
export type WorkbenchSceneOffer={
 id:string;
 availableActions:string[];
 blockers?:{code:string;message:string}[];
};
export type OfferOperation={productId?:string;sourceVersionId?:string;selectedId?:string;create?:boolean;append?:boolean;upgradeDaily?:boolean};

function Badge({children,ready=false}:{children:ReactNode;ready?:boolean}){
 return <span className={'luxury-workbench-badge '+(ready?'is-ready':'is-pending')}>{children}</span>;
}

const sourceLabel=(source:PricingVersion)=>{
 if(source.status==='PUBLISHED'&&source.configurationVersion===3&&source.currentPricingVersionId===undefined)return '定价车型待登记';
 if(source.status==='PUBLISHED'&&source.currentPricingVersionId!==undefined){
  if(source.currentPricingVersionId!==source.id&&currentMainCarPricing(source))return '已启用 · 历史定价';
  if(typeof source.scarceVehicle!=='boolean')return '预约分类待确认';
 }
 return source.status==='DRAFT'?'定价草稿':source.status==='PUBLISHED'?(source.configurationVersion===3?'定价已发布':'连续版已发布'):source.status==='SUSPENDED'?'定价已暂停':source.status==='RETIRED'?'定价已停用':'定价待核验';
};
const currentPrice=(source:PricingVersion)=>source.configurationVersion===3&&currentMainCarPricing(source);
const sourcePrice=(source:PricingVersion)=>termPriceText(source.termMonthlyFees)||(Number.isSafeInteger(source.monthlyFeeAmount)?money(source.monthlyFeeAmount)+'／月':'月费待核定');
const sourceDailyPrice=(source:PricingVersion)=>{
 const amount=source.configurationVersion===3?modelSceneDailyRent(source.monthlyFeeAmount):undefined;
 return amount===undefined?'':' · 临租 '+money(amount)+'／日';
};
const sceneScopeLabel=(offer:Offer)=>offer.policyDraft.sceneModelDefinitionIds===undefined?
 (offer.status==='DRAFT'?'待配置':'沿用本版原约定'):offer.policyDraft.sceneModelDefinitionIds.length?
 `已选 ${offer.policyDraft.sceneModelDefinitionIds.length} 个车型`:'仅主驾';

export type ProductTab='pricing'|'supply'|'album'|'rules'|'preview';
const centerTabs:[ProductTab,string][]=[['pricing','定价与里程'],['supply','履约与换用'],['album','商品图册'],['rules','规则与文书'],['preview','预览与发布']];
const tabs:[ProductTab,string][]=[['pricing','定价与保证金'],['supply','履约与换用'],['album','商品图册'],['preview','预览与发布']];
export function availability(product:ProductProgress){
 if(product.mainCar==='UNKNOWN')return '待读取';
 if(!product.published.length)return '未上架';
 const bound=new Set(product.published.flatMap(v=>v.policyDraft?.stockMode==='MODEL'?[...v.vehicleIds,...(v.availableVehicleIds??[])]:v.vehicleIds)).size;
 if(product.published.some(v=>!Array.isArray(v.availableVehicleIds)))return bound+' 台已关联';
 const ready=new Set(product.published.flatMap(v=>v.availableVehicleIds!)).size;
 return ready+' / '+bound+' 台';
}
function intake(offer:Offer,source?:PricingVersion){
 return applicationStatus(offer,displayOnly(offer,source),source?.status==='SUSPENDED'||source?.status==='RETIRED');
}
const checkHref=(id:string)=>'#luxury-maincar-catalog?check='+encodeURIComponent(id);
function listingRows(product:ProductProgress){
 const version=product.latest;
 if(version.status!=='PUBLISHED'&&version.status!=='DRAFT')return termsFor(product.published[0]);
 if(version.termMonthlyFees||version.status!=='PUBLISHED')return termsFor(version);
 const current=product.published.find(offer=>offer.productVersionId===version.id);
 // Published customer prices and draft suggestions have separate sources.
 return current&&termsFor(current).length?termsFor(current):pricingRows(version,product.versions);
}
type PriceView='catalog'|'latest';

export function listing(product:ProductProgress,view:PriceView,picked?:string){
 const {latest,published}=product;
 const offer=view==='catalog'?(published.find(v=>v.id===picked)??published[0]):undefined;
 const source=offer?product.versions.find(v=>v.id===offer.productVersionId):latest;
 const terms=offer?termsFor(offer):listingRows(product);
 const active=offer?[offer]:published.filter(v=>v.productVersionId===latest.id);
 const known=product.mainCar!=='UNKNOWN';
 const results=active.map(item=>intake(item,source));
 const status=results.find(r=>r.ready)??results[0];
 const ready=status?.ready??false;
 const label=!known?'待核实':!active.length?product.hidden?.length?'人工下架':'未上架':status.label;
 const origin=offer?
  (offer.termMonthlyFees?'商品第 '+offer.version+' 版':terms.length>1?'分档发布':'单档发布'):
  latest.status==='DRAFT'?'定价草稿':sourceLabel(latest);
 return {terms,offer,source,active,ready,label,origin,detail:status?.detail};
}

export function inventoryLink(modelIds?:string[]){
 const params=new URLSearchParams();
 for(const id of new Set(modelIds))params.append('modelId',id);
 return '#luxury-inventory'+(params.size?'?'+params:'');
}
export function ProductPublishingList({center=false,products,selected,initialOffer,locked,choose,edit}:{
 center?:boolean;
 products:ProductProgress[];selected?:string;initialOffer?:string;locked:boolean;
 choose:(id:string,tab:ProductTab,version?:string,offer?:string)=>void;edit?:(id:string)=>void;
}){
 const [query,updateQuery]=useListField<string>('q','',undefined,center);
 const [filter,updateFilter]=useListField<string>('statusFilter','all',['all','draft','review','live','changed','unlisted'],center);
 const [view,setView]=useListField<PriceView>('priceView','catalog',['catalog','latest'],center);
 const [sort,updateSort]=useListField<string>('sort','current',['current','model','price'],center);
 const [pageIndex,updatePage]=useListField<string>('pageIndex','1',undefined,center);
 const setFilter=(value:string)=>{updateFilter(value);updatePage('1');};
 const setQuery=(value:string)=>{updateQuery(value);updatePage('1');};
 const [picked,setPicked]=useState<Record<string,string>>(()=>selected&&initialOffer?{[selected]:initialOffer}:{});
 const keyword=query.trim().toLocaleLowerCase();
 const shown=products.filter(product=>{
  if(filter==='draft'&&product.latest.status!=='DRAFT'&&!product.drafts.length)return false;
  if(filter==='live'&&!product.published.length)return false;
  if(filter==='unlisted'&&product.mainCar!=='UNPUBLISHED')return false;
  if(filter==='review'&&(!product.published.length||product.published.every(row=>
   intake(row,product.versions.find(v=>v.id===row.productVersionId)).ready)))return false;
  if(filter==='changed'&&(product.mainCar==='UNKNOWN'||!product.published.length||product.published.some(v=>v.productVersionId===product.latest.id)))return false;
  return !keyword||[product.latest.name,...[...product.published,...product.drafts].flatMap(offer=>
    [offer.title,...(offer.models??[]).map(m=>[m.brand,m.name,m.modelYear].join(' '))])].some(t=>t.toLocaleLowerCase().includes(keyword));
 });
 if(sort==='model')shown.sort((a,b)=>a.latest.name.localeCompare(b.latest.name,'zh-CN'));
 if(sort==='price'){
  const rate=(product:ProductProgress)=>startingRate(listing(product,view,picked[product.id]).terms)?.monthlyFeeAmount??Infinity;
  shown.sort((a,b)=>rate(a)-rate(b));
 }
 const size=15,pages=Math.max(1,Math.ceil(shown.length/size)),page=Math.min(pages,Math.max(1,Math.trunc(Number(pageIndex))||1));
 const clear=()=>{setQuery('');setFilter('all');};
 return <>
  <div className="lt-filters">
   <label className="luxury-publishing-search"><input type="search" aria-label="查找车型产品" value={query} onChange={e=>setQuery(e.target.value)} placeholder="搜索车型、年款或商品"/></label>
   <select aria-label="筛选商品状态" value={filter} onChange={e=>setFilter(e.target.value)}>
    <option value="all">全部状态</option><option value="live">已发布商品</option><option value="draft">有待办草稿</option>
    {center&&<option value="unlisted">未上架</option>}<option value="changed">新版定价未上架</option><option value="review">仅预览或暂不可申请</option>
   </select>
   {center&&<select aria-label="车型排序" value={sort} onChange={e=>{updateSort(e.target.value);updatePage('1');}}>
    <option value="current">默认排序</option><option value="model">车型名称</option><option value="price">月费从低到高</option>
   </select>}
   <div className="lt-price-view" role="group" aria-label="表内价格来源">
    <button type="button" aria-pressed={view==='catalog'} onClick={()=>setView('catalog')}>线上价优先</button>
    <button type="button" aria-pressed={view==='latest'} onClick={()=>setView('latest')}>最新定价</button>
   </div>
   {(keyword||filter!=='all')&&<button className="text-button" type="button" onClick={clear}>清空筛选</button>}
   <span aria-live="polite">{shown.length===products.length?'共 '+products.length:'已筛选 '+shown.length+' / '+products.length} 个车型</span>
  </div>
  <div className="luxury-publishing-table lt-products"><table aria-label="豪车产品发布进度">
   <thead><tr><th scope="col">车型产品<small>{view==='catalog'?'未上架显示最新定价':'含未发布草稿'}</small></th>
    {mainCarTerms.map(n=><th key={n} scope="col">{n} 个月<small>月费 / 保证金</small></th>)}
    {center&&<th scope="col">月里程<small>公里</small></th>}<th scope="col">履约车辆<small>可用 / 关联</small></th>
    {center&&<th scope="col">允许换用</th>}<th scope="col">商品状态</th><th scope="col">操作</th>
   </tr></thead>
   <tbody>{(center?shown.slice((page-1)*size,page*size):shown).map(product=>{
    const {terms,offer,source,active,ready,label,origin,detail}=listing(product,view,picked[product.id]);
    const main=(offer??product.published[0]??product.drafts[0])?.models?.[0];
    const title=main?[main.brand,main.name].join(' '):'内部定价方案 · '+product.latest.name;
    const latestChanged=product.published.length>0&&!product.published.some(v=>v.productVersionId===product.latest.id);
    const go=(tab:ProductTab)=>choose(product.id,tab,center?product.latest.id:source?.id,tab==='preview'?offer?.id:undefined);
    const mileage=offer?.mileagePolicy?.monthlyAllowanceKm??source?.mileagePerMonthKm;
    const scope=active[0]??product.drafts.find(row=>row.productVersionId===source?.id);
    const models=scope?.modelDefinitionIds??source?.modelDefinitionIds;
    const year=scope?.yearMin&&scope.yearMax!==scope.yearMin?scope.yearMin+'–'+scope.yearMax:main?.modelYear??scope?.yearMin;
    return <tr key={product.id} className={selected===product.id?'is-selected':undefined}>
     <th scope="row"><button type="button" className="lt-title" disabled={locked} onClick={()=>go('pricing')}>{title}</button>
      <small>{year?year+' 款 · ':''}{origin}</small>
      {offer&&product.published.length>1?<select className="lt-offer-choice" aria-label={title+'选择展示商品'} value={offer.id} disabled={locked}
       onChange={e=>setPicked({...picked,[product.id]:e.target.value})}>
        {product.published.map(v=><option value={v.id} key={v.id}>{v.title} · 商品第 {v.version} 版</option>)}
      </select>:null}
     </th>
     {mainCarTerms.map(n=>{
      const term=terms.find(v=>v.months===n);
      return <td className="lt-figure" key={n}>{term?<><strong>{money(term.monthlyFeeAmount)}</strong><small>{money(term.depositAmount)}</small></>:<span title="本档暂无可核实的价格">—</span>}</td>;
     })}
     {center?<><td className="lt-figure">{mileage==null?'未配置':mileage.toLocaleString('zh-CN')}</td>
      <td>{models?.length&&active.length?<a href={inventoryLink(models)}>{availability({...product,published:active})}</a>:availability({...product,published:active})}</td>
      <td>{scope?sceneScopeLabel(scope):product.mainCar==='UNKNOWN'?'待读取':'未配置'}</td>
     </>:<td><button className="text-button" disabled={locked} onClick={()=>go('supply')}>{availability({...product,published:active})}</button>
      <small>{active.length===1?sceneScopeLabel(active[0]):'履约与换用'}</small>
     </td>}
     <td><Badge ready={ready}>{label}</Badge>
      {center&&active.length?<small className="lc-intake-note">{ready?'已上架':'已上架 · '+detail}</small>:!center&&view==='catalog'&&product.published.length>0?<small>{product.published.length} 个已发布</small>:null}
      {center&&!ready&&active.length===1&&active[0].termMonthlyFees&&<small><a href={checkHref(active[0].id)}>{active[0].checkoutMode?'核对下单':'核对申请'}</a></small>}
      {latestChanged?<small className="lt-unlisted">{view==='latest'?'原商品仍展示':product.latest.status==='DRAFT'?'另有定价草稿':'新版未上架'}</small>:null}
      {product.drafts.length?<small>{product.drafts.length} 个待办理草稿</small>:null}
     </td>
     <td><div className="lt-shortcuts">{center?<button type="button" className="text-button" disabled={locked} onClick={()=>go('pricing')}>管理</button>:<>{edit?<button className="text-button" disabled={locked} onClick={()=>edit(product.id)}>定价</button>:null}
      <button className="text-button" disabled={locked} onClick={()=>go('preview')}>预览</button>
      <button className="text-button" disabled={locked} onClick={()=>go('supply')}>管理</button></>}
     </div></td>
    </tr>;
   })}</tbody>
  </table></div>
  {center&&pages>1&&<div className="lt-global-actions"><button className="button" disabled={page<=1} onClick={()=>updatePage(String(page-1))}>上一页</button><span>{page} / {pages}</span><button className="button" disabled={page>=pages} onClick={()=>updatePage(String(page+1))}>下一页</button></div>}
  {!shown.length?<p className="luxury-workbench-empty">没有符合搜索条件的豪车产品。</p>:null}
 </>;
}

function PriceTable({rows}:{rows:DisplayTerm[]}){
 return <div className="lt-matrix"><table aria-label="订阅周期与首月费用"><thead><tr>
  <th>订阅周期</th><th>月费</th><th>履约保证金</th><th>首月合计</th>
 </tr></thead><tbody>{mainCarTerms.map(n=>{
  const term=rows.find(t=>t.months===n);
  return <tr key={n}><th scope="row">{n} 个月</th>
   {term?<><td>{money(term.monthlyFeeAmount)}</td><td>{money(term.depositAmount)}</td><td>{money(term.monthlyFeeAmount+term.depositAmount)}</td></>:<td colSpan={3}>本周期尚未定价</td>}
  </tr>;
 })}</tbody></table></div>;
}

function PublishingPreview({product,source,preferred,onCompare}:{product:ProductProgress;source:PricingVersion;preferred?:string;onCompare:(id:string)=>void}){
 const related=[...product.published,...product.hidden??[]].filter(o=>o.productVersionId===source.id);
 const drafts=product.drafts.filter(o=>o.productVersionId===source.id);
 const rows=pricingRows(source,product.versions);
 const choices=[
  ...drafts.map(offer=>({id:offer.id,label:'草稿 · '+offer.title,offer,source,rows,showDraft:true})),
  ...(!related.length&&!drafts.length?[{id:'source',label:source.status==='DRAFT'?'定价草稿':'所选定价',source,rows,showDraft:source.status==='DRAFT'}]:[]),
  ...(product.hidden??[]).map(offer=>({id:offer.id,label:'已下架 · '+offer.title,offer,showDraft:false})),
  ...product.published.map(offer=>({id:offer.id,label:'线上 · '+offer.title,offer,showDraft:false})),
 ];
 const [id,setId]=useState(preferred??drafts[0]?.id??related[0]?.id??choices[0]?.id);
 const selected=choices.find(v=>v.id===id)??choices[0];
 return <div>{choices.length>1?<label className="lt-compare">预览版本<select aria-label="预览版本" value={selected.id} onChange={e=>{setId(e.target.value);onCompare(e.target.value);}}>
  {choices.map(v=><option key={v.id} value={v.id}>{v.label}</option>)}</select><small>仅切换预览，发布仍以上方选中的定价版本为准。</small></label>:null}
  <MiniProgramPreview key={selected.id} {...selected}/>
 </div>;
}

function WorkflowStep({title,status,ready,children}:{title:string;status:string;ready?:boolean;children:ReactNode}){
 return <li className="luxury-publishing-step"><div className="luxury-publishing-step-title"><h3>{title}</h3><Badge ready={ready}>{status}</Badge></div><div className="luxury-publishing-step-body">{children}</div></li>;
}

function mainCarHeading(source:PricingVersion,product:ProductProgress,models?:DraftPrice['models']){
 const id=source.luxuryPricingModelId||source.modelDefinitionIds[0];
 if(!id)return '主驾车型待核对';
 // Match by model ID, including when the live good is on an older configuration.
 const model=models?.find(row=>row.id===id)??[...product.drafts,...product.published,...product.hidden??[]]
  .flatMap(offer=>offer.models??[]).find(row=>row.id===id);
 return model?[model.brand,model.name].join(' ')+(model.modelYear?' · '+model.modelYear+' 款':''):'主驾车型待核对';
}

function GoodIdentity({offer,locked,open,adjust}:{offer:Offer;locked:boolean;open:()=>void;adjust?:()=>void}){
 const draft=offer.status==='DRAFT';
 const version=(draft?'商品草稿':offer.catalogState==='HIDDEN'?'已下架商品':'线上商品')+'第 '+offer.version+' 版';
 return <div className="lc-good-id" role="group" aria-label={version}>
  <div><span>对客商品名</span><strong>{offer.title}</strong></div>
  <span>{version}</span>
  <button type="button" className="button" disabled={locked} onClick={open}>{draft?'办理草稿':'核对商品'}</button>
  {adjust&&<button type="button" className="button" disabled={locked} onClick={adjust}>调整履约实车</button>}
 </div>;
}

export function ProductPublishingSteps({desk,tab,setTab,preferred,comparison,onCompare,backToList,guardAlbum,albumDisabled,product,source,mainTemplateReady,upgradeAvailable,refreshVersion,locked,canDraft,canOffer,offersKnown,showStock,toggleStock,chooseSource,openPricing,openOffers,openCalendar,executePricing}:{
 desk?:Desk;tab:ProductTab;setTab:(tab:ProductTab)=>void;preferred?:string;comparison?:string;onCompare:(id:string)=>void;backToList:()=>void;
 guardAlbum:(value:boolean)=>void;albumDisabled:boolean;
 upgradeAvailable:(offer:Offer)=>boolean;
 product:ProductProgress;source:PricingVersion;mainTemplateReady?:boolean;refreshVersion:number;locked:boolean;canDraft:boolean;canOffer:boolean;offersKnown:boolean;
 showStock:boolean;toggleStock:()=>void;chooseSource:(id:string,tab?:ProductTab)=>void;openPricing:()=>void;openOffers:(options:OfferOperation)=>void;openCalendar:()=>void;executePricing:Execute;
}){
 const readyPrice=currentPrice(source),drafts=product.drafts.filter(offer=>offer.productVersionId===source.id),live=[...product.published,...product.hidden??[]].filter(offer=>offer.productVersionId===source.id);
 const withFamily=(offer:Offer)=>('offerId' in offer?String(offer.offerId):offer.id);
 const latestFamily=new Map([...product.published,...product.hidden??[],...product.drafts].map(offer=>[withFamily(offer),offer]));
 const previousOffers=[...latestFamily.values()].filter(offer=>offer.productVersionId!==source.id);
 const target={productId:product.id,sourceVersionId:source.id};
 const scopedVehicles=[...new Set([...drafts,...live].flatMap(offer=>offer.vehicleIds))];
 const [confirmPrice,setConfirmPrice]=useState(false);
 const album=tab==='album';
 const terms=source.status==='SUSPENDED'||source.status==='RETIRED'?termsFor(source):
  live[0]?.publishedTerms?termsFor(live[0]):pricingRows(source,product.versions);
 const start=startingRate(terms);
 const legacy=source.configurationVersion===3&&!source.termMonthlyFees;
 const missingScarcity=typeof source.scarceVehicle!=='boolean';
 const canPublishPrice=canDraft&&source.status==='DRAFT'&&source.configurationVersion===3&&source.id===product.latest.id&&Number.isSafeInteger(source.revision)&&source.modelDefinitionIds.length>0&&!missingScarcity;
 const publishPrice=()=>{
  if(locked||!canPublishPrice)return;
  void executePricing({path:'/admin/products/'+encodeURIComponent(product.id)+'/publish',body:{revision:source.revision,versionId:source.id},label:'发布定价版本',readPath:'/admin/products',source:true,sourcePublication:{productId:product.id,versionId:source.id}});
 };
 const [quote,setQuote]=useState<DraftPrice>();
 const editable=!!desk&&canDraft&&!!desk.inlinePricing&&product.latest.id===source.id;
 const pricingForm='lc-current-version';
 const current=listing(product,'catalog');
 const comparisonRows=desk?.dirty?quote?.rows:terms;
 const reviewing=desk&&tab==='preview';
 const edit=()=>{
  if(product.latest.id!==source.id){chooseSource(product.latest.id,'pricing');return;}
  document.getElementById(pricingForm)?.querySelector<HTMLInputElement>('input[name="monthly3"]')?.focus();
 };
 const reviewOffer=drafts[0]??live[0];
 const sceneOffer=product.drafts[0]??reviewOffer??current.offer;
 const published=live.length===1?live[0]:undefined;
 const pending=drafts.length===1&&product.drafts.length===1?drafts[0]:undefined;
 const sameGoods=published?.offerId&&pending&&published.offerId===pending.offerId&&pending.version>published.version;
 const otherPrice=published?.offerId&&!drafts.length&&product.drafts.length===1&&product.drafts[0].offerId===published.offerId?
  product.versions.find(price=>price.id===product.drafts[0].productVersionId):undefined;
 const oldRelease=published&&published.documentRelease!==undefined&&published.documentRelease!=='R8';
 const templateHint=oldRelease?(published.catalogState==='HIDDEN'?'已下架':'线上')+'商品尚未匹配 R8':
  mainTemplateReady===true&&live.length?'合同模板已启用':'核对适用文书与生效版本';
 const [scopeEditing,setScopeEditing]=useState(false);
 const toggleScope=useCallback((open:boolean)=>{setScopeEditing(open);guardAlbum(open);},[guardAlbum]);
 useEffect(()=>()=>{if(scopeEditing)guardAlbum(false);},[scopeEditing,guardAlbum]);
 const phase=desk?.dirty?'有未保存的定价修改':source.status==='DRAFT'?'定价草稿':source.status==='PUBLISHED'?'已启用定价':source.status==='SUSPENDED'?'已停用':'历史版本';
 const [confirmRelease,setConfirmRelease]=useState(false);
  const [upgradeId,setUpgradeId]=useState<string>();
  const r8Base=desk&&tab==='rules'&&offersKnown&&canDraft&&canOffer&&can(api.session?.user.permissions??[],'goods.write')&&
    readyPrice&&source.id===product.latest.id&&source.termMonthlyFees&&source.termDepositAmounts&&
    live.length===1&&!product.drafts.length&&live[0].status==='PUBLISHED'&&live[0].offerId&&
    live[0].documentRelease!==undefined&&live[0].documentRelease!=='R8'?live[0]:undefined;
  useEffect(()=>{if(upgradeId!==r8Base?.id)setUpgradeId(undefined);},[upgradeId,r8Base?.id]);
 const combined=!!desk&&offersKnown&&!desk.dirty&&canDraft&&canOffer&&source.id===product.latest.id&&!!source.termMonthlyFees&&
  !!source.termDepositAmounts&&!!(canPublishPrice||readyPrice)&&(!!drafts.length||(!live.length&&!!previousOffers.length));
 const reviewOnly=!combined&&(!offersKnown||!!desk?.dirty||!canOffer||!readyPrice||drafts.length!==1);
 const saveReview=!!desk?.dirty&&editable&&canOffer&&offersKnown&&!!latestFamily.size&&!!quote?.valid;
 useEffect(()=>{
  if(desk?.reviewSaved&&combined&&!locked){
   setConfirmRelease(true);
   desk.reviewed?.();
  }
 },[desk?.reviewSaved,combined,locked]);
 return <section className={'luxury-workbench-operation luxury-publishing-detail'+(desk?' lc-desk':'')} aria-label="选中产品的办理步骤">
  <header><div>{desk?<><h2>{mainCarHeading(source,product,quote?.models)}</h2>
   <p className="lc-identity"><span>定价第 {source.version} 版 · {phase}</span>
    <span>{source.mileagePerMonthKm==null?'里程待核定':source.mileagePerMonthKm+' 公里／月'}</span></p>
   <p className="lc-identity"><span>{current.offer?'线上商品第 '+current.offer.version+' 版 · ':''}{current.label}</span>
    {drafts.map(o=><span key={o.id}>商品草稿第 {o.version} 版</span>)}</p>
   </>:<><h2>内部定价方案 · {source.name}</h2><p>{legacy&&start?.from?money(start.monthlyFeeAmount)+' 起／月 · 分档发布':sourcePrice(source)}{legacy&&start?.from?'':sourceDailyPrice(source)} · {source.mileagePerMonthKm==null?'里程待核定':source.mileagePerMonthKm+' 公里／月'}</p></>}</div>
   <button type="button" className="text-button lt-back-list" disabled={locked} onClick={backToList}>返回车型列表</button>
   <label>定价版本<select aria-label="定价版本" value={source.id} disabled={locked} onChange={event=>chooseSource(event.target.value)}>{product.versions.map(row=><option key={row.id} value={row.id}>第 {row.version} 版 · {desk&&row.status==='SUSPENDED'?'已停用':desk&&row.status==='PUBLISHED'?'已启用':sourceLabel(row)}</option>)}</select></label>
  </header>
  {!!product.hidden?.length&&<p className="lt-source-note">商品已人工下架。发布新版将保留下架状态。 <a href="#luxury-maincar-catalog">前往商品列表</a></p>}
  <nav className="pa-tabs lt-tabs" aria-label="车型详情">
   {(desk?centerTabs:tabs).map(([key,label])=><button key={key} type="button" aria-pressed={tab===key} disabled={locked&&tab!==key} onClick={()=>setTab(key)}>{label}</button>)}
  </nav>
  {desk&&tab==='pricing'&&<VersionLedger key={refreshVersion} product={product} source={source} locked={locked} dirty={desk.dirty} canDraft={canDraft} offersKnown={offersKnown} select={chooseSource} execute={executePricing} edit={edit}/>}
  {desk&&editable&&<div hidden={tab!=='pricing'}>{desk.inlinePricing!(product.id,{formId:pricingForm,expectedVersion:source.id,onQuote:setQuote})}</div>}
  {desk&&tab==='rules'&&<RuleLedger offer={reviewOffer??current.offer} documents={desk.documents}
      comparison={offersKnown&&live.length>0&&drafts.length>0?(published&&pending&&sameGoods?
       <DraftRuleReview key={pending.id+':'+refreshVersion} published={published} draft={pending} documents={desk.documents}
        dirty={desk.dirty} locked={locked} preview={()=>{setTab('preview');onCompare(pending.id);}}
        edit={readyPrice&&source.id===product.latest.id&&canDraft&&canOffer&&source.termMonthlyFees&&source.termDepositAmounts&&upgradeAvailable(pending)
         ?draft=>openOffers({...target,selectedId:draft.id,append:true,upgradeDaily:true}):undefined}/>:
       <p>当前商品与草稿不能自动对比，请在履约与换用中逐版核对。</p>):undefined}
      upgrade={otherPrice?<button type="button" className="button" disabled={locked||desk.dirty} onClick={()=>chooseSource(otherPrice.id,'rules')}>查看定价第 {otherPrice.version} 版的商品草稿</button>:r8Base&&<button type="button" className="button" disabled={locked||desk.dirty} onClick={()=>setUpgradeId(r8Base.id)}>核对 R8 换版</button>}/>}
  {reviewing&&<><PriceDelta live={offersKnown?current.offer?current.terms:[]:undefined} draft={comparisonRows} label={desk.dirty?'未保存':source.status==='DRAFT'?'草稿':'本版'}/>
    <div className="lc-checks">
     <button type="button" disabled={locked} onClick={()=>setTab('pricing')}><b>发布检查</b>{desk.dirty?(quote?.message||'请先保存定价草稿'):combined?'可一并核对定价和商品':!readyPrice?'核对定价发布状态':!reviewOffer?'待配置本版商品':'定价已启用'}</button>
     <button type="button" disabled={locked} onClick={()=>setTab('supply')}><b>{live[0]?.checkoutMode?'下单条件':'申请条件'}</b>{!offersKnown?'待读取':live.length?availability({...product,published:live}):drafts.length?'待发布后核对库存':'待核对关联车源'}</button>
     <button type="button" disabled={locked} onClick={()=>setTab('rules')}><b>文书提示</b>{templateHint}</button>
    </div></>}
  {reviewing&&desk.dirty?(quote?.valid?<MiniProgramPreview source={source} rows={quote.rows} showDraft/>:<p role="status">请先核对三档定价和保证金。</p>):tab==='preview'?<PublishingPreview key={comparison??preferred??'default'} preferred={comparison??preferred} onCompare={onCompare} product={product} source={source}/>:null}
  {album?<Suspense fallback={<div className="pa-notice" role="status">正在加载图册…</div>}>
   <ProductAlbum versionId={source.id} write={canOffer} disabled={albumDisabled} guard={guardAlbum}/>
  </Suspense>:<ol className="luxury-publishing-steps">
   {tab==='pricing'&&!editable&&<WorkflowStep title="核定车型定价" status={sourceLabel(source)} ready={readyPrice}>
    {desk&&<p>内部定价方案 · {source.name}</p>}
    <PriceTable rows={terms}/>
    <p>首月合计为首月订阅费与履约保证金之和。后续每个订阅月开始前支付当月月费。</p>
    {typeof source.scarceVehicle==='boolean'?<p>首次启用时，所选车型在起租日及履约期间有合格档期且可安排交付，可选今天或之后的日期。预约分类 · {source.scarceVehicle?'稀缺车型，恢复或换用至少提前 7 个自然日':'普通车型，恢复或换用至少提前 3 个工作日'}</p>:source.configurationVersion===3?<p>请追加定价版本并确认车型与预约分类后发布。</p>:null}
    <p>{source.termMonthlyFees?'场景临租按目标车 3 个月档计算，主驾按实际签约月费抵扣':'单价版本 · 可用 '+(source.months??'待核定')+' 个月'} · 超公里 {Number.isSafeInteger(source.excessMileagePriceAmount)?money(source.excessMileagePriceAmount)+'／公里':'待核定'}</p>
    {source.configurationVersion===3&&!source.termMonthlyFees?<p className="luxury-workbench-warning">{terms.length>1?'表中汇总了各周期最近发布的价格，原版本分别保存。':'本版仅有单一月费。'}请先核对三档定价和保证金，再将主驾商品关联到统一版本。已签订单沿用原约定。</p>:null}
    {source.conditions?<p>适用条件 · {source.conditions}</p>:null}{source.energyDescription?<p>能源费用 · {source.energyDescription}</p>:null}
    <div className="luxury-workbench-row-actions">
     {canPublishPrice&&!confirmPrice?<button className="button primary" disabled={locked} onClick={()=>setConfirmPrice(true)}>发布此定价版本</button>:null}
     {!desk&&<GuidanceLink href={productWarehouseHref('LUXURY',source.productId)}>查看定价详情</GuidanceLink>}
     {canDraft&&!desk?<button className="text-button" disabled={locked} onClick={openPricing}>{product.latest.status==='DRAFT'?'编辑定价草稿':source.configurationVersion===1?'追加分段定价':'修改三档定价'}</button>:null}
    </div>
    {canPublishPrice&&confirmPrice?<div className="luxury-workbench-attention">
     <p>确认启用第 {source.version} 版定价，下一步可在「履约与换用」核对车源。</p>
     <div className="luxury-workbench-row-actions"><button className="button" disabled={locked} onClick={()=>setConfirmPrice(false)}>取消</button><button className="button primary" disabled={locked} onClick={publishPrice}>确认发布定价</button></div>
    </div>:null}
    <button type="button" className="text-button" disabled={locked} onClick={()=>setTab('supply')}>核对履约与换用 →</button>
   </WorkflowStep>}
   {tab==='supply'&&<><WorkflowStep title="准备履约车辆" status={desk&&source.configurationVersion===3?'按车型和日期核对':readyPrice?'逐车核验':'等待定价发布'}>
    {(!desk||source.configurationVersion!==3)&&<p>给实车关联本版定价，启用对应履约方案及共享车源，再核对车况和合作协议。</p>}
    {desk?<ProductStockStep source={source} references={[...drafts,...live]} offerVersionId={reviewOffer?.id} vehicleIds={scopedVehicles} refreshVersion={refreshVersion}/>:readyPrice?<><button className="button" disabled={locked} aria-expanded={showStock} onClick={toggleStock}>{showStock?'收起履约车源':'核对履约车源'}</button>{showStock?<ProductStockStep source={source} vehicleIds={scopedVehicles} refreshVersion={refreshVersion}/>:null}</>:null}
   </WorkflowStep>
   <WorkflowStep title="配置主驾商品" status={!offersKnown?'待读取':drafts.length?`${drafts.length} 个草稿`:live.length?'已配置':'待配置'} ready={!!live.length}>
    <p>{source.termMonthlyFees?'在商品草稿中勾选履约实车，核对年款、车况和换用范围。确认发布时自动关联本版定价，无需逐车上架。':'确认车型年款、车况、履约车辆和允许换用的车型，引用已启用的里程及场景服务政策。'}</p>
    <div className="luxury-workbench-row-actions">
     {canOffer&&readyPrice&&offersKnown&&!drafts.length&&!live.length?(previousOffers.length?previousOffers.map(offer=><button className="button primary" key={offer.id} disabled={locked} onClick={()=>openOffers({...target,selectedId:offer.id,append:true})}>从 {offer.title} 追加新版</button>):<button className="button primary" disabled={locked} onClick={()=>openOffers({...target,create:true})}>新建本版商品草稿</button>):null}
     {[...drafts,...live].map(offer=><GoodIdentity key={offer.id} offer={offer} locked={locked} open={()=>openOffers({...target,selectedId:offer.id})}
      adjust={desk&&canOffer&&readyPrice&&source.termMonthlyFees&&latestFamily.get(withFamily(offer))===offer&&!desk.dirty
       ?()=>openOffers({...target,selectedId:offer.id,append:true}):undefined}/>)}
     {readyPrice&&canOffer&&live.filter(offer=>upgradeAvailable(offer)&&latestFamily.get(withFamily(offer))===offer).map(offer=>
      <button className="button" key={offer.id} disabled={locked} onClick={()=>openOffers({...target,selectedId:offer.id,append:true,upgradeDaily:true})}>追加临租日价新版 · {offer.title}</button>)}
    </div>
   </WorkflowStep></>}
   {tab==='preview'&&<WorkflowStep title="发布主驾商品" status={!offersKnown?'待读取':live.length?'主驾商品已发布':drafts.length?'待发布':'等待商品草稿'} ready={!!live.length}>
    <p>系统逐车校验资产、合作方及履约条件。资料齐全后，有发布权限的人员可直接发布。</p>
    {drafts.map(offer=><div className="luxury-workbench-row-actions" key={offer.id}><button className="button" disabled={locked} onClick={()=>openOffers({...target,selectedId:offer.id})}>核对商品缺项 · {offer.title}</button></div>)}
    {live.map(offer=>{
     const state=intake(offer,source);
     return <p key={offer.id}>对客商品名 · {offer.title} · 商品第 {offer.version} 版 · <Badge ready={state.ready}>{state.ready&&!offer.checkoutMode?'主驾可申请':state.label}</Badge>
      {offer.catalogState!=='HIDDEN'&&offer.termMonthlyFees&&<>　{state.detail}　<a href={checkHref(offer.id)}>{offer.checkoutMode?'核对下单':'核对申请'}</a></>}</p>;
    })}
    {!!live.length&&!product.hidden?.length&&legacy&&<p className="lt-source-note">客户可查看已发布的价格。开放三档申请前，请先核对并发布三档定价，再关联并发布对应的商品版本。{canDraft&&<button type="button" className="text-button" disabled={locked} onClick={product.latest.termMonthlyFees&&product.latest.status!=='DRAFT'?()=>chooseSource(product.latest.id,'pricing'):openPricing}>{product.latest.status==='DRAFT'?'继续编辑定价草稿':product.latest.termMonthlyFees?'查看最新定价':'合并三档定价'}</button>}</p>}
    {live.length?<p>{mainTemplateReady===undefined?'主驾合同状态待核实。':mainTemplateReady?'主驾合同已启用，正式建单还须通过平台与逐单核验。':'主驾合同待核对启用，办理正式交易前须补齐。'}</p>:null}
    {combined?<p>点「发布新版」核对三档价格、履约实车和商品范围。确认前不会更改线上内容。</p>:!live.length&&!drafts.length?<button type="button" className="text-button" disabled={locked} onClick={()=>setTab('supply')}>配置履约车辆与商品</button>:null}
   </WorkflowStep>}
   {tab==='supply'&&<WorkflowStep title="换用范围与库存" status={!offersKnown?'待读取':live.length?'按商品版本':drafts.length?'草稿待发布':'待配置'}>
    {desk&&sceneOffer&&source.termMonthlyFees?<SceneScopePanel key={sceneOffer.id} base={sceneOffer} source={source} product={product}
     live={product.published[0]??product.hidden?.[0]} editing={scopeEditing} setEditing={toggleScope}
     locked={locked} busy={albumDisabled} dirty={desk.dirty} canEdit={canOffer&&readyPrice&&!!source.termDepositAmounts}
     canRelease={canDraft&&canOffer&&can(api.session?.user.permissions??[],'goods.write')} result={desk.scopeResult}
     execute={executePricing} refreshVersion={refreshVersion} choose={chooseSource}/>:<>
    {desk&&sceneOffer?.policyDraft.sceneModelDefinitionIds?.length?<div>
     <p>{reviewOffer?reviewOffer.status==='DRAFT'?'草稿':'已发布商品':'当前展示商品'} · 第 {sceneOffer?.version} 版 · 换用范围</p>
     <SceneStock modelIds={sceneOffer?.policyDraft.sceneModelDefinitionIds??[]} refreshVersion={refreshVersion}/>
    </div>:<p>换用范围按主驾商品版本执行。实车档期和客户预约在豪车库存中办理。</p>}
    {[...live,...drafts].map(offer=><div key={offer.id} className="luxury-publishing-scene-result"><button className="text-button" disabled={locked} onClick={()=>openOffers({...target,selectedId:offer.id})}>核对换用范围 · {offer.title} · 第 {offer.version} 版</button> <Badge ready={offer.policyDraft.sceneModelDefinitionIds!==undefined}>{sceneScopeLabel(offer)}</Badge></div>)}
    </>}
    {!scopeEditing&&<div className="luxury-workbench-row-actions"><GuidanceLink href="#luxury-inventory">打开豪车库存</GuidanceLink><button type="button" className="text-button" disabled={locked} onClick={openCalendar}>核对平台排期日历</button></div>}
   </WorkflowStep>}
  </ol>}
  {r8Base&&upgradeId===r8Base.id&&!desk?.dirty&&<ReleaseReview source={source} offers={[r8Base]} r8Base={r8Base}
      models={quote?.models} locked={locked} close={()=>setUpgradeId(undefined)} execute={executePricing}/>}
    {confirmRelease&&combined&&<ReleaseReview source={source} offers={[...product.drafts,...product.published,...product.hidden??[]]} models={quote?.models} locked={locked} close={()=>setConfirmRelease(false)} execute={executePricing}/>}
  {desk&&canPublishPrice&&tab==='preview'&&!desk.dirty&&<div className="lc-confirm">
   <p>{combined?'需要先保存定价供后续选用时，可单独启用。':'定价尚未启用。发布定价后，可继续关联履约车源及商品。原有版本的启用状态保持不变。'}</p>
   {!confirmPrice?<button type="button" className="button" disabled={locked} onClick={()=>setConfirmPrice(true)}>发布此定价版本</button>:<>
    <button type="button" className="button" disabled={locked} onClick={()=>setConfirmPrice(false)}>取消</button>
    <button type="button" className="button primary" disabled={locked} onClick={publishPrice}>确认发布定价</button></>}
   </div>}
  {desk&&!scopeEditing&&<footer className="lc-bar">
   <span role="status">{!desk.dirty?phase+' · 第 '+source.version+' 版':(quote?.message&&tab==='pricing'&&quote.invalidAmount?'请核对三档定价和保证金。':quote?.message)||(
    saveReview?'发布新版会先保存草稿，确认后才上线。':!offersKnown?'正在读取商品，请稍后核对。':!latestFamily.size?'请先保存定价，再配置主驾商品。':'有未保存的修改，请先保存草稿。')}</span>
   <button type="submit" className="button" form={pricingForm} disabled={locked||!editable||!desk.dirty||!quote?.valid} onClick={()=>{if(tab!=='pricing'&&(document.getElementById(pricingForm) as HTMLFormElement|null)?.matches(':invalid'))setTab('pricing');}}>保存草稿</button>
   <button type="button" className="button" disabled={locked} onClick={()=>setTab('preview')}>客户端预览</button>
   {saveReview?<button type="submit" className="button primary" form={pricingForm} data-save-review="true" disabled={locked}>发布新版</button>:
    <button type="button" className="button primary" disabled={locked||reviewOnly} onClick={()=>{if(tab!=='preview')setTab('preview');else if(combined)setConfirmRelease(true);else openOffers({...target,selectedId:drafts[0].id});}}>发布新版</button>}
  </footer>}
 </section>;
}
