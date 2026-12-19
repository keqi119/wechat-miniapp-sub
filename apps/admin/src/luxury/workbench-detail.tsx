import {useState} from 'react';
import type {PricingVersion,ProductProgress,ProductTab} from '../luxury-product-publishing';
import type {Execute} from './workspace';
import {termsFor} from './term-pricing';

import type {ReactNode} from 'react';
import {money} from '../core';
import {GuidanceLink} from '../guidance-link';
import {documentGroupHref} from './document-library';
import {mainCarR4Documents, workbenchRuleState, type WorkbenchDocument} from '../luxury-product-workbench-model';
import {mainCarTerms, type DisplayTerm} from './term-pricing';
import type {Offer,Model} from './models';
import './workbench-detail.css';

export type DraftPrice={rows:DisplayTerm[];valid:boolean;message?:string;invalidAmount?:boolean;models?:Model[]};
export type DeskEditor={formId:string;expectedVersion:string;onQuote:(quote:DraftPrice)=>void};
export type Desk={
 scopeResult?:import('./scene-scope-model').ScopeResult;
 inlinePricing?:(id:string,editor:DeskEditor)=>ReactNode;
 dirty:boolean;
 reviewSaved?:boolean;
 reviewed?:()=>void;
 documents?:WorkbenchDocument[];
};

export function RuleLedger({offer,documents,upgrade}:{offer?:Offer;documents?:WorkbenchDocument[];upgrade?:ReactNode}){
 const policy=offer?.policyDraft;
 return <div className="lc-review">
  <div className="lc-row"><h3>适用文书</h3><span>
      {offer?.status==='PUBLISHED'&&offer.documentRelease!==undefined&&(
        offer.documentRelease==='R8'?'主驾合同 R8 · 直订':offer.documentRelease?'主驾合同 '+offer.documentRelease+' · 历史规则':'旧版商品 · 尚未匹配 R8')}
    </span>{upgrade}</div>
  <p><GuidanceLink href={documentGroupHref('maincar')}>在合同中心核对主驾合同</GuidanceLink>
  　<GuidanceLink href={documentGroupHref('notice')}>在合同中心核对下单须知</GuidanceLink></p>
  <p>{offer?'主驾商品第 '+offer.version+' 版 · '+(offer.status==='PUBLISHED'?'已发布':'草稿'):'待关联商品'}。更换引用前请核对生效版本。历史订单沿用签约时的文本。</p>
  <div className="lc-grid"><table aria-label="文书引用与生效版本"><thead><tr><th>文书</th><th>商品引用</th><th>当前有效版本</th><th>核对结果</th></tr></thead>
   <tbody>{mainCarR4Documents.map(({code,title,type})=>{
    const rule=workbenchRuleState(type,documents);
    const ref=code==='M03'?policy?.monthlyPolicyDocumentId:code==='M04'?policy?.scenePolicyDocumentId:undefined;
    const pinned=code==='M03'||code==='M04';
    const original=ref?documents?.find(row=>row.id===ref&&row.type===type):undefined;
    const current=rule.active;
    const result=!documents?'待读取':rule.state==='CONFLICT'?'多个版本同时启用':!current?'待启用':!pinned?'按办理节点核对':!ref?'待绑定':ref===current.id?'一致':'版本有变化';
    return <tr key={code}><th scope="row">{code} · {title}</th>
     <td>{!pinned?'按业务节点':original?'第 '+original.version+' 版':ref?'待核对原版':'未选择'}</td>
     <td><GuidanceLink href={rule.href}>{current?current.title+' · 第 '+current.version+' 版':documents?'查看文书档案':'待读取'}</GuidanceLink></td>
     <td className={current&&(!pinned||ref===current.id)?'':'lc-warn'}>{result}</td></tr>;
   })}</tbody>
  </table></div>
 </div>;
}

export function PriceDelta({live,draft,label}:{live?:DisplayTerm[];draft?:DisplayTerm[];label:string}){
 return <div className="lc-review">
  <div className="lc-grid"><table aria-label="线上与本次定价"><thead><tr><th>订阅周期</th><th>线上月费 / 保证金</th><th>{label}月费 / 保证金</th><th>首月合计</th></tr></thead>
   <tbody>{mainCarTerms.map(months=>{
    const a=live?.find(x=>x.months===months),b=draft?.find(x=>x.months===months);
    return <tr key={months}><th scope="row">{months} 个月</th>
     <td>{a?<>{money(a.monthlyFeeAmount)}<small>{money(a.depositAmount)}</small></>:live?'未上架':'待读取'}</td>
     <td>{b?<><strong>{money(b.monthlyFeeAmount)}</strong><small>{money(b.depositAmount)}</small></>:'待核对'}</td>
     <td>{b?money(b.monthlyFeeAmount+b.depositAmount):'—'}</td></tr>;
   })}</tbody></table></div>
 </div>;
}
const stateName:Record<string,string>={PUBLISHED:'已启用',DRAFT:'草稿',SUSPENDED:'已停用',RETIRED:'已归档'};
const label=(v:PricingVersion)=>'第 '+v.version+' 版';
export function sourceUsage(product:ProductProgress){
 const used=new Map<string,Set<number>>();
 const add=(id:string,m:number)=>{const terms=used.get(id)??new Set<number>();terms.add(m);used.set(id,terms);};
 for(const offer of product.published){
  const base=product.versions.find(v=>v.id===offer.productVersionId);
  if(!base)continue;
  for(const t of termsFor(offer)){
   if(base.termMonthlyFees||base.months===t.months){add(base.id,t.months);continue;}
   const compatible=product.versions.filter(v=>v.productId===base.productId&&v.version<=base.version&&v.status==='PUBLISHED'
    &&v.configurationVersion===base.configurationVersion&&v.modelDefinitionIds.length===base.modelDefinitionIds.length&&v.modelDefinitionIds.every(id=>base.modelDefinitionIds.includes(id)));
   const match=compatible.find(v=>!v.termMonthlyFees&&v.months===t.months&&termsFor(v).some(x=>x.monthlyFeeAmount===t.monthlyFeeAmount&&x.depositAmount===t.depositAmount));
   if(match)add(match.id,t.months);
  }
  if(!used.has(base.id))used.set(base.id,new Set());
 }
 return used;
}

