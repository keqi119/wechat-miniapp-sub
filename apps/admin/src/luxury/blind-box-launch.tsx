import {useCallback,useEffect,useState} from 'react';
import {api,can,money} from '../core';
import {Command} from '../domain-ui';
import {GuidanceLink} from '../guidance-link';
import {ReadState,useRead} from './workspace';
import {BlindBoxPackagePanel} from './blind-box-package';
import {BlindBoxInitialQueue} from './blind-box-initial';
import {blindBoxPackagesPath,type PackageKey} from './blind-box-model';

type LaunchPackage={
 key:PackageKey;name:string;status:'REVIEW_REQUIRED';monthlyFen:number;depositFen:number;minimumRentFen:number;
 minimumMonths:number;minimumSegmentMonths:number;validityMonths:number;kilometersPerMonth:number;excessMileageFen:number;
 edition?:number;editionState?:'DRAFT'|'PUBLISHED';
 models:{random?:boolean;designated?:boolean;linked?:boolean;reference:number;brand:string;label:string;year:number;scarce:boolean;candidateModelIds:string[]}[];
};
type LivePackage={key:PackageKey;draft:{version:number}|null;published:{version:number;monthlyFen:number}|null};

export function BlindBoxLaunchReview({refreshVersion,write,locked,onLockedChange}:{refreshVersion:number;write:boolean;locked:boolean;onLockedChange:(locked:boolean)=>void}){
 const [selected,setSelected]=useState<PackageKey>();
 const [poolMode,setPoolMode]=useState(false);
 const [dirty,setDirty]=useState(false);
 const [previous,setPrevious]=useState<{items:LaunchPackage[]}>();
 function open(key:PackageKey,pool:boolean){
  const close=selected===key&&poolMode===pool;
  if(dirty&&(close||selected!==key)&&!window.confirm('草稿有未保存的修改，确认放弃这些修改？'))return;
  setSelected(close?undefined:key);setPoolMode(pool);
 }
 const [update,setUpdate]=useState(0);
 const onUpdated=useCallback(()=>setUpdate(value=>value+1),[]);
 const load=useCallback((signal?:AbortSignal)=>api.request<{items:LaunchPackage[]}>('/admin/luxury/blind-box/launch-review',{permission:'luxury.read',signal}),[refreshVersion,update]);
 const loadVersions=useCallback((signal?:AbortSignal)=>api.request<{items:LivePackage[]}>(blindBoxPackagesPath,{permission:'luxury.read',signal}),[refreshVersion,update]);
 const read=useRead(load);
 const versions=useRead(loadVersions);
 useEffect(()=>{if(read.value)setPrevious(read.value);},[read.value]);
 const overview=read.value??(selected&&!read.error?previous:undefined);
 if(!overview)return <ReadState {...read}/>;
 return <section className="luxury-workbench-overview" aria-label="随机抽卡订阅">
  <section className="luxury-workbench-card">
   <header><h2>抽卡套餐</h2><span className="luxury-workbench-badge">{versions.value?'订阅包版本':'版本状态待核对'}</span></header>
   <div className="luxury-publishing-table"><table aria-label="首发订阅包">
    <thead><tr><th scope="col">订阅包</th><th scope="col">方案月费</th><th scope="col">保证金</th><th scope="col">最低租金承诺</th><th scope="col">月度里程</th><th scope="col">版本状态</th><th scope="col">操作</th></tr></thead>
    <tbody>{overview.items.map(pkg=>{
     const live=versions.value?.items.find(row=>row.key===pkg.key);
     return <tr key={pkg.key}>
     <th scope="row">{pkg.name}<div><small>{pkg.edition?'第 '+pkg.edition+' 版'+(pkg.editionState==='DRAFT'?'草稿':'在售'):'初始模板'} · {pkg.models.length} 条年款</small></div></th><td>{money(pkg.monthlyFen)}</td><td>{money(pkg.depositFen)}</td>
     <td>{pkg.minimumMonths} 个月 · {money(pkg.minimumRentFen)}</td>
     <td>{pkg.kilometersPerMonth} 公里 · 超公里 {money(pkg.excessMileageFen)}/公里</td>
     <td>{!live?'待核对':<>{live.published?`第 ${live.published.version} 版已发布 · ${money(live.published.monthlyFen)}/月`:'待发布'}{live.draft?` · 第 ${live.draft.version} 版草稿`:''}</>}</td>
     <td><div className="luxury-workbench-row-actions">
      <button className="button" type="button" aria-expanded={selected===pkg.key&&!poolMode} disabled={locked} onClick={()=>open(pkg.key,false)}>{selected===pkg.key&&!poolMode?'收起配置':(write?'配置':'查看')+pkg.name}</button>
      <button className="button" type="button" aria-label={pkg.name+'车池管理'} aria-expanded={selected===pkg.key&&poolMode} disabled={locked} onClick={()=>open(pkg.key,true)}>{selected===pkg.key&&poolMode?'收起车池':'车池管理'}</button>
     </div></td>
    </tr>;})}</tbody>
   </table></div>
   <p>新建套餐使用 R5。订阅 3、6、12 个月分别可用 90、180、360 天，有效期为首次交付起 12、12、15 个月。每累计用车 30 天预付一个月，暂停保留已付余额。已签订阅沿用原规则。</p>
   {overview.items.map(pkg=><details key={pkg.key} className="luxury-workbench-guide">
    <summary>{pkg.name} · {pkg.models.length} 条车型年款</summary>
    <div className="luxury-publishing-table"><table aria-label={pkg.name+'车型年款'}>
     <thead><tr><th scope="col">车型</th><th scope="col">年款</th><th scope="col">用途</th><th scope="col">档案核对</th></tr></thead>
     <tbody>{pkg.models.map(model=><tr key={model.reference}>
      <th scope="row">{model.brand} {model.label}{model.scarce?' · 稀缺':''}</th><td>{model.year}</td>
      <td>{model.random===undefined?'初始模板':[(model.random?'随机抽取':''),(model.designated?'付费指定':'')].filter(Boolean).join(' / ')||'未启用'}</td>
      <td>{!model.candidateModelIds.length?'待匹配':model.candidateModelIds.map((id,index)=>
       <GuidanceLink key={id} href={'#model-definitions?'+new URLSearchParams({record:id})}>{model.linked?'已关联':model.candidateModelIds.length===1?'核对候选档案':`候选档案 ${index+1}`}</GuidanceLink>)}</td>
     </tr>)}</tbody>
    </table></div>
   </details>)}
   <div className="luxury-workbench-row-actions"><GuidanceLink href="#model-definitions">核对车型档案</GuidanceLink>
    {write&&can(api.session?.user.permissions??[],'legal-documents.write')?<Command label="登记 R5 文书" submitLabel="登记九份文书草稿"
     path={blindBoxPackagesPath+'/r5/document-drafts'} permission="legal-documents.write" after={onUpdated} disabled={locked}
     note="登记 B01 至 B08 及 N01 申请须知，复用内容相同的版本。请在合同模板与协议中逐份核对后启用。"
     successReceipt="R5 文书已登记。" nextStep={<GuidanceLink href="#legal-documents?productType=LUXURY_SUBSCRIPTION">核对并启用 R5 文书</GuidanceLink>}/>:null}
    {write&&can(api.session?.user.permissions??[],'legal-documents.write')?<Command label="登记 R4 文书" submitLabel="登记八份文书草稿"
     path={blindBoxPackagesPath+'/r4/document-drafts'} permission="legal-documents.write" after={onUpdated} disabled={locked}
     note="按审定正文登记随机抽卡订阅文书。已登记的版本可直接复用。"
     successReceipt="R4 文书已登记。" nextStep={<GuidanceLink href="#legal-documents">查看模板并启用</GuidanceLink>}/>:null}
   </div>
  </section>
  {selected?<BlindBoxPackagePanel poolMode={poolMode} onMode={setPoolMode} onDirty={setDirty} key={selected} packageKey={selected} refreshVersion={refreshVersion} write={write} onLockedChange={onLockedChange} onUpdated={onUpdated}/>:
   <BlindBoxInitialQueue refreshVersion={refreshVersion} write={write} onLockedChange={onLockedChange}/>}
 </section>;
}
