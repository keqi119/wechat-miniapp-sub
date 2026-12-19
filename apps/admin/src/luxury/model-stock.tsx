import {useCallback,useEffect,useState} from 'react';
import {api,can,money} from '../core';
import {GuidanceLink,resourceHref} from '../guidance-link';
import {supplyHref} from '../vehicle-supply-model';
import {Pager,ReadState,useRead} from './workspace';
import './model-stock.css';

const links={ACTIVE:'已启用',PREVIOUS:'其他版本已启用',MISSING:'尚未关联',STOPPED:'已停止',DRAFT:'履约草稿'};
import {coverageRange,vehicleStatus,type VehicleStatus,type CoverageRange} from './stock-status';

type Car=VehicleStatus&{
 vehicleId:string;title:string;plateNumber:string|null;year:number|null;ownerName:string|null;
 excluded:boolean;shared:boolean;associated:boolean;link:keyof typeof links;
 releaseAction?:'KEEP'|'CREATE'|'PUBLISH'|'BLOCKED';
 blockers:{code:string;message:string;target:string}[];
};
type Review=CoverageRange&{items:Car[];total:number;page:number;pageSize:number;productVersionId:string;offerVersionId:string|null;offerStatus:string|null;startDate:string;throughDate:string};
type Reference={id:string;version:number;title:string;status:string;policyDraft?:{stockMode?:string}};
type Props={priceId:string;offerVersionId?:string;references?:Reference[];refreshVersion:number;fixedDate?:string};
function today(){return new Date(Date.now()+8*3600000).toISOString().slice(0,10);}
function target(car:Car,priceId:string,view:string,startDate:string){
 if(view==='schedule')return '#luxury-inventory?'+new URLSearchParams({vehicleId:car.vehicleId,startDate,days:'30'});
 if(view==='product')return '';
 if(view==='supply'||view==='listing')return supplyHref(car.vehicleId,'LUXURY_MAINCAR',priceId);
 return resourceHref('vehicles',car.vehicleId,['photos','documents','insurance','inspection','capital','battery-baas'].includes(view)?view:'overview');
}
// Only screening. A positive match still needs the live customer check for the whole window.
function intakeIssue(car:Car,automatic:boolean){
 if(!automatic&&!car.associated)return '未纳入本版';
 if(car.link==='DRAFT'||car.link==='STOPPED'||!automatic&&car.link!=='ACTIVE')return '履约关联尚未启用';
 if(!car.shared||car.excluded)return '车源需核对';
 return '';
}
function StockResult({car,priceId,automatic,startDate,screening}:{car:Car;priceId:string;automatic:boolean;startDate:string;screening:boolean}){
 const issue=screening?intakeIssue(car,automatic):'';
 const pending=car.releaseAction==='CREATE'||car.releaseAction==='PUBLISH';
 const status=car.releaseAction==='BLOCKED'?'不可纳入履约':pending?(car.blockers.length?'待核对':'发布时自动关联'):links[car.link];
 const label=car.associated?car.releaseAction?'已勾选':'已关联':automatic&&!issue&&!car.blockers.length&&car.link!=='DRAFT'?'按车型匹配':'未关联商品';
 return <tr>
  <td><GuidanceLink href={target(car,priceId,'overview',startDate)}>{car.plateNumber||car.title}</GuidanceLink>
   <small>{car.year?car.year+' 款':'年款待核对'} · {label}</small></td>
  <td>{car.ownerName||'合作方待核对'}<small>{car.shared?'共享已开启':'共享未开启'} · {status}</small></td>
  <td>{car.occupancy&&<small>{vehicleStatus(car)}</small>}{car.blockers.length?car.blockers.map(b=>{
   const href=target(car,priceId,b.target,startDate);
   return <div key={b.code+b.message}>{href?<GuidanceLink href={href}>{b.message}</GuidanceLink>:b.message}</div>;
  }):issue?<span>{issue}</span>:<span className="model-stock-ok">{screening?'初筛通过':'符合条件'}</span>}</td>
  <td><GuidanceLink href={target(car,priceId,'schedule',startDate)}>档期</GuidanceLink>　<GuidanceLink href={target(car,priceId,'supply',startDate)}>管理车源</GuidanceLink></td>
 </tr>;
}

