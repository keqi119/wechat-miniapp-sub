import {useCallback,useState} from 'react';
import {api,can,money} from '../core';
import {availability,inventoryLink,listing} from '../luxury-product-publishing';
import {workbenchProductProgress} from '../luxury-product-workbench-model';
import {blindBoxPackagesPath,type PackageKey} from './blind-box-model';
import {mainCarProductVersions} from './editors';
import {offersPath,type Offer} from './models';
import {mainCarTerms} from './term-pricing';
import {Gate,ReadState,useRead,directory} from './workspace';
import {useListField} from './list-location';
import './term-workbench.css';

type CustomerVersion={id:string;version:number;name:string;monthlyFen:number};
type DrawPackage={key:PackageKey;name?:string;draft:CustomerVersion|null;published:CustomerVersion|null};
type DrawItem=CustomerVersion&{key:PackageKey;depositFen:number;randomYearCount:number;canApply:boolean;models:{label:string;years:number[]}[]};
const headers={'X-Miniapp-AppId':'wxc7275031f0e23983'};
async function liveMain(signal?:AbortSignal){
 const result=new Map<string,Pick<Offer,'id'|'canApply'>>();
 for(let page=1;;page++){
  const batch=await api.request<{items:Pick<Offer,'id'|'canApply'>[];total:number}>('/public/luxury/maincar-offers?page='+page+'&pageSize=100',{headers,signal,cache:'no-store'});
  if(!Array.isArray(batch.items)||!Number.isSafeInteger(batch.total))throw Error('主驾目录返回不完整');
  const previous=result.size;
  for(const row of batch.items)result.set(row.id,row);
  if(result.size===batch.total)return result;
  if(result.size===previous||result.size>batch.total)throw Error('客户端目录发生变化，请刷新');
 }
}
function CatalogFilter({count,unit,unknown=false,filter,setFilter,query,setQuery}:{count:number;unit:string;unknown?:boolean;filter:string;setFilter:(s:string)=>void;query:string;setQuery:(s:string)=>void}){
 return <div className="lt-filters">
  <label className="luxury-publishing-search"><input type="search" aria-label="搜索商品" placeholder="搜索商品名称" value={query} onChange={e=>setQuery(e.target.value)}/></label>
  <select aria-label="商品状态" value={filter} onChange={e=>setFilter(e.target.value)}>
   <option value="all">全部状态</option><option value="online">已上架</option><option value="review">上架但暂不可申请</option><option value="offline">未上架</option>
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
 const data=useRead(useCallback(async(signal?:AbortSignal)=>{
  const [sources,offers,visible]=await Promise.all([mainCarProductVersions(),directory<Offer>(offersPath,'luxury.read'),liveMain(signal).catch(()=>undefined)]);
  const products=workbenchProductProgress(sources,offers,undefined);
  // Only the active record of each published family can contribute to saleable stock.
  const items=products.map(product=>{
   const published=product.published.filter(o=>visible?.has(o.id)).map(o=>({...o,canApply:visible!.get(o.id)!.canApply}));
   const show={...product,published};
   const row=listing(show,'catalog');
   const label=row.offer?.models?.[0];
   const title=label?[label.brand,label.name].join(' '):product.latest.name;
   const listed=visible?!!published.length:undefined;
   const ready=published.some(o=>o.canApply&&!!o.termMonthlyFees);
   return {show,row,title,listed,ready};
  });
  return {items,known:!!visible&&items.reduce((n,r)=>n+r.show.published.length,0)===visible.size};
 },[refresh]));
 if(!data.value)return <ReadState {...data}/>;
 const {items,known}=data.value;
 const results=items.filter(i=>filters.match(i.title,i.listed,i.ready));
 return <>
  <CatalogFilter {...filters} count={items.filter(i=>i.listed).length} unknown={!known} unit="款"/>
  {!known&&<p className="luxury-workbench-warning" role="status">小程序展示目录与产品记录未能核对，请刷新后再核实上架状态。</p>}
  <div className="luxury-publishing-table lt-products"><table aria-label="主驾商品列表"><thead><tr>
   <th>主驾车型</th>{mainCarTerms.map(n=><th key={n}>{n} 个月<small>月费 / 保证金</small></th>)}
   <th>履约车辆<small>可用 / 关联</small></th><th>客户可见性</th><th>操作</th>
  </tr></thead><tbody>
   {results.map(({show,row,title,listed,ready})=>{
    const target='#luxury-product-workbench?'+new URLSearchParams({record:show.id,view:'details'});
    const offer=row.offer,years=offer&&(offer.yearMin===offer.yearMax?offer.yearMin:offer.yearMin+'–'+offer.yearMax);
    return <tr key={show.id}><th scope="row"><a className="lt-title" href={target}>{title}</a>
     <small>{offer?years+' 款 · '+row.origin:show.drafts.length?'有草稿':'无展示版本'}</small></th>
     {mainCarTerms.map(n=>{const term=listed&&row.terms.find(t=>t.months===n);
      return <td className="lt-figure" key={n}>{term?<><strong>{money(term.monthlyFeeAmount)}</strong><small>{money(term.depositAmount)}</small></>:'—'}</td>;})}
     <td>{offer?<a href={inventoryLink(offer.modelDefinitionIds)}>{availability(show)}</a>:listed===false?'未上架':'待读取'}</td>
     <td>{listed==null?'待核实':listed?'已上架':'未上架'}
      {listed&&<small>{ready?'可申请':row.label==='仅供预览'?'仅供预览 · 需统一定价':'暂不可申请 · 核对履约条件'}</small>}</td>
     <td><div className="lt-shortcuts">
      {offer&&<a href={'#luxury-product-workbench?'+new URLSearchParams({record:show.id,view:'preview',versionId:offer.productVersionId,offerVersionId:offer.id})}>预览</a>}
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
  const [packages,visible]=await Promise.all([
   api.request<{items:DrawPackage[]}>(blindBoxPackagesPath,{permission:'luxury.read',signal}),
   api.request<{items:DrawItem[]}>('/public/luxury/blind-box/packages',{headers,signal,cache:'no-store'}).catch(()=>undefined)
  ]);
  const keys=new Map(packages.items.map(row=>[row.key,row]));
  const items=[...keys.values()].map(pkg=>{
   const live=visible?.items.find(o=>o.key===pkg.key&&o.id===pkg.published?.id);
   const title=live?.name||pkg.published?.name||pkg.draft?.name||pkg.name||(pkg.key==='BUSINESS'?'顶奢商务':'性能超跑');
   const listed=visible?!!live:undefined;
   return {pkg,live,title,listed};
  });
  return {items,known:!!visible&&items.filter(i=>i.live).length===visible.items.length};
 },[refresh]));
 if(!data.value)return <ReadState {...data}/>;
 const {items,known}=data.value;
 const results=items.filter(i=>filters.match(i.title,i.listed,!!i.live?.canApply));
 return <>
  <CatalogFilter {...filters} count={items.filter(i=>i.live).length} unknown={!known} unit="个套餐"/>
  {!known&&<p className="luxury-workbench-warning">暂时无法核实小程序目录，请刷新。</p>}
  <div className="luxury-publishing-table lt-packages"><table aria-label="抽卡商品列表">
   <thead><tr><th>套餐名称</th><th>线上月费 / 保证金</th><th>随机范围</th><th>客户可见性</th><th>操作</th></tr></thead>
   <tbody>{results.map(({pkg,live,title,listed})=>{
    const link='#luxury-draw-workbench?package='+pkg.key;
    return <tr key={pkg.key}><th scope="row">{title}<small>{live?'线上第 '+live.version+' 版':pkg.published?'第 '+pkg.published.version+' 版已发布':pkg.draft?'第 '+pkg.draft.version+' 版草稿':'未配置'}</small></th>
     <td>{live?<><strong>{money(live.monthlyFen)}</strong><small>{money(live.depositFen)}</small></>:'—'}</td>
     <td>{live?live.models.length+' 款 · '+live.randomYearCount+' 条年款':'—'}</td>
     <td>{listed==null?'待核实':listed?'已上架':'未上架'}<small>{live?live.canApply?'可申请':'申请未开放':pkg.published?'核对展示设置':'暂无发布版本'}</small></td>
     <td><a href={link}>管理套餐</a></td>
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
