import {useCallback,useEffect,useRef,useState} from 'react';
import {api,money} from '../core';
import {ErrorNotice} from '../ui';
import type {Model,Offer} from './models';
import {scopeWrite,sameScope} from './scene-scope-model';
import type {PricingVersion} from '../luxury-product-publishing';
import {mainCarTerms,validTermFees,type TermMonthlyFees} from './term-pricing';
import {useRead,type Execute} from './workspace';
import {vehicleBlockerLink} from './offer-publish-checks';
import {GuidanceLink} from '../guidance-link';
import {vehicleStatus,coverageRange,type VehicleStatus,type CoverageRange} from './stock-status';
import './maincar-release.css';

type Blocker={code:string;message:string};
export const actions={KEEP:'已关联',CREATE:'发布时自动关联',PUBLISH:'发布时确认关联',BLOCKED:'不可纳入履约'};
type StockMode='SELECTED'|'MODEL';
export type ScopeReview={currentId:string|null;currentVersion?:number;added:string[];removed:string[]};
type Plan=CoverageRange&{
 r8FromOfferVersionId?:string;
 currentId?:string|null;sceneModelDefinitionIds?:string[];
 stockMode?:StockMode;skipped?:(VehicleStatus&{id:string;title?:string;plateNumber?:string;blockers:Blocker[]})[];
 productId:string;productVersionId:string;priceVersion:number;priceStatus:string;revision:number;planHash:string;
 baseId:string;baseVersion:number;baseRevision?:number;baseStatus:string;append:boolean;visible:boolean;title:string;canPublish:boolean;
 termMonthlyFees:TermMonthlyFees;termDepositAmounts:TermMonthlyFees;allowedModels:number|null;
 documentRelease?:'R4'|'R7'|'R8';documents:string[];sceneModels:string[];conditionStandard:string;specialRestrictions?:string;
 blockers:Blocker[];vehicles:(VehicleStatus&{id:string;title?:string;plateNumber?:string;action:keyof typeof actions;blockers:Blocker[]})[];
};

function ReleaseYears({source,offers,baseId,models}:{source:PricingVersion;offers:Offer[];baseId:string;models?:Model[]}){
 const base=offers.find(o=>o.id===baseId);
 const label=(ids:string[])=>{
  const years=ids.map(id=>models?.find(m=>m.id===id)?.modelYear);
  if(!years.length||years.some(year=>!year))return '';
  return years.sort((a,b)=>a!-b!).join('、')+' 款';
 };
 const years=base?.yearMin&&base.yearMax?(base.yearMin===base.yearMax?base.yearMin:base.yearMin+'–'+base.yearMax)+' 款':'';
 const offerLabel=base&&(label(base.modelDefinitionIds)||years);
 const extra=base&&source.modelDefinitionIds.some(id=>!base.modelDefinitionIds.includes(id));
 return <div className="lc-release-note">
  <div>定价适用年款　{label(source.modelDefinitionIds)||'请在定价与里程核对'}</div>
  <div>商品承诺年款　{offerLabel||'请在履约与换用核对'}</div>
  {extra&&<strong>新增年款未纳入本次商品。若也要对客展示，请先在「履约与换用」调整商品年款。</strong>}
 </div>;
}