export function ModelStock({priceId,offerVersionId,references=[],refreshVersion,fixedDate}:Props){
 const [selectedDate,setDate]=useState(today),[page,setPage]=useState(1),[selected,select]=useState('');
 const date=fixedDate??selectedDate;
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
   {fixedDate?<span>起租日 {fixedDate}</span>:<label>预计启用日期 <input type="date" min={today()} max="9998-12-31" value={date} onChange={e=>{setDate(e.target.value);setPage(1);}}/></label>}
   <button type="button" className="button" disabled={!date||!data&&!read.error} onClick={read.retry}>{fixedDate?'刷新明细':'重新核对'}</button>
  </div>
  {!data?<ReadState {...read}/>:<>
   <div className="model-stock-tools" aria-live="polite">
    <strong>匹配 {data.total} 台</strong>{data.total>20?'本页':''}
    <span>{offer?.status==='DRAFT'?'已勾选':'已关联'} {data.items.filter(c=>c.associated).length} 台</span>
    <span className={fixedDate?undefined:'model-stock-ok'}>{fixedDate?'初筛通过':'符合条件'} {data.items.filter(c=>!c.blockers.length&&(!fixedDate||!intakeIssue(c,automatic))).length} 台</span>
    <span>{coverageRange(data)}</span>
   </div>
   {data.items.length?<div className="model-stock-table"><table>
    <thead><tr><th>实车 / 商品</th><th>合作方 / 供车状态</th><th>供车条件</th><th>操作</th></tr></thead>
    <tbody>{data.items.map(c=><StockResult screening={!!fixedDate} startDate={data.startDate} automatic={automatic} key={c.vehicleId} car={c} priceId={priceId}/>)}</tbody>
   </table></div>:<p>没有匹配此定价范围的实车。</p>}
   {data.total>20||page>1?<Pager page={page} total={data.total} locked={false} change={setPage}/>:null}
   <p className="model-stock-note">{fixedDate&&'明细为初筛结果，申请以小程序实时核验为准。'}核对首月连续 30 天的授权、保险及档期。今天从核验时刻起算，交车时按实际交付时间复核。{offer?.status==='DRAFT'?'发布时自动关联符合条件的已勾选实车，核对不锁车。':automatic?'已关联数按发布清单统计。新增合格实车按车型匹配，确认首车时再锁定。':'关联关系按商品版本显示，核对不锁车。'}{!data.offerVersionId?'请先配置主驾商品的年款和车况范围。':''}</p>
  </>}
 </section>;
}

