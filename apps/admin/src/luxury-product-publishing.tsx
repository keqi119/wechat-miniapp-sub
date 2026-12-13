import {lazy,Suspense,useState,type ReactNode} from 'react';
import './luxury/product-album.css';
import {money} from './core';
import {GuidanceLink} from './guidance-link';
import {productWarehouseHref} from './product-business';
import {ProductStockStep} from './luxury/product-stock-step';
import {currentMainCarPricing,modelSceneDailyRent,type Offer,type Product} from './luxury/models';
import {termPriceText} from './luxury/term-pricing';
import type {Execute} from './luxury/workspace';
import {workbenchProductProgress} from './luxury-product-workbench-model';

const ProductAlbum=lazy(()=>import('./luxury/product-album').then(mod=>({default:mod.ProductAlbum})));

export type PricingVersion=Product&{revision?:number;energyDescription?:string;conditions?:string};
type ProductProgress=ReturnType<typeof workbenchProductProgress<PricingVersion,Offer>>[number];
export type WorkbenchSceneOffer={
 id:string;
 availableActions:string[];
 blockers?:{code:string;message:string}[];
};
export type OfferOperation={productId?:string;sourceVersionId?:string;selectedId?:string;create?:boolean;append?:boolean;upgradeDaily?:boolean};

function Badge({children,ready=false}:{children:ReactNode;ready?:boolean}){
 return <span className={'luxury-workbench-badge '+(ready?'is-ready':'is-pending')}>{children}</span>;
}

