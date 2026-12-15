import {useCallback,useState} from 'react';
import {api} from '../core';
import {GuidanceLink,resourceHref} from '../guidance-link';
import {supplyHref} from '../vehicle-supply-model';
import {Pager,ReadState,useRead} from './workspace';
import './model-stock.css';

const links={ACTIVE:'已启用',PREVIOUS:'其他版本已启用',MISSING:'尚未关联',STOPPED:'已停止',DRAFT:'履约草稿'};
type Car={
 vehicleId:string;title:string;plateNumber:string|null;year:number|null;ownerName:string|null;
 excluded:boolean;shared:boolean;associated:boolean;link:keyof typeof links;
 blockers:{code:string;message:string;target:string}[];
};
type Review={items:Car[];total:number;page:number;pageSize:number;productVersionId:string;offerVersionId:string|null;offerStatus:string|null;startDate:string;throughDate:string};
type Reference={id:string;version:number;title:string;status:string;policyDraft?:{stockMode?:string}};
type Props={priceId:string;offerVersionId?:string;references?:Reference[];refreshVersion:number};
function today(){return new Date(Date.now()+8*3600000).toISOString().slice(0,10);}
function target(car:Car,priceId:string,view:string){
 if(view==='product')return '';
 if(view==='supply'||view==='listing')return supplyHref(car.vehicleId,'LUXURY_MAINCAR',priceId);
 return resourceHref('vehicles',car.vehicleId,['schedule','photos','documents','insurance','inspection','capital','battery-baas'].includes(view)?view:'overview');
}
function StockResult({car,priceId,automatic}:{car:Car;priceId:string;automatic:boolean}){
 const label=car.associated?'已关联':automatic&&!car.blockers.length&&car.link!=='DRAFT'?'按车型匹配':'未关联商品';
 return <tr>
  <td><GuidanceLink href={target(car,priceId,'overview')}>{car.plateNumber||car.title}</GuidanceLink>
   <small>{car.year?car.year+' 款':'年款待核对'} · {label}</small></td>
  <td>{car.ownerName||'合作方待核对'}<small>{car.shared?'共享已开启':'共享未开启'} · {links[car.link]}</small></td>
  <td>{car.blockers.length?car.blockers.map(b=>{
   const href=target(car,priceId,b.target);
   return <div key={b.code}>{href?<GuidanceLink href={href}>{b.message}</GuidanceLink>:b.message}</div>;
  }):<span className="model-stock-ok">符合条件</span>}</td>
  <td><GuidanceLink href={target(car,priceId,'schedule')}>档期</GuidanceLink>　<GuidanceLink href={target(car,priceId,'supply')}>管理车源</GuidanceLink></td>
 </tr>;
}

export function ModelStock({priceId,offerVersionId,references=[],refreshVersion}:Props){
 const [date,setDate]=useState(today),[page,setPage]=useState(1),[selected,select]=useState('');
 const offer=references.find(o=>o.id===selected)??references.find(o=>o.id===offerVersionId)??references[0];
 const offerId=offer?.id??offerVersionId;
 const automatic=offer?.policyDraft?.stockMode==='MODEL'&&offer.status==='PUBLISHED';
 const load=useCallback(async(signal?:AbortSignal)=>{
  if(!date)throw new Error('请选择预计启用日期。');
  const params=new URLSearchParams({page:String(page),startDate:date});
  if(offerId)params.set('offerVersionId',offerId);
  const data=await api.request<Review>('/admin/luxury/maincar-stock/'+encodeURIComponent(priceId)+'?'+params,{permission:'luxury.read',signal});
  if(data?.page!==page||data?.productVersionId!==priceId||data.startDate!==date||offerId&&offerId!==data.offerVersionId||
   !Number.isSafeInteger(data.total)||data.total<0||data.pageSize!==20||!Array.isArray(data.items)||data.items.length>20||
   new Set(data.items.map(c=>c?.vehicleId)).size!==data.items.length||
   data.items.some(car=>!car?.vehicleId||!Array.isArray(car.blockers)||!Object.prototype.hasOwnProperty.call(links,car.link)||typeof car.associated!=='boolean'))
    throw new Error('核对结果与所选定价或日期不一致，请刷新。');
  return data;
 },[priceId,offerId,date,page,refreshVersion]);
 const read=useRead(load),data=read.value;
 return <section className="model-stock" aria-label="车型履约车源">
  <div className="model-stock-tools">
   {references.length>1?<label>核对商品 <select value={offerId} onChange={e=>{select(e.target.value);setPage(1);}}>
    {references.map(o=><option key={o.id} value={o.id}>{o.title} · 第 {o.version} 版{o.status==='DRAFT'?'草稿':''}</option>)}
   </select></label>:offer?<strong>商品第 {offer.version} 版{offer.status==='DRAFT'?'草稿':''}</strong>:null}
   <label>预计启用日期 <input type="date" min={today()} max="9998-12-31" value={date} onChange={e=>{setDate(e.target.value);setPage(1);}}/></label>
   <button type="button" className="button" disabled={!date||!data&&!read.error} onClick={read.retry}>重新核对</button>
  </div>
  {!data?<ReadState {...read}/>:<>
   <div className="model-stock-tools" aria-live="polite">
    <strong>匹配 {data.total} 台</strong>{data.total>20?'本页':''}
    <span>已关联 {data.items.filter(c=>c.associated).length} 台</span>
    <span className="model-stock-ok">符合条件 {data.items.filter(c=>!c.blockers.length).length} 台</span>
    <span>核对至 {data.throughDate}（含）</span>
   </div>
   {data.items.length?<div className="model-stock-table"><table>
    <thead><tr><th>实车 / 商品</th><th>合作方 / 共享与方案</th><th>供车条件</th><th>操作</th></tr></thead>
    <tbody>{data.items.map(c=><StockResult automatic={automatic} key={c.vehicleId} car={c} priceId={priceId}/>)}</tbody>
   </table></div>:<p>没有匹配此定价范围的实车。</p>}
   {data.total>20||page>1?<Pager page={page} total={data.total} locked={false} change={setPage}/>:null}
   <p className="model-stock-note">按所选日期起 30 天核对车况、授权、保险和档期。{automatic?'已关联数按发布清单统计。新增合格实车按车型匹配，确认首车时再锁定。':'关联关系按商品版本显示，核对不锁车。'}{!data.offerVersionId?'请先配置主驾商品的年款和车况范围。':''}</p>
  </>}
 </section>;
}