type SceneItem={modelId:string;label:string|null;registered:number;available:number;dailyRates:number[]};
type SceneResult={startDate:string;days:number;items:SceneItem[]};
const count=(n:number)=>Number.isSafeInteger(n)&&n>=0;
const scenePageSize=10;
export type SceneStockEdit={
 labels:Map<string,string>;selected:string[];disabled:boolean;
 toggle:(id:string,checked:boolean)=>void;
};
export function SceneStock({modelIds,refreshVersion=0,edit}:{modelIds:string[];refreshVersion?:number;edit?:SceneStockEdit}){
 const user=api.session?.user;
 const ids=[...new Set(modelIds)];
 if(!ids.length&&!edit)return null;
 if(!['ADMIN','OPERATIONS'].includes(user?.role||'')||!['vehicles','goods','luxury','products'].every(p=>can(user?.permissions||[],p+'.read')))
  return <p>当前账号无权核对换用库存。</p>;
 return <SceneWindow ids={ids} edit={edit} refreshVersion={refreshVersion}/>;
}
function SceneWindow({ids:all,refreshVersion,edit}:{ids:string[];refreshVersion:number;edit?:SceneStockEdit}){
 const [query,search]=useState(''),[selectedOnly,filter]=useState(false);
 const clean=(value:string)=>value.toLowerCase().replace(/\s/g,'');
 const ids=edit?all.filter(id=>(!selectedOnly||edit.selected.includes(id))&&clean(edit.labels.get(id)||'车型档案待核对').includes(clean(query))):all;
 const [date,setDate]=useState(today),[days,setDays]=useState(3),[offset,move]=useState(0);
 const editing=!!edit;
 useEffect(()=>{
  if(!editing){search('');filter(false);move(0);}
 },[editing]);
 const start=Math.min(offset,Math.max(0,Math.floor((ids.length-1)/scenePageSize))*scenePageSize);
 const keys=ids.slice(start,start+scenePageSize).join(',');
 const load=useCallback(async(signal?:AbortSignal)=>{
  if(!keys)return {startDate:date,days,items:[]} as SceneResult;
  if(!date||date<today())throw new Error('请选择今天或之后的换用日期。');
  const params=new URLSearchParams({modelIds:keys,startDate:date,days:String(days)});
  const data=await api.request<SceneResult>('/admin/luxury/scene-stock?'+params,{permission:'luxury.read',signal});
  const requested=keys.split(',');
  if(data?.startDate!==date||data.days!==days||!Array.isArray(data.items)||data.items.length!==requested.length||
   data.items.some((item,i)=>item?.modelId!==requested[i]||item.label!==null&&typeof item.label!=='string'||
    !count(item.registered)||!count(item.available)||item.available>item.registered||!Array.isArray(item.dailyRates)||
    item.dailyRates.some(n=>!Number.isSafeInteger(n)||n<=0)))
   throw new Error('核对结果与所选换用车型或日期不一致，请重新核对。');
  return data;
 },[date,days,keys,refreshVersion]);
 const read=useRead(load);
 const pageIds=ids.slice(start,start+scenePageSize);
 return <section className="model-stock scene-stock" aria-label="换用车型档期">
  <div className="model-stock-tools">
   {edit&&<>
    <input type="search" aria-label="搜索换用车型" placeholder="搜索品牌、车型或年款" value={query} onChange={e=>{search(e.target.value);move(0);}}/>
    <button type="button" className="button scope-filter" aria-pressed={selectedOnly} onClick={()=>{filter(!selectedOnly);move(0);}}>只看已选</button>
   </>}
   <label>换用开始日期 <input type="date" min={today()} max="9998-12-31" value={date} onChange={e=>setDate(e.target.value)}/></label>
   <label>连续天数 <select value={days} onChange={e=>setDays(Number(e.target.value))}>
    {Array.from({length:12},(_,i)=><option key={i} value={i+3}>{i+3} 天</option>)}
   </select></label>
   <button type="button" className="button" onClick={read.retry} disabled={!date||!read.value&&!read.error}>刷新档期</button>
  </div>
  {!read.value&&(!edit||!!read.error)&&<ReadState {...read}/>}
  {!pageIds.length?<p role="status">没有匹配的车型，请调整筛选条件。</p>:!!(read.value||edit)&&<>
   <div className="model-stock-table"><table aria-label="换用车型及年款">
    <thead><tr><th>车型 / 年款</th><th>场景日价试算</th><th>登记实车</th><th>连续 {days} 天可用</th></tr></thead>
    <tbody>{pageIds.map((id,i)=>{
     const item=read.value?.items[i],chosen=edit?.selected.includes(id);
     const pending=read.error?'待核对':'查询中';
     return <tr key={id} data-selected={chosen}>
      <td>{edit?<label className="scope-choice"><input type="checkbox" checked={!!chosen}
        disabled={edit.disabled||!chosen&&(!edit.labels.has(id)||edit.selected.length>=100)}
        onChange={e=>edit.toggle(id,e.target.checked)}/>{edit.labels.get(id)||'车型档案待核对'}</label>:
        item?.label?<GuidanceLink href={'#luxury-inventory?'+new URLSearchParams({modelId:id,startDate:date,days:String(days)})}>{item.label}</GuidanceLink>:'车型档案待核对'}</td>
      <td>{!item?pending:item.dailyRates.length?item.dailyRates.map(n=>money(n)+' / 天').join('、'):'日价待核定'}</td>
      <td>{item?'已登记 '+item.registered+' 台':pending}</td>
      <td className={item?.available?'model-stock-ok':undefined}>{item?item.available+' 台可用':pending}</td>
     </tr>;
    })}</tbody>
   </table></div>
   {ids.length>scenePageSize&&<div className="luxury-admin-page">
    <button type="button" className="button" disabled={!start} onClick={()=>move(start-scenePageSize)}>上一页</button>
    <span>第 {start+1}–{start+pageIds.length} 项，共 {ids.length} 项</span>
    <button type="button" className="button" disabled={start+scenePageSize>=ids.length} onClick={()=>move(start+scenePageSize)}>下一页</button>
   </div>}
   <p className="model-stock-note">按上海时间零点起计算，仅统计全程可用的车辆。日价按月费 × 1.5 ÷ 30 向上取整到百元，未扣主驾日租。补差以签约规则为准。暂无档期不影响换用权益。</p>
  </>}
 </section>;
}