const applicationLabel={UNKNOWN:'待核实',UNPUBLISHED:'未发布',AVAILABLE:'可申请',UNAVAILABLE:'暂不可申请'};
const sourceLabel=(source:PricingVersion)=>{
 if(source.status==='PUBLISHED'&&source.configurationVersion===3&&source.currentPricingVersionId===undefined)return '定价车型待登记';
 if(source.status==='PUBLISHED'&&source.currentPricingVersionId!==undefined){
  if(source.currentPricingVersionId!==source.id)return '历史已发布定价';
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

export function ProductPublishingList({products,selected,locked,choose}:{products:ProductProgress[];selected?:string;locked:boolean;choose:(id:string)=>void}){
 const [query,setQuery]=useState('');
 const keyword=query.trim().toLocaleLowerCase();
 const shown=products.filter(product=>!keyword||product.latest.name.toLocaleLowerCase().includes(keyword)||product.published.some(offer=>offer.title.toLocaleLowerCase().includes(keyword))||product.drafts.some(offer=>offer.title.toLocaleLowerCase().includes(keyword)));
 return <>
  <label className="luxury-publishing-search">查找车型产品<input type="search" value={query} onChange={event=>setQuery(event.target.value)} placeholder="产品或商品名称"/></label>
  <div className="luxury-publishing-table"><table aria-label="豪车产品发布进度">
   <thead><tr><th scope="col">车型产品</th><th scope="col">最新定价</th><th scope="col">主驾商品</th><th scope="col">主驾申请</th><th scope="col">换用范围</th><th scope="col">操作</th></tr></thead>
   <tbody>{shown.map(product=><tr key={product.id} className={selected===product.id?'is-selected':undefined}>
    <th scope="row">{product.latest.name}<small>{sourcePrice(product.latest)}{sourceDailyPrice(product.latest)}</small></th>
    <td><Badge ready={currentPrice(product.latest)}>{sourceLabel(product.latest)}</Badge><small>第 {product.latest.version} 版</small></td>
    <td>{product.mainCar==='UNKNOWN'?'待读取':product.published.length?`${product.published.length} 个已发布`:'未发布'}{product.drafts.length?<small>{product.drafts.length} 个待办理草稿</small>:null}</td>
    <td><Badge ready={product.mainCar==='AVAILABLE'}>{applicationLabel[product.mainCar]}</Badge></td>
    <td>{product.published.length===1?<Badge ready={product.published[0].policyDraft.sceneModelDefinitionIds!==undefined}>{sceneScopeLabel(product.published[0])}</Badge>:product.published.length>1?'按商品版本配置':product.drafts.length?'待发布':'未配置'}</td>
    <td><button className="button" aria-pressed={selected===product.id} disabled={locked} onClick={()=>choose(product.id)}>办理此产品</button></td>
   </tr>)}</tbody>
  </table></div>
  {!shown.length?<p className="luxury-workbench-empty">没有符合搜索条件的豪车产品。</p>:null}
 </>;
}

function WorkflowStep({title,status,ready,children}:{title:string;status:string;ready?:boolean;children:ReactNode}){
 return <li className="luxury-publishing-step"><div className="luxury-publishing-step-title"><h3>{title}</h3><Badge ready={ready}>{status}</Badge></div><div className="luxury-publishing-step-body">{children}</div></li>;
}

export function ProductPublishingSteps({guardAlbum,albumDisabled,product,source,mainTemplateReady,upgradeAvailable,refreshVersion,locked,canDraft,canOffer,offersKnown,showStock,toggleStock,chooseSource,openPricing,openOffers,openCalendar,executePricing}:{
 guardAlbum:(value:boolean)=>void;albumDisabled:boolean;
 upgradeAvailable:(offer:Offer)=>boolean;
 product:ProductProgress;source:PricingVersion;mainTemplateReady?:boolean;refreshVersion:number;locked:boolean;canDraft:boolean;canOffer:boolean;offersKnown:boolean;
 showStock:boolean;toggleStock:()=>void;chooseSource:(id:string)=>void;openPricing:()=>void;openOffers:(options:OfferOperation)=>void;openCalendar:()=>void;executePricing:Execute;
}){
 const readyPrice=currentPrice(source),drafts=product.drafts.filter(offer=>offer.productVersionId===source.id),live=product.published.filter(offer=>offer.productVersionId===source.id);
 const withFamily=(offer:Offer)=>('offerId' in offer?String(offer.offerId):offer.id);
 const latestFamily=new Map([...product.published,...product.drafts].map(offer=>[withFamily(offer),offer]));
 const previousOffers=[...latestFamily.values()].filter(offer=>offer.productVersionId!==source.id);
 const target={productId:product.id,sourceVersionId:source.id};
 const scopedVehicles=[...new Set([...drafts,...live].flatMap(offer=>offer.vehicleIds))];
 const [confirmPrice,setConfirmPrice]=useState(false);
 const [album,setAlbum]=useState(false);
 const missingScarcity=typeof source.scarceVehicle!=='boolean';
 const canPublishPrice=canDraft&&source.status==='DRAFT'&&source.configurationVersion===3&&source.id===product.latest.id&&Number.isSafeInteger(source.revision)&&source.modelDefinitionIds.length>0&&!missingScarcity;
 const publishPrice=()=>{
  if(locked||!canPublishPrice)return;
  void executePricing({path:'/admin/products/'+encodeURIComponent(product.id)+'/publish',body:{revision:source.revision,versionId:source.id},label:'发布定价版本',readPath:'/admin/products',source:true,sourcePublication:{productId:product.id,versionId:source.id}});
 };
 return <section className="luxury-workbench-operation luxury-publishing-detail" aria-label="选中产品的办理步骤">
  <header><div><h2>{source.name}</h2><p>{sourcePrice(source)}{sourceDailyPrice(source)} · {source.mileagePerMonthKm==null?'里程待核定':source.mileagePerMonthKm+' 公里／月'}</p></div>
   <label>定价版本<select aria-label="定价版本" value={source.id} disabled={locked} onChange={event=>chooseSource(event.target.value)}>{product.versions.map(row=><option key={row.id} value={row.id}>第 {row.version} 版 · {sourceLabel(row)}</option>)}</select></label>
  </header>
  <nav className="pa-tabs" aria-label="车型详情">
   <button type="button" aria-pressed={!album} disabled={locked&&album} onClick={()=>setAlbum(false)}>配置与发布</button>
   <button type="button" aria-pressed={album} disabled={locked&&!album} onClick={()=>setAlbum(true)}>商品图册</button>
  </nav>
  {album?<Suspense fallback={<div className="pa-notice" role="status">正在加载图册…</div>}>
   <ProductAlbum versionId={source.id} write={canOffer} disabled={albumDisabled} guard={guardAlbum}/>
  </Suspense>:<ol className="luxury-publishing-steps">
   <WorkflowStep title="核定车型定价" status={sourceLabel(source)} ready={readyPrice}>
    <p>核对车型、年款、预约分类、周期月费和里程。保证金按客户所选档月费的两倍计算。</p>
    {typeof source.scarceVehicle==='boolean'?<p>预约分类 · {source.scarceVehicle?'稀缺车型，至少提前 7 个自然日':'普通车型，至少提前 3 个工作日'}</p>:source.configurationVersion===3?<p>请追加定价版本并确认车型与预约分类后发布。</p>:null}
    <p>{source.termMonthlyFees?'场景临租按目标车 3 个月档计算，主驾按实际签约月费抵扣':'单价版本 · 可用 '+(source.months??'待核定')+' 个月'} · 超公里 {Number.isSafeInteger(source.excessMileagePriceAmount)?money(source.excessMileagePriceAmount)+'／公里':'待核定'}</p>
    {source.configurationVersion===3&&!source.termMonthlyFees?<p className="luxury-workbench-warning">本版仅有单一月费。要开放 3、6、12 个月三档，请追加定价版本，发布后再更新商品。已签订单沿用原约定。</p>:null}
    {source.conditions?<p>适用条件 · {source.conditions}</p>:null}{source.energyDescription?<p>能源费用 · {source.energyDescription}</p>:null}
    <div className="luxury-workbench-row-actions">
     {canPublishPrice&&!confirmPrice?<button className="button primary" disabled={locked} onClick={()=>setConfirmPrice(true)}>发布此定价版本</button>:null}
     <GuidanceLink href={productWarehouseHref('LUXURY',source.productId)}>查看定价详情</GuidanceLink>
     {canDraft?<button className="text-button" disabled={locked} onClick={openPricing}>{source.configurationVersion===1?'追加分段定价':'追加定价版本'}</button>:null}
    </div>
    {canPublishPrice&&confirmPrice?<div className="luxury-workbench-attention">
     <p>确认启用第 {source.version} 版定价，下一步可为实车配置本版履约方案。</p>
     <div className="luxury-workbench-row-actions"><button className="button" disabled={locked} onClick={()=>setConfirmPrice(false)}>取消</button><button className="button primary" disabled={locked} onClick={publishPrice}>确认发布定价</button></div>
    </div>:null}
   </WorkflowStep>
   <WorkflowStep title="准备履约车辆" status={readyPrice?'逐车核验':'等待分段定价发布'}>
    <p>给实车关联本版定价，启用对应履约方案及共享车源，再核对车况和合作协议。</p>
    {readyPrice?<><button className="button" disabled={locked} aria-expanded={showStock} onClick={toggleStock}>{showStock?'收起履约车源':'核对履约车源'}</button>{showStock?<ProductStockStep source={source} vehicleIds={scopedVehicles} refreshVersion={refreshVersion}/>:null}</>:null}
   </WorkflowStep>
   <WorkflowStep title="配置主驾商品" status={!offersKnown?'待读取':drafts.length?`${drafts.length} 个草稿`:live.length?'已配置':'待配置'} ready={!!live.length}>
    <p>确认车型年款、车况、履约车辆和允许换用的车型，引用已启用的里程及场景服务政策。</p>
    <div className="luxury-workbench-row-actions">
     {canOffer&&readyPrice&&offersKnown&&!drafts.length&&!live.length?(previousOffers.length?previousOffers.map(offer=><button className="button primary" key={offer.id} disabled={locked} onClick={()=>openOffers({...target,selectedId:offer.id,append:true})}>从 {offer.title} 追加新版</button>):<button className="button primary" disabled={locked} onClick={()=>openOffers({...target,create:true})}>新建本版商品草稿</button>):null}
     {drafts.map(offer=><button className="button" key={offer.id} disabled={locked} onClick={()=>openOffers({...target,selectedId:offer.id})}>办理 {offer.title} · 第 {offer.version} 版</button>)}
     {live.map(offer=><button className="text-button" key={offer.id} disabled={locked} onClick={()=>openOffers({...target,selectedId:offer.id})}>核对 {offer.title} · 第 {offer.version} 版</button>)}
     {readyPrice&&canOffer&&live.filter(offer=>upgradeAvailable(offer)&&latestFamily.get(withFamily(offer))===offer).map(offer=>
      <button className="button" key={offer.id} disabled={locked} onClick={()=>openOffers({...target,selectedId:offer.id,append:true,upgradeDaily:true})}>追加临租日价新版 · {offer.title}</button>)}
    </div>
   </WorkflowStep>
   <WorkflowStep title="发布主驾商品" status={!offersKnown?'待读取':live.length?'主驾商品已发布':drafts.length?'待发布':'等待商品草稿'} ready={!!live.length}>
    <p>系统逐车校验资产、合作方及履约条件。资料齐全后，有发布权限的人员可直接发布。</p>
    {drafts.map(offer=><div className="luxury-workbench-row-actions" key={offer.id}><button className="button" disabled={locked} onClick={()=>openOffers({...target,selectedId:offer.id})}>核对商品缺项 · {offer.title}</button></div>)}
    {live.map(offer=><p key={offer.id}>{offer.title} · 第 {offer.version} 版 · <Badge ready={offer.canApply}>{offer.canApply?'主驾可申请':'主驾暂不可申请'}</Badge></p>)}
    {live.length?<p>{mainTemplateReady===undefined?'主驾合同状态待核实。':mainTemplateReady?'主驾合同已启用，正式建单还须通过平台与逐单核验。':'主驾合同待核对启用，办理正式交易前须补齐。'}</p>:null}
   </WorkflowStep>
   <WorkflowStep title="换用范围与库存" status={!offersKnown?'待读取':live.length?'按商品版本':drafts.length?'草稿待发布':'待配置'}>
    <p>换用范围按主驾商品版本执行。实车档期和客户预约在豪车库存中办理。</p>
    {[...live,...drafts].map(offer=><div key={offer.id} className="luxury-publishing-scene-result"><button className="text-button" disabled={locked} onClick={()=>openOffers({...target,selectedId:offer.id})}>核对换用范围 · {offer.title} · 第 {offer.version} 版</button> <Badge ready={offer.policyDraft.sceneModelDefinitionIds!==undefined}>{sceneScopeLabel(offer)}</Badge></div>)}
    <div className="luxury-workbench-row-actions"><GuidanceLink href="#luxury-inventory">打开豪车库存</GuidanceLink><button className="text-button" disabled={locked} onClick={openCalendar}>核对平台排期日历</button></div>
   </WorkflowStep>
  </ol>}
 </section>;
}