const releasePath=(id:string)=>'/admin/luxury/maincar-releases/'+encodeURIComponent(id);
export async function readReleasePlan(source:PricingVersion,stockMode?:StockMode,signal?:AbortSignal,draft?:Offer,r8Base?:Offer){
 const path=releasePath(source.id);
 const params=new URLSearchParams();
 if(stockMode)params.set('stockMode',stockMode);
 if(r8Base)params.set('r8FromOfferVersionId',r8Base.id);
 const plan=await api.request<Plan>(params.toString()?path+'?'+params:path,{permission:'luxury.read',signal,cache:'no-store'});
 if(draft&&(plan.baseId!==draft.id||plan.baseStatus!=='DRAFT'||plan.baseVersion!==draft.version||
    plan.baseRevision!==draft.revision||plan.title!==draft.title||plan.stockMode!==(draft.policyDraft.stockMode??'SELECTED')||plan.append!==false||
    draft.productVersionId!==source.id||!Array.isArray(plan.vehicles)||plan.vehicles.length!==draft.vehicleIds.length||
    new Set(plan.vehicles.map(v=>v?.id)).size!==draft.vehicleIds.length||!plan.vehicles.every(v=>draft.vehicleIds.includes(v?.id))))
  throw Error('商品草稿或履约车辆已变化，请刷新后重新核对。');
 const validBlockers=(items:Blocker[])=>Array.isArray(items)&&items.every(b=>typeof b?.code==='string'&&typeof b.message==='string'&&b.message.trim());
 if(stockMode&&plan.stockMode!==stockMode||plan.stockMode!==undefined&&(!['SELECTED','MODEL'].includes(plan.stockMode)||!Array.isArray(plan.skipped))||
    plan.documentRelease!==undefined&&!['R4','R7','R8'].includes(plan.documentRelease)||
    plan.productId!==source.productId||plan.productVersionId!==source.id||plan.revision!==source.revision||
    plan.priceStatus!==source.status||plan.priceVersion!==source.version||!plan.baseId||
    !/^[a-f0-9]{64}$/.test(plan.planHash)||typeof plan.visible!=='boolean'||!validTermFees(plan.termMonthlyFees)||
    !mainCarTerms.every(n=>plan.termMonthlyFees[n]===source.termMonthlyFees?.[n]&&Number.isSafeInteger(plan.termDepositAmounts?.[n])&&
     plan.termDepositAmounts[n]===source.termDepositAmounts?.[n])||!Array.isArray(plan.vehicles)||!validBlockers(plan.blockers)||
    !plan.vehicles.every(car=>car?.id&&Object.prototype.hasOwnProperty.call(actions,car.action)&&validBlockers(car.blockers))||
    new Set(plan.vehicles.map(v=>v.id)).size!==plan.vehicles.length||!Array.isArray(plan.documents)||!Array.isArray(plan.sceneModels))
  throw Error('定价或方案已变化，请刷新工作台后重新预览。');
 if(r8Base){
   const ids=r8Base.policyDraft.sceneModelDefinitionIds;
   if(draft||plan.r8FromOfferVersionId!==r8Base.id||plan.baseId!==r8Base.id||plan.currentId!==r8Base.id||
     plan.baseStatus!=='PUBLISHED'||plan.baseRevision!==r8Base.revision||plan.baseVersion!==r8Base.version||
     plan.append!==true||plan.title!==r8Base.title||plan.documentRelease!=='R8'||plan.priceStatus!=='PUBLISHED'||
     r8Base.productVersionId!==source.id||plan.visible!==(r8Base.catalogState!=='HIDDEN')||
     plan.stockMode!==(r8Base.policyDraft.stockMode??'SELECTED')||plan.skipped?.length!==0||
     !Array.isArray(plan.sceneModelDefinitionIds)||!Array.isArray(ids)||!sameScope(plan.sceneModelDefinitionIds,ids)||
     plan.allowedModels!==ids.length||plan.sceneModels.length!==ids.length||plan.documents.length!==2||
     !sameScope(plan.vehicles.map(v=>v.id),r8Base.vehicleIds)||plan.vehicles.some(v=>v.action!=='KEEP'&&v.action!=='BLOCKED')||
     !mainCarTerms.every(n=>plan.termMonthlyFees[n]===r8Base.termMonthlyFees?.[n]&&plan.termDepositAmounts[n]===r8Base.termDepositAmounts?.[n]))
     throw Error('原商品或换用范围已变化，请返回工作台刷新核对。');
 }else if(plan.r8FromOfferVersionId!==undefined)throw Error('发布方式不一致，请重新核对。');
 return plan;
}
export function releaseReady(plan?:Plan){
 return plan?.canPublish===true&&!plan.blockers.length&&!!plan.vehicles.length&&
  plan.vehicles.every(v=>v.id&&['PUBLISH','KEEP','CREATE'].includes(v.action)&&v.blockers.length===0);
}

