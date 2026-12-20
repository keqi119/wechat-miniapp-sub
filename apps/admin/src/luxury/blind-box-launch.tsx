import {useCallback,useEffect,useState} from 'react';
import {api,money} from '../core';
import {documentGroupHref} from './document-library';
import {GuidanceLink} from '../guidance-link';
import {ReadState,useRead} from './workspace';
import {draftSummary,type DraftSelection,type DrawGates} from './draw-readiness';
import {BlindBoxPackagePanel} from './blind-box-package';
import {BlindBoxInitialQueue} from './blind-box-initial';
import {blindBoxPackagesPath,type PackageKey} from './blind-box-model';

type LaunchPackage={
 key:PackageKey;name:string;status:'REVIEW_REQUIRED';monthlyFen:number;depositFen:number;minimumRentFen:number;
 minimumMonths:number;minimumSegmentMonths:number;validityMonths:number;kilometersPerMonth:number;excessMileageFen:number;
 edition?:number;editionRevision?:number;editionState?:'DRAFT'|'PUBLISHED'|'SUSPENDED';
 models:{random?:boolean;designated?:boolean;linked?:boolean;reference:number;brand:string;label:string;year:number;scarce:boolean;candidateModelIds:string[]}[];
};
type LivePackage={key:PackageKey;draft:{version:number;revision:number;selection?:DraftSelection}|null;suspended?:{version:number}|null;
 published:{version:number;monthlyFen:number;depositFen:number;minimumRentFen:number;kilometersPerMonth:number}|null};

