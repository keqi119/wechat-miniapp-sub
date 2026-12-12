import {termPriceText} from './luxury/term-pricing';
import {useCallback} from 'react';
import {money} from './core';
import {dailyRentDescription} from './luxury-product-workbench-model';
import {directory,ReadState,useRead} from './luxury/workspace';
import {mainCarRights,offersPath,type Offer} from './luxury/models';
import {api} from './core';

type Scene={id:string;title:string;monthlyFeeAmount:number;specialRestrictions:string;leadTime:{days:number;unit:string}|null;availableActions:string[];blockers:{code:string;message:string}[]};
export function VehicleLuxuryProducts({vehicleId,refreshKey}:{vehicleId:string;refreshKey:number}){
 return mainCarRights(api.session?.user).read?<LuxuryPreview key={`${vehicleId}:${refreshKey}`} vehicleId={vehicleId}/>:<p>当前账号无权查看豪车主驾与场景商品。</p>;
}
function LuxuryPreview({vehicleId}:{vehicleId:string}){
 const read=useRead(useCallback(async()=>{
  const [offers,scenes]=await Promise.all([directory<Offer&{offerId:string}>(offersPath,'luxury.read'),directory<Scene>('/admin/luxury/scene-offers','luxury.read')]);
  const latest=new Map<string,Offer&{offerId:string}>();
  for(const offer of offers){const key=offer.offerId||offer.id;if(!latest.has(key)||latest.get(key)!.version<offer.version)latest.set(key,offer);}
  const related=offers.filter(offer=>offer.vehicleIds.includes(vehicleId));
  return {drafts:[...latest.values()].filter(offer=>offer.vehicleIds.includes(vehicleId)&&offer.status==='DRAFT'),published:related.filter(offer=>offer.status==='PUBLISHED'&&scenes.some(scene=>scene.id===offer.id)),scenes:scenes.filter(scene=>related.some(offer=>offer.id===scene.id))};
 },[vehicleId]));
 if(!read.value)return <ReadState {...read}/>;
 const {drafts,published,scenes}=read.value;
 return <div className="vehicle-luxury-preview"><header><h2>豪车小程序商品预览</h2><p>以承诺车型、年款和车况展示；本车作为可调配的履约车源。</p></header>
 <section><h3>主驾订阅</h3>{published.length?published.map(offer=><article className="panel" key={offer.id}><h3>{offer.title}</h3><p>{offer.yearMin}—{offer.yearMax} 款 · {offer.category==='BUSINESS'?'商务':'性能'}</p><strong>{termPriceText(offer.termMonthlyFees)||money(offer.monthlyFeeAmount)+" / 月"}</strong>{offer.schema==='LUXURY_MAINCAR_SEGMENTED_V1'?<><p>12个月内分段使用 · 最低付费3个月 · {offer.termMonthlyFees?"保证金按所选档月费的两倍计算":"两月保证金 "+money(offer.depositAmount)}</p><p>每服务月 {offer.mileagePolicy?.monthlyAllowanceKm} 公里 · 不结转</p></>:<><p>{offer.months}个月订阅 · 保证金 {money(offer.depositAmount)}</p><p>每{offer.mileagePolicy?.quarterMonths}个月 {offer.mileagePolicy?.quarterAllowanceKm} 公里</p></>}<p>车况：{offer.conditionStandard}</p><p>特殊限制：{offer.specialRestrictions||'无'}</p><p>{offer.canApply?'可提交主驾申请':'当前暂无可申请车源'}</p></article>):<p>本车尚未关联已发布主驾商品，豪车小程序中暂无对应展示。</p>}
 {drafts.map(offer=><p key={offer.id}>待核定草稿：{offer.title} · 第 {offer.version} 版（尚未对客展示）</p>)}<a className="button" href="#luxury-product-workbench?section=offers">管理主驾商品</a></section>
 <section><h3>场景换用</h3>{scenes.length?scenes.map(scene=><article className="panel" key={scene.id}><h3>{scene.title}</h3><p>目标车型主驾月费：{money(scene.monthlyFeeAmount)}</p><p>V3 场景政策 · {dailyRentDescription} 存量合同按签约版本结算。</p><p>外环内板车免费，外环外按确认单距离 7.5 元/公里一次计算。</p><p>{scene.leadTime?`预约提前量：${scene.leadTime.days} ${scene.leadTime.unit==='WORKING_DAYS'?'个工作日':'个自然日'}`:'预约排期规则待核定'}</p>{scene.blockers.map(blocker=><p key={blocker.code}>{blocker.message}</p>)}{scene.availableActions.includes('REQUEST_SCENE')?<p>可申请；实际车源与返回主驾须按档期核验。</p>:null}</article>):<p>本车尚未进入已发布的场景车型目录。</p>}<a className="button" href="#luxury-product-workbench?section=scene">管理场景换用</a></section></div>;
}