export function VersionLedger({product,source,locked,dirty,canDraft,offersKnown,select,execute,edit}:{
 product:ProductProgress;source:PricingVersion;locked:boolean;dirty:boolean;canDraft:boolean;offersKnown:boolean;
 select:(id:string,tab?:ProductTab)=>void;execute:Execute;edit:()=>void;
}){
 const [target,pick]=useState<PricingVersion>(),[reason,explain]=useState('');
 const usage=sourceUsage(product);
 const periods=(v:PricingVersion)=>[...usage.get(v.id)??[]].sort((a,b)=>a-b).join(' / ');
 const actionable=(v:PricingVersion)=>v.status==='PUBLISHED'||v.status==='SUSPENDED';
 const suspend=target?.status==='PUBLISHED',action=suspend?'停用':'恢复';
 const live=target&&usage.has(target.id);
 const blocked=locked||dirty||!canDraft||!offersKnown;
 function confirm(){
  if(blocked||!target||!reason.trim()||!actionable(target)||!Number.isSafeInteger(target.revision))return;
  const path='/admin/products/'+encodeURIComponent(product.id)+'/versions/'+encodeURIComponent(target.id)+'/'+(suspend?'suspend':'resume');
  void execute({path,label:action+'定价'+label(target),source:true,readPath:'/admin/products',
   versionChange:{productId:product.id,versionId:target.id,status:suspend?'SUSPENDED':'PUBLISHED'},
   body:{reason:reason.trim(),revision:target.revision}});
 }
 const latest=product.latest;
 const rows=product.versions.filter(v=>v.status!=='RETIRED'||source.id===v.id);
 const [all,expand]=useState(false);
 const compact=rows.length>5&&!all;
 return <section className="lc-versions">
  <div className="lc-row"><h3>定价版本</h3>
   <span>发布新版保留原版状态，停用或恢复须手动确认。</span>
   {canDraft&&<button className="button" type="button" disabled={locked} onClick={edit}>{latest.status==='DRAFT'?'继续编辑草稿':'追加版本'}</button>}
  </div>
  <div className="lc-grid"><table aria-label="各版本月费与线上引用"><thead><tr><th>定价版本</th><th>原定价 · 周期与月费</th><th>启用状态</th><th>商品引用</th><th>操作</th></tr></thead>
  <tbody>{(all?product.versions:rows.filter((v,i)=>!compact||i<3||usage.has(v.id)||v.id===source.id)).map(v=>{
   const terms=termsFor(v);
   const inUse=usage.has(v.id);
   const relatedDrafts=product.drafts.filter(d=>d.productVersionId===v.id);
   const toggle=v.status==='PUBLISHED'?'停用':'恢复';
   return <tr key={v.id} aria-current={v.id===source.id?'true':undefined}>
    <th scope="row"><button className="text-button" type="button" disabled={locked} onClick={()=>select(v.id,'pricing')}>{label(v)}</button></th>
    <td>{terms.length?terms.map(t=><span className="lc-amount" key={t.months}>{t.months} 个月 · {money(t.monthlyFeeAmount)}</span>):'待核对'}</td>
    <td>{stateName[v.status]||'待核实'}</td>
    <td>{!offersKnown?'待读取':<>
     {inUse?<div>线上{periods(v)?' · '+periods(v)+' 个月':'商品引用'}</div>:!relatedDrafts.length?'未被线上引用':null}
     {relatedDrafts.map(d=><div key={d.id}>商品草稿第 {d.version} 版</div>)}
    </>}</td>
    <td>{canDraft&&actionable(v)?<button type="button" className="text-button" aria-label={toggle+label(v)} disabled={blocked||!Number.isSafeInteger(v.revision)} onClick={()=>{pick(v);explain('');}}>{toggle}</button>:v.status==='DRAFT'?'待发布':'只读'}</td>
   </tr>;
  })}</tbody></table></div>
  {(rows.length<product.versions.length||rows.length>5)&&<button type="button" className="text-button" aria-expanded={all} onClick={()=>expand(!all)}>{all?'收起历史版本':'查看全部 '+product.versions.length+' 版'}</button>}
  {target&&<div className="lc-confirm" role="group" aria-label={action+label(target)}>
   <strong>内部定价方案 · {target.name} · 定价{label(target)}</strong>
   <p>{suspend?(live?(periods(target)?periods(target)+' 个月档':'本版')+'正在被线上商品引用，停用将影响相应价格和申请资格。':'停用会暂停关联的履约方案。'):'恢复后将重新检查关联方案，只恢复符合条件的已上架方案。'}其他定价版本及已签约快照保持不变。</p>
   <div className="lc-row"><label>操作原因<input aria-label="操作原因" disabled={locked} value={reason} onChange={e=>explain(e.target.value)} maxLength={200} placeholder="请填写原因，供后续核对"/></label>
    <button type="button" className="button" disabled={locked} onClick={()=>pick(undefined)}>取消</button>
    <button type="button" className="button primary" disabled={blocked||!reason.trim()} onClick={confirm}>{'确认'+action+label(target)}</button></div>
  </div>}
 </section>;
}