export function ReleaseReview({source,locked,close,execute,offers,models,draft,scope,r8Base}:{
 r8Base?:Offer;
 scope?:ScopeReview;
 draft?:Offer;
 offers:Offer[];models?:Model[];
 source:PricingVersion;locked:boolean;close:()=>void;execute:Execute;
}){
 const [stockMode,changeMode]=useState<StockMode|undefined>(draft?draft.policyDraft.stockMode??'SELECTED':undefined);
 const ref=useRef<HTMLDialogElement>(null),path=releasePath(source.id);
 useEffect(()=>{
  const dialog=ref.current!;
  dialog.showModal();
  return ()=>dialog.close();
 },[]);
 const load=useCallback((signal?:AbortSignal)=>readReleasePlan(source,stockMode,signal,draft,r8Base),[source,stockMode,draft,r8Base]);
 const {value:plan,error,retry}=useRead(load);
 const scopedIds=draft?.policyDraft.sceneModelDefinitionIds;
 const scopeConflict=!!scope&&!!plan&&(!draft||!scopedIds||plan.currentId!==scope.currentId||
  !Array.isArray(plan.sceneModelDefinitionIds)||!sameScope(plan.sceneModelDefinitionIds,scopedIds)||
  plan.allowedModels!==scopedIds.length||plan.sceneModels.length!==scopedIds.length);
 const ready=!locked&&!scopeConflict&&releaseReady(plan);
 function publish(){
  if(!plan||!ready)return;
  close();
  void execute({path,body:{revision:plan.revision,planHash:plan.planHash,...(r8Base?{r8FromOfferVersionId:r8Base.id}:{}),...(plan.stockMode?{stockMode:plan.stockMode}:{})},label:'发布主驾新版',
   readPath:'/admin/luxury/maincar-offers',source:true,
   ...(scope&&draft&&scopedIds?{scopeWrite:scopeWrite(draft,scopedIds,'published')}:{}),
   release:{expectedOfferId:draft?.id,...(r8Base?{r8:{id:r8Base.id,family:r8Base.offerId,version:r8Base.version,
        scenes:plan.sceneModelDefinitionIds!,fees:plan.termMonthlyFees,deposits:plan.termDepositAmounts}}:{}),stockMode:plan.stockMode,productId:plan.productId,versionId:plan.productVersionId,vehicleIds:plan.vehicles.map(v=>v.id)},
   relatedReads:['/admin/products/'+encodeURIComponent(plan.productId)]});
 }
 return <dialog className="lc-release" ref={ref} aria-label={r8Base?'核对 R8 换版':'确认发布新版'} onCancel={e=>{e.preventDefault();close();}}>
  <header><h2>{r8Base?'核对 R8 换版':'确认发布新版'}</h2><span>定价第 {source.version} 版</span></header>
  <div className="lc-release-main">
   {error?<><ErrorNotice error={error}/><button className="button" onClick={retry}>重新核对</button></>:!plan?
    <p role="status">正在核对定价、商品和实车…</p>:<>
    <div className="lc-governance">对客商品名</div>
    <h3 className="lc-good-name">{plan.title}</h3>
    <div className="lc-good-name lc-governance">内部定价方案 · {source.name}
     {plan.documentRelease&&<span>　主驾合同 {plan.documentRelease}{plan.documentRelease==='R8'?' · 直订':' · 历史规则'}</span>}</div>
    <div className="lc-release-impact">
     <span>{plan.append?'沿用第 '+plan.baseVersion+' 版商品'+(plan.baseStatus==='DRAFT'?'草稿':'')+'配置并追加新版':'发布第 '+plan.baseVersion+' 版商品草稿'}</span>
     <strong data-visible={plan.visible}>{plan.visible?'发布后对客展示':'保留下架状态'}</strong>
    </div>
    {r8Base&&<div className="lc-release-note">
          <strong>{r8Base.documentRelease||'旧版'} → R8 主驾直订</strong>
          <p>沿用原定价、实车与换用范围。新订单由客户选车，提交后预留档期，审核通过后进入签约。</p>
          <p>首次启用有合格档期且可交付时，可从当天起租。恢复和换用仍须提前预约。</p>
          <p>主动换用按场景车临租日价减主驾日抵扣计算补差，最低为零。服务费按整次核算。</p>
        </div>}
        {scope&&<div className="scope-confirm" aria-label="换用范围变更">
     <strong>换用范围 · {scope.currentVersion?'对比商品第 '+scope.currentVersion+' 版':'首次发布'} · {scopedIds?.length?'已选 '+scopedIds.length+' 个车型':'仅主驾'}</strong>
     {scopeConflict?<p role="alert">商品版本或换用范围已变化，请关闭后刷新核对。草稿仍可查阅。</p>:<>
      {!!scope.added.length&&<p>新增　{scope.added.join('、')}</p>}
      {!!scope.removed.length&&<p>移除　{scope.removed.join('、')}</p>}
      {!scope.added.length&&!scope.removed.length&&<p>与当前商品的车型清单相同。</p>}
      <p>确认后将发布整份商品草稿，含此前保存的其他改动。已签合同沿用原约定。</p>
     </>}
    </div>}
    <ReleaseYears source={source} models={models} offers={offers} baseId={plan.baseId}/>
    <table aria-label="本次发布价格"><thead><tr><th>周期</th><th>月费</th><th>履约保证金</th><th>首月合计</th></tr></thead>
     <tbody>{mainCarTerms.map(n=><tr key={n}><td>{n} 个月</td><td>{money(plan.termMonthlyFees[n])}</td>
      <td>{money(plan.termDepositAmounts[n])}</td><td>{money(plan.termMonthlyFees[n]+plan.termDepositAmounts[n])}</td></tr>)}</tbody>
    </table>
    {r8Base?<p>{plan.stockMode==='MODEL'?'保留按车型自动匹配':'保留已勾选的实车'}，本次仅核对已有履约关联。</p>:draft?<p className="lc-release-note">{draft.policyDraft.stockMode==='MODEL'?'保留按车型自动匹配，本次核对 '+plan.vehicles.length+' 台实车。':'仅使用已勾选的 '+plan.vehicles.length+' 台实车，确认后自动关联本版定价。'}无需逐车上架，发布不锁车。</p>:plan.stockMode&&<div className="lc-stock-policy">
     <label>履约车辆范围<select disabled={locked} value={plan.stockMode} onChange={e=>changeMode(e.target.value as StockMode)}>
      <option value="SELECTED">仅使用已勾选实车</option>
      <option value="MODEL">按车型自动匹配</option>
     </select></label>
     <p>{plan.stockMode==='MODEL'?'按约定年款匹配已授权共享的合格实车，保留停供、隐藏及人工排除。':'发布时自动关联勾选的实车，无需逐车上架。若要扩大范围，可切换为按车型自动匹配。'}</p>
    </div>}
    <h3>履约车辆 · {plan.vehicles.length} 台</h3>
    {plan.startsAt&&<p className="lc-release-note">首月核验　{coverageRange(plan)}</p>}
    {plan.vehicles.map(row=><div key={row.id} className="lc-release-row">
     <span>{row.title||'待核对车辆'} {row.plateNumber}</span><b>{row.blockers.length?actions.BLOCKED:actions[row.action]}</b>
     {row.occupancy&&<p>{vehicleStatus(row)}</p>}
     {row.blockers.map(msg=>{
      const link=vehicleBlockerLink(row.id,plan.productVersionId,msg);
      return <p role="alert" key={msg.code+msg.message}>{msg.message}　<GuidanceLink href={link.href}>{link.action}</GuidanceLink></p>;
     })}
    </div>)}
    {!!plan.skipped?.length&&<details className="lc-stock-omitted">
     <summary>未纳入 · {plan.skipped.length} 台</summary>
     {plan.skipped.map(car=><p key={car.id}>{car.plateNumber||car.title||'待核对车辆'} · {car.occupancy&&vehicleStatus(car)}
      {car.blockers.map(issue=>{const link=vehicleBlockerLink(car.id,plan.productVersionId,issue);
       return <span key={issue.code+issue.message}><br/>{issue.message}　<GuidanceLink href={link.href}>{link.action}</GuidanceLink></span>;
      })}</p>)}
    </details>}
    <details><summary>换用范围与文书 · {plan.allowedModels===null?'待核对':plan.allowedModels===0?'仅主驾':plan.allowedModels+' 个车型'}</summary>
     <p>{plan.sceneModels.join('、')||'仅限主驾'}</p><p>车况标准　{plan.conditionStandard}</p>
     <p>使用限制　{plan.specialRestrictions||'待核对'}</p>
     {plan.documents.map((value,i)=><p key={i}>{value}</p>)}
    </details>
    {scope&&!plan.canPublish&&<p role="alert">草稿已保留。{!plan.blockers.length&&plan.vehicles.every(v=>!v.blockers.length)?'请核对发布权限和履约车辆。':'请处理下列或车辆栏中的发布阻塞项。'}</p>}
    {plan.blockers.map(msg=><p role="alert" key={msg.code}>{msg.message}</p>)}
    <p className="lc-release-note">{plan.priceStatus==='DRAFT'?'本次同时启用定价草稿。':'本次使用已发布的定价。'}旧定价的启用状态、已签订单和平台交易开关保持不变。发布失败时，线上版本保持不变。</p>
   </>}
  </div>
  <footer><button type="button" className="button" onClick={close}>取消</button>
   <button type="button" className="button primary" onClick={publish} disabled={!ready}>{r8Base?'确认发布 R8 新版':'确认发布新版'}</button></footer>
 </dialog>;
}
