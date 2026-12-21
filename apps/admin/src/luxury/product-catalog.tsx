import {useCallback,useState} from 'react';
import {draftSummary,drawVisibility,type DraftSelection,type DrawGates} from './draw-readiness';
import {api,can,money} from '../core';
import {availability,inventoryLink,listing} from '../luxury-product-publishing';
import {workbenchProductProgress} from '../luxury-product-workbench-model';
import {blindBoxPackagesPath,type PackageKey} from './blind-box-model';
import {mainCarProductVersions} from './editors';
import {offersPath,type Offer} from './models';
import {mainCarTerms} from './term-pricing';
import {Gate,ReadState,useRead,directory} from './workspace';
import {useListField} from './list-location';
import {DisplaySettings,displayOrder,loadSettings} from './catalog-settings';
import {compareCustomerEntry,type CustomerEntry} from './application-status';
import {ApplicationCheckPanel} from './application-check';
import {displayOnly} from './term-preview';
import './term-workbench.css';

type CustomerVersion={id:string;version:number;name:string;monthlyFen:number};
type DrawPackage={key:PackageKey;name?:string;draft:(CustomerVersion&{selection?:DraftSelection})|null;published:CustomerVersion|null;suspended?:CustomerVersion|null};
type DrawItem=CustomerVersion&{key:PackageKey;depositFen:number;randomYearCount:number;canApply:boolean;models:{label:string;years:number[]}[]};
const headers={'X-Miniapp-AppId':'wxc7275031f0e23983'};
async function liveMain(signal?:AbortSignal){
 const result=new Map<string,CustomerEntry>();
 for(let page=1;;page++){
  const batch=await api.request<{items:CustomerEntry[];total:number}>('/public/luxury/maincar-offers?page='+page+'&pageSize=100',{headers,signal,cache:'no-store'});
  if(!Array.isArray(batch.items)||!Number.isSafeInteger(batch.total))throw Error('主驾目录返回不完整');
  const previous=result.size;
  for(const row of batch.items)result.set(row.id,row);
  if(result.size===batch.total)return result;
  if(result.size===previous||result.size>batch.total)throw Error('客户端目录发生变化，请刷新');
 }
}
function CatalogFilter({count,unit,unknown=false,filter,setFilter,query,setQuery}:{count:number;unit:string;unknown?:boolean;filter:string;setFilter:(s:string)=>void;query:string;setQuery:(s:string)=>void}){
 return <div className="lt-filters">
  <label className="luxury-publishing-search"><input type="search" aria-label="搜索商品" placeholder={unit==='款'?'搜索车型或对客商品名':'搜索套餐名称'} value={query} onChange={e=>setQuery(e.target.value)}/></label>
  <select aria-label="商品状态" value={filter} onChange={e=>setFilter(e.target.value)}>
   <option value="all">全部状态</option><option value="online">已上架</option><option value="review">{unit==='款'?'上架但入口待核对':'上架但暂不可申请'}</option><option value="offline">未上架</option>
  </select>
  <span className="lt-catalog-summary" aria-live="polite"><strong>{unknown?'上架数待核实':'上架 '+count+' '+unit}</strong></span>
 </div>;
}
function useCatalogFilter(){
 const [filter,setFilter]=useListField<string>('status','all',['all','online','review','offline']);
 const [query,setQuery]=useListField<string>('q','');
 const match=(title:string,listed:boolean|undefined,available:boolean)=>title.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase())&&
  (filter==='all'||filter==='online'&&listed===true||filter==='review'&&listed===true&&!available||filter==='offline'&&listed===false);
 return {match,filter,setFilter,query,setQuery};
}
function MainCatalog({refresh}:{refresh:number}){
 const filters=useCatalogFilter();
 const [checked,selectCheck]=useListField<string>('check','');
 const data=useRead(useCallback(async(signal?:AbortSignal)=>{
  const [sources,offers,visible,settings]=await Promise.all([mainCarProductVersions(),directory<Offer>(offersPath,'luxury.read'),
   liveMain(signal).catch(()=>undefined),loadSettings('MAINCAR',signal).catch(()=>undefined)]);
  const products=workbenchProductProgress(sources,offers,undefined);
  // Only the active record of each published family can contribute to saleable stock.
  const items=products.map(product=>{
   const published=product.published.filter(o=>visible?.has(o.id));
   const state=settings?.get(product.id);
   const released=[...product.published,...product.hidden??[]];
   const setting=state&&released.some(o=>o.id===state.versionId)?state:undefined;
   const show={...product,published};
   const row=listing(show,'catalog');
   const source=released.find(o=>o.id===setting?.versionId);
   const label=(row.offer??source)?.models?.[0];
   const title=label?[label.brand,label.name].join(' '):'内部定价方案 · '+product.latest.name;
   const listed=visible?!!published.length:undefined;
   const states=published.map(offer=>{
    const price=product.versions.find(v=>v.id===offer.productVersionId);
    const priceDisabled=price?.status!=='PUBLISHED';
    return {offer,priceDisabled,status:compareCustomerEntry(offer,visible!.get(offer.id)!,displayOnly(offer,price),priceDisabled)};
   });
   const entry=states.find(item=>item.offer.id===row.offer?.id);
   return {show,row,title,listed,ready:states.some(s=>s.status.ready),entry,states,setting,source};
  }).sort((a,b)=>displayOrder(a.setting,b.setting));
  return {items,known:!!settings&&!!visible&&items.reduce((n,r)=>n+r.show.published.length,0)===visible.size};
 },[refresh]));
 if(!data.value)return <ReadState {...data}/>;
 const {items,known}=data.value;
 const results=items.filter(i=>filters.match([i.title,(i.row.offer??i.source)?.title].filter(Boolean).join(' '),i.listed,i.ready));
 const selected=checked?items.find(item=>item.states.some(s=>s.offer.id===checked)):undefined;
 const targetCheck=selected?.states.find(item=>item.offer.id===checked);
 return <>
  <CatalogFilter {...filters} count={items.filter(i=>i.listed).length} unknown={!known} unit="款"/>
  {!known&&<p className="luxury-workbench-warning" role="status">小程序展示目录与产品记录未能核对，请刷新后再核实上架状态。</p>}
  {targetCheck&&selected?<ApplicationCheckPanel key={targetCheck.offer.id} productId={selected.show.id}
   offer={targetCheck.offer} headers={headers} priceDisabled={targetCheck.priceDisabled} close={()=>selectCheck('')}/>:
   checked?<p role="status">该版本已下架或未核实，请刷新列表。<button type="button" className="text-button" onClick={()=>selectCheck('')}>收起核对</button></p>:null}
  <div className="luxury-publishing-table lt-products"><table aria-label="主驾商品列表"><thead><tr>
   <th>主驾车型</th>{mainCarTerms.map(n=><th key={n}>{n} 个月<small>月费 / 保证金</small></th>)}
   <th>履约车辆<small>可用 / 关联</small></th><th>客户可见性</th><th>操作</th>
  </tr></thead><tbody>
   {results.map(({show,row,title,listed,entry,states,setting,source})=>{
    const target='#luxury-product-workbench?'+new URLSearchParams({record:show.id,view:'details'});
    const offer=row.offer??source,years=offer&&(offer.yearMin===offer.yearMax?offer.yearMin:offer.yearMin+'–'+offer.yearMax);
    return <tr key={show.id}><th scope="row"><a className="lt-title" href={target}>{title}</a>
     <small>{offer?years+' 款 · '+(listed?row.origin:'商品第 '+offer.version+' 版'):show.drafts.length?'有草稿':'无展示版本'}</small>
     {offer&&<small className="lc-good-name">对客商品名 · {offer.title}</small>}</th>
     {mainCarTerms.map(n=>{const term=listed&&row.terms.find(t=>t.months===n);
      return <td className="lt-figure" key={n}>{term?<><strong>{money(term.monthlyFeeAmount)}</strong><small>{money(term.depositAmount)}</small></>:'—'}</td>;})}
     <td>{offer?<a href={inventoryLink(offer.modelDefinitionIds)}>{availability(show)}</a>:listed===false?'未上架':'待读取'}</td>
     <td>{listed==null?'待核实':listed?'已上架':setting?.visible===false?'人工下架':'未上架'}
      {setting&&<small>{setting.recommended?'推荐 · ':''}排序 {setting.sortOrder}</small>}
      {entry&&<small className="lc-intake-note">{entry.status.ready?(entry.offer.checkoutMode?entry.status.label:'今日可申请'):entry.status.detail}</small>}</td>
     <td><div className="lt-shortcuts">
      {states.filter(s=>!!s.offer.termMonthlyFees).map(({offer:item})=>
       <button type="button" className="text-button" key={item.id} aria-expanded={checked===item.id}
        onClick={()=>selectCheck(checked===item.id?'':item.id)}>{item.checkoutMode?'核对下单':'核对申请'}{states.length>1?' · '+item.title:''}</button>)}
      {offer&&<a href={'#luxury-product-workbench?'+new URLSearchParams({record:show.id,view:'preview',versionId:offer.productVersionId,offerVersionId:offer.id})}>预览</a>}
      <DisplaySettings setting={setting} title={title} reload={data.retry}/>
      <a href={target}>管理产品</a>
     </div></td></tr>;
   })}
  </tbody></table></div>
  {!results.length&&<p className="luxury-workbench-empty">没有符合条件的主驾商品。</p>}
 </>;
}
function DrawCatalog({refresh}:{refresh:number}){
 const filters=useCatalogFilter();
 const data=useRead(useCallback(async(signal?:AbortSignal)=>{
  const [packages,visible,settings]=await Promise.all([
   api.request<{items:DrawPackage[];gates?:DrawGates}>(blindBoxPackagesPath,{permission:'luxury.read',signal,cache:'no-store'}),
   api.request<{items:DrawItem[]}>('/public/luxury/blind-box/packages',{headers,signal,cache:'no-store'}).catch(()=>undefined),
   loadSettings('DRAW',signal).catch(()=>undefined)
  ]);
  const keys=new Map(packages.items.map(row=>[row.key,row]));
  const directory=Array.isArray(visible?.items)?visible.items:undefined;
  const items=[...keys.values()].map(pkg=>{
   const matches=directory?.filter(o=>o.key===pkg.key);
   const live=matches?.length===1&&matches[0].id===pkg.published?.id?matches[0]:undefined;
   const title=live?.name||pkg.published?.name||pkg.suspended?.name||pkg.draft?.name||pkg.name||(pkg.key==='BUSINESS'?'顶奢商务':'性能超跑');
   const state=settings?.get(pkg.key);
   const setting=state&&state.versionId===pkg.published?.id?state:undefined;
   const status=drawVisibility({
    gates:packages.gates,published:!!pkg.published,suspended:!!pkg.suspended,manualOff:setting?.visible===false,
    listed:!matches||(matches.length>0&&!live)?undefined:!!live,canApply:live?.canApply,
   });
   return {pkg,live:status.listed?live:undefined,title,listed:status.listed,status,setting};
  }).sort((a,b)=>displayOrder(a.setting,b.setting));
  const known=!!directory&&items.every(i=>i.listed!==undefined)&&items.filter(i=>i.live).length===directory.length;
  return {items,known,settingsKnown:!!settings&&items.every(i=>!i.pkg.published||i.setting)};
 },[refresh]));
 if(!data.value)return <ReadState {...data}/>;
 const {items,known}=data.value;
 const results=items.filter(i=>filters.match(i.title,i.listed,!!i.live?.canApply));
 return <>
  <CatalogFilter {...filters} count={items.filter(i=>i.live).length} unknown={!known} unit="个套餐"/>
  {!known&&<p className="luxury-workbench-warning">暂时无法核实小程序目录，请刷新。</p>}
  {!data.value.settingsKnown&&<p className="luxury-workbench-warning">展示设置待核实，请刷新后再调整。</p>}
  <div className="luxury-publishing-table lt-packages"><table aria-label="抽卡商品列表">
   <thead><tr><th>套餐名称</th><th>线上月费 / 保证金</th><th>随机范围</th><th>客户可见性</th><th>操作</th></tr></thead>
   <tbody>{results.map(({pkg,live,title,status,setting})=>{
    const link='#luxury-draw-workbench?package='+pkg.key;
    return <tr key={pkg.key}><th scope="row">{title}<small>{live?'线上第 '+live.version+' 版':pkg.published?'第 '+pkg.published.version+' 版已发布':
      pkg.suspended?'第 '+pkg.suspended.version+' 版已停用':pkg.draft?'第 '+pkg.draft.version+' 版草稿':'未配置'}</small>
       {pkg.draft&&<small>{(pkg.published||pkg.suspended)?'第 '+pkg.draft.version+' 版草稿 · ':''}{draftSummary(pkg.draft.selection)}</small>}</th>
     <td>{live?<><strong>{money(live.monthlyFen)}</strong><small>{money(live.depositFen)}</small></>:'—'}</td>
     <td>{live?live.models.length+' 款 · '+live.randomYearCount+' 条年款':'—'}</td>
     <td>{status.title}
      {setting&&<small>{setting.recommended?'推荐 · ':''}排序 {setting.sortOrder}</small>}
      <small>{status.detail}</small></td>
     <td><div className="lt-shortcuts">
      {status.listed!==undefined&&<DisplaySettings setting={setting} title={title} reload={data.retry}/>}
      <a href={link}>管理套餐</a>
     </div></td>
    </tr>;})}</tbody>
  </table></div>
  {!results.length&&<p className="luxury-workbench-empty">没有符合条件的抽卡商品。</p>}
 </>;
}
export function ProductCatalog({draw}:{draw:boolean}){
 const [refresh,setRefresh]=useState(0);
 return <Gate><section className="luxury-admin luxury-workbench-host">
  <header><div><h1>{draw?'豪车抽卡订阅':'豪车主驾订阅'}</h1></div>
   <div className="luxury-admin-actions"><button type="button" className="button" onClick={()=>setRefresh(n=>n+1)}>刷新列表</button></div>
  </header>
  <div className="luxury-workbench-overview"><section className="luxury-workbench-card">
   <header><h2>{draw?'抽卡商品':'主驾商品'}</h2>{!draw&&<a href="#luxury-maincar-offers">历史版本与高级查询</a>}</header>
   {draw?<DrawCatalog refresh={refresh}/>:can(api.session?.user.permissions??[],'products.read')?<MainCatalog refresh={refresh}/>:<p>当前账号无权核对定价产品。<a href="#luxury-maincar-offers">查看已授权的商品</a></p>}
  </section></div>
 </section></Gate>;
}