export function BlindBoxLaunchReview({center=false,refreshVersion,write,locked,onLockedChange,onDirty}:{center?:boolean;onDirty?:(value:boolean)=>void;refreshVersion:number;write:boolean;locked:boolean;onLockedChange:(locked:boolean)=>void}){
 const packageFromHash=()=>{
  const key=new URLSearchParams(window.location.hash.split('?')[1]).get('package');
  return center&&(key==='PERFORMANCE'||key==='BUSINESS')?key as PackageKey:undefined;
 };
 const [selected,setSelected]=useState<PackageKey|undefined>(packageFromHash);
 const [settings,setSettings]=useState(false);
 useEffect(()=>{
  if(!center)return;
  const sync=()=>{setSelected(packageFromHash());setPoolMode(false);};
  window.addEventListener('hashchange',sync);return()=>window.removeEventListener('hashchange',sync);
 },[center]);
 const [poolMode,setPoolMode]=useState(false);
 const [dirty,setDirty]=useState(false);
 useEffect(()=>{onDirty?.(dirty);return()=>onDirty?.(false);},[dirty,onDirty]);
 const [previous,setPrevious]=useState<{items:LaunchPackage[]}>();
 function open(key:PackageKey,pool:boolean){
  const close=selected===key&&poolMode===pool;
  if(dirty&&(close||selected!==key)&&!window.confirm('草稿有未保存的修改，确认放弃这些修改？'))return;
  if(center){
   const args=new URLSearchParams(window.location.hash.split('?')[1]);
   args.delete('line');if(close)args.delete('package');else args.set('package',key);
   const path='#luxury-draw-workbench'+(args.toString()?'?'+args:'');
   window.history[!selected&&!close?'pushState':'replaceState'](window.history.state,'',path);
   window.dispatchEvent(new Event('process-location'));setSettings(false);
  }
  setSelected(close?undefined:key);setPoolMode(pool);
  if(!close)requestAnimationFrame(()=>document.getElementById('draw-package-panel')?.scrollIntoView({block:'nearest'}));
 }
 const [update,setUpdate]=useState(0);
 const onUpdated=useCallback(()=>setUpdate(value=>value+1),[]);
 const load=useCallback((signal?:AbortSignal)=>api.request<{items:LaunchPackage[]}>('/admin/luxury/blind-box/launch-review',{permission:'luxury.read',signal}),[refreshVersion,update]);
 const loadVersions=useCallback((signal?:AbortSignal)=>api.request<{items:LivePackage[];gates?:DrawGates}>(blindBoxPackagesPath,{permission:'luxury.read',signal,cache:'no-store'}),[refreshVersion,update]);
 const read=useRead(load);
 const versions=useRead(loadVersions);
 useEffect(()=>{if(read.value)setPrevious(read.value);},[read.value]);
 const gates=versions.value?.gates;
 const overview=read.value??(selected&&!read.error?previous:undefined);
 if(!overview)return <ReadState {...read}/>;
 return <section className="luxury-workbench-overview" aria-label="随机抽卡订阅">
  <section hidden={center&&!!selected} className="luxury-workbench-card">
   <header><h2>抽卡套餐</h2>{center?<button className="button" aria-expanded={settings} onClick={()=>setSettings(!settings)}>全局设置</button>:<span className="lt-package-hint">车池范围与实际可交付库存分开核对</span>}</header>
   <div id="draw-package-table" className="luxury-publishing-table lt-packages"><table aria-label="首发订阅包">
    <thead><tr><th scope="col">套餐与版本</th><th scope="col">月费 / 保证金</th><th scope="col">最低付费承诺</th>
     <th scope="col">月度里程</th><th scope="col">车型年款</th><th scope="col">操作</th></tr></thead>
    <tbody>{overview.items.map(pkg=>{
     const live=versions.value?.items.find(row=>row.key===pkg.key);
     const missing=pkg.models.filter(m=>!m.candidateModelIds.length).length;
     const draft=live?.draft;
     const synced=draft&&pkg.editionState==='DRAFT'&&pkg.edition===draft.version&&pkg.editionRevision===draft.revision;
     const invalid=pkg.models.filter(m=>m.linked===false&&m.candidateModelIds.length>0).length;
     return <tr key={pkg.key} className={pkg.key===selected?'is-selected':undefined}>
      <th scope="row">{center?<button className="text-button" disabled={locked} onClick={()=>open(pkg.key,false)}>{pkg.name}</button>:pkg.name}<small>{pkg.edition?'第 '+pkg.edition+' 版'+(pkg.editionState==='DRAFT'?'草稿':pkg.editionState==='SUSPENDED'?'已停用':'已发布'):'初始模板'}</small>
       {live?.published&&pkg.edition!==live.published.version&&<small>{center?'价格取自第 ':'已发布第 '}{live.published.version} 版{!center&&' · '+money(live.published.monthlyFen)+'/月'}</small>}
       {live?.suspended&&pkg.edition!==live.suspended.version&&<small>商品引用第 {live.suspended.version} 版 · 已停用</small>}
       {!versions.value&&<small>版本状态待核对</small>}
      </th>
      <td><strong>{money(center&&live?.published?live.published.monthlyFen:pkg.monthlyFen)}</strong><small>{money(center&&live?.published?live.published.depositFen:pkg.depositFen)}</small></td>
      <td>{pkg.minimumMonths} 个月<small>{money(center&&live?.published?live.published.minimumRentFen:pkg.minimumRentFen)}</small></td>
      <td>{center&&live?.published?live.published.kilometersPerMonth:pkg.kilometersPerMonth} 公里<small>超出 {money(pkg.excessMileageFen)}/公里</small></td>
      <td>{center&&(draft||pkg.editionState==='DRAFT')&&<small>草稿车池 · {synced?draftSummary(draft.selection):'版本待核对'}</small>}
        {pkg.models.length} 条年款<small className={missing||invalid?'lt-unlisted':undefined}>{missing||invalid?
        [missing?missing+' 条待匹配':'',invalid?invalid+' 条档案待核对':''].filter(Boolean).join(' · '):
       pkg.models.every(m=>m.random!==undefined)?'随机 '+pkg.models.filter(m=>m.random).length+' · 指定 '+pkg.models.filter(m=>m.designated).length:'待配置车池'}</small></td>
      <td><div className="lt-shortcuts">{center?<button className="text-button" type="button" disabled={locked} onClick={()=>open(pkg.key,false)}>管理</button>:<>
       <button className="text-button" type="button" aria-label={(selected===pkg.key&&!poolMode?'收起':write?'配置':'查看')+pkg.name}
        aria-expanded={selected===pkg.key&&!poolMode} disabled={locked} onClick={()=>open(pkg.key,false)}>{selected===pkg.key&&!poolMode?'收起配置':write?'套餐配置':'查看套餐'}</button>
       <button className="text-button" type="button" aria-label={pkg.name+'车池管理'} aria-expanded={selected===pkg.key&&poolMode} disabled={locked}
        onClick={()=>open(pkg.key,true)}>{selected===pkg.key&&poolMode?'收起车池':'车池管理'}</button></>}
      </div></td>
     </tr>;})}</tbody>
   </table></div>
  </section>
  {selected&&<div id="draw-package-panel">
   <div className="lt-package-nav"><button type="button" className="text-button" disabled={locked} onClick={()=>center?open(selected,poolMode):document.getElementById('draw-package-table')?.scrollIntoView({block:'center'})}>返回套餐列表</button></div>
   <BlindBoxPackagePanel center={center} poolMode={poolMode} onMode={setPoolMode} onDirty={setDirty} key={selected} packageKey={selected} refreshVersion={refreshVersion} write={write} onLockedChange={onLockedChange} onUpdated={onUpdated}/>
  </div>}
  <section hidden={center&&!settings} className="luxury-workbench-card lt-package-guide" aria-label="套餐规则与文书">
   <header><h2>套餐规则与文书</h2></header>
   {center&&<p>{gates?.catalog===true?'抽卡目录已开放':gates?.catalog===false?'抽卡目录未开放':'抽卡目录待核实'}
    {' · '}{gates?.transactions===true?'抽卡交易已开放':gates?.transactions===false?'抽卡交易未开放':'抽卡交易待核实'}。客户可见的套餐请在商品列表核对。</p>}
   <p>新版套餐按月预付，累计用车 30 天为一个订阅月，暂停保留已付余额。3、6 个月档分别可用 90、180 天，首次交车起 12 个月内有效。12 个月档可用 360 天，首次交车起 15 个月内有效。已签订阅沿用原规则。</p>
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
    <GuidanceLink href={documentGroupHref('draw')}>在合同中心核对抽卡 R5</GuidanceLink>
   </div>
   <details className="luxury-workbench-guide">
    <summary>历史合同与文书</summary>
    <p>旧版文书用于历史业务核对，新建套餐使用 R5 文书。</p>
    <GuidanceLink href={documentGroupHref('history')}>在合同中心核对历史抽卡 R4</GuidanceLink>
   </details>
  </section>
  {!selected&&new URLSearchParams(window.location.hash.split('?')[1]).has('boxRequest')&&<BlindBoxInitialQueue refreshVersion={refreshVersion} write={write} onLockedChange={onLockedChange}/>}
 </section>;
}
