import {MiniProgramPreview} from './luxury/term-preview';
import {termsFor} from './luxury/term-pricing';
import {useCallback,useState} from 'react';
import {money} from './core';
import {dailyRentDescription} from './luxury-product-workbench-model';
import {directory,ReadState,useRead} from './luxury/workspace';
import {mainCarRights,offersPath,type Offer,type Product} from './luxury/models';
import {api} from './core';
import type {Goods} from './goods-model';
import {SlotPrices,useSlotPrices} from './vehicle-slot-prices';

type Scene={id:string;title:string;monthlyFeeAmount:number;specialRestrictions:string;leadTime:{days:number;unit:string}|null;availableActions:string[];blockers:{code:string;message:string}[]};
export function LuxuryRecordPreview({item}:{item:Goods}){
 const prices=useSlotPrices(true,item.revision);
 return <><SlotPrices item={item} prices={prices}/><VehicleLuxuryProducts item={item} source={prices.find(item)} refreshKey={item.revision}/></>;
}
export function VehicleLuxuryProducts({item,source,refreshKey}:{item?:Goods;source?:Product;refreshKey:number}){
 if(!mainCarRights(api.session?.user).read)return <p>当前账号无权查看豪车主驾与场景商品。</p>;
 if(!item)return <p className="muted">请选择本车履约方案，核对对应的主驾商品。</p>;
 return <LuxuryPreview key={item.id+':'+item.productVersionId+':'+refreshKey} vehicleId={item.vehicleId} productVersionId={item.productVersionId} price={source}/>;
}
function LuxuryPreview({vehicleId,productVersionId,price}:{vehicleId:string;productVersionId:string;price?:Product}){
 const [selection,setSelection]=useState('');
 const read=useRead(useCallback(async()=>{
  const [offers,scenes]=await Promise.all([directory<Offer&{offerId:string}>(offersPath,'luxury.read'),directory<Scene>('/admin/luxury/scene-offers','luxury.read')]);
  const latest=new Map<string,Offer>(),live=new Map<string,Offer>();
  for(const offer of offers){
   const key=offer.offerId||offer.id;
   if((latest.get(key)?.version??0)<offer.version)latest.set(key,offer);
   if(offer.status==='PUBLISHED'&&(live.get(key)?.version??0)<offer.version)live.set(key,offer);
  }
  const bound=(offer:Offer)=>offer.productVersionId===productVersionId&&offer.vehicleIds.includes(vehicleId);
  const drafts=[...latest.values()].filter(v=>v.status==='DRAFT'&&bound(v)),published=[...live.values()].filter(bound);
  return {drafts,published,scenes:scenes.filter(scene=>published.some(offer=>offer.id===scene.id))};
 },[vehicleId,productVersionId]));
 if(!read.value)return <ReadState {...read}/>;
 const {drafts,published,scenes}=read.value;
 const choices=[...published,...drafts];
 const selected=choices.find(o=>o.id===selection)??choices[0];
 const draft=selected?.status==='DRAFT',source=draft&&price?.id===selected.productVersionId?price:undefined;
 return <div className="vehicle-luxury-preview"><header><h2>豪车小程序商品预览</h2><p>仅预览所选履约方案关联的商品。草稿未对客展示。</p></header>
 <section><h3>主驾订阅</h3>
  {choices.length>1?<label className="lt-compare">预览版本<select aria-label="商品预览版本" value={selected.id} onChange={e=>setSelection(e.target.value)}>
   {choices.map(o=><option key={o.id} value={o.id}>{o.status==='PUBLISHED'?'线上':'草稿'} · {o.title} · 第 {o.version} 版</option>)}
  </select></label>:null}
  {selected?draft&&(!source||!termsFor(source).length)?<p>未能核对本版定价，暂不展示草稿金额。</p>:<MiniProgramPreview key={selected.id} offer={selected} source={source} rows={termsFor(source??selected)} showDraft={draft}/>:<p>本版定价尚未关联本车的有效主驾商品。</p>}
  <a className="button" href="#luxury-product-workbench?section=offers">管理主驾商品</a></section>
 <section><h3>场景换用</h3>{scenes.length?scenes.map(scene=><article className="panel" key={scene.id}><h3>{scene.title}</h3><p>目标车型主驾月费：{money(scene.monthlyFeeAmount)}</p><p>V3 场景政策 · {dailyRentDescription} 存量合同按签约版本结算。</p><p>外环内板车免费，外环外按确认单距离 7.5 元/公里一次计算。</p><p>{scene.leadTime?`预约提前量：${scene.leadTime.days} ${scene.leadTime.unit==='WORKING_DAYS'?'个工作日':'个自然日'}`:'预约排期规则待核定'}</p>{scene.blockers.map(blocker=><p key={blocker.code}>{blocker.message}</p>)}{scene.availableActions.includes('REQUEST_SCENE')?<p>可申请；实际车源与返回主驾须按档期核验。</p>:null}</article>):<p>本版尚未进入已发布的场景车型目录。</p>}<a className="button" href="#luxury-product-workbench?section=scene">管理场景换用</a></section></div>;
}
