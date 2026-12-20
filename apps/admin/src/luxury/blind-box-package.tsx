import {lazy,Suspense,useCallback,useEffect,useState,type FormEvent} from 'react';
import {api,can,money,moneyToCents} from '../core';
import {GuidanceLink} from '../guidance-link';
import {documentGroupHref} from './document-library';
import {ErrorNotice} from '../ui';
import {workbenchRuleHref} from '../luxury-product-workbench-model';
import {reviewPool,type PoolEntry,drawFlexDocuments,drawFlexRule,blindBoxDocumentRoles,blindBoxDocuments,blindBoxPackagesPath,samePackageConfiguration,type PackageConfiguration,type PackageDetail,type PackageKey,type PackageWriteReadback} from './blind-box-model';
import {ReadState,useQueue,useRead,type Action} from './workspace';
import './blind-box-package.css';
import {drawAlbumPath,photoSrc,credits,type AlbumState} from './product-album-model';
import {PackageVersions} from './package-versions';
import {DrawReadiness} from './draw-readiness-view';
import {PoolEditor} from './pool-editor';
import type {PoolRow,PoolTarget} from './blind-box-model';
const AlbumEditor=lazy(()=>import('./product-album').then(m=>({default:m.ProductAlbum})));
const sections=[['pricing','定价与里程'],['supply','车池与指定换用'],['album','商品图册'],['rules','规则与文书'],['preview','预览与发布']] as const;
type PackageTab=typeof sections[number][0];
const art=import.meta.glob<string>('../../../luxury-miniprogram/src/assets/drive/*.jpg',{eager:true,query:'?url',import:'default'});
const mystery=Object.entries(art).find(([path])=>path.endsWith('/mystery.jpg'))?.[1];

function DrawTerms({config,launch}:{config:PackageConfiguration;launch:PackageDetail['launch']}){
 const monthly=config.monthlyFen;
 const valid=Number.isInteger(monthly)&&monthly>0&&monthly<=Math.floor(2147483647/3);
 const differences=[];
 if(launch.monthlyFen&&launch.monthlyFen!==monthly)differences.push('月费应为 '+money(launch.monthlyFen));
 if(launch.kilometersPerMonth&&launch.kilometersPerMonth!==config.kilometersPerMonth)
  differences.push('每月里程应为 '+launch.kilometersPerMonth.toLocaleString('zh-CN')+' 公里');
 return <>
  {differences.length>0&&<p role="status" className="lc-warn">当前设置与 R5 文书不一致。{differences.join('，')}。可保存草稿，核对一致后才能发布。</p>}
  <div className="lc-grid lc-draw-terms"><table aria-label="抽卡订阅周期与首期费用">
   <thead><tr>{['周期','可用时长','有效期','月费','履约保证金','首期合计'].map(label=><th scope="col" key={label}>{label}</th>)}</tr></thead>
   <tbody>{[3,6,12].map(months=><tr key={months}>
    <th scope="row">{months} 个月</th><td>{months*30} 天</td><td>{months===12?15:12} 个月</td>
    {[1,2,3].map(multiplier=><td key={multiplier}>{valid?money(monthly*multiplier):'待核对'}</td>)}
   </tr>)}</tbody>
  </table></div>
  <p>首期收取首月费和两倍月费的履约保证金。三档月费相同，最低付费 3 个月。有效期从首次实际交付起算，暂停不顺延。</p>
 </>;
}

function DrawPreview({detail,config,supply,flex,dirty}:{
 detail:PackageDetail;config:PackageConfiguration;supply:PoolRow[];flex:boolean;dirty:boolean;
}){
 const key=detail.key;
 const load=useCallback(async(signal?:AbortSignal)=>{
  const state=await api.request<AlbumState>(drawAlbumPath(key),{permission:'luxury.read',signal,cache:'no-store'});
  if(state.packageKey!==key)throw Error('图册与套餐不匹配。');
  return state;
 },[key]);
 const read=useRead(load),state=read.value,album=state?.published;
 const image=state&&album?photoSrc(state,'cover',album.photos.cover,{},id=>api.drawAlbumImageUrl(key,id)):'';
 const monthly=config.monthlyFen>0&&config.monthlyFen<=Math.floor(2147483647/3)?config.monthlyFen:0;
 const scope=flex&&detail.pool?supply.filter(r=>r.random).map(r=>{
  const model=detail.pool?.choices.find(x=>x.modelId===r.modelId&&x.year===r.year);
  return model?model.brand+' '+model.name+' '+r.year+' 款':r.year+' 款 · 待核实';
 }):detail.launch.models.filter(x=>config.poolMappings.some(m=>m.reference===x.reference)).map(x=>x.brand+' '+x.label+' '+x.year+' 款');
 return <div className="lc-catalog-preview">
  <figure>{image?<img src={image} alt="已发布套餐封面"/>:mystery&&<img src={mystery} alt="抽卡订阅内置封面"/>}<figcaption>{config.name||detail.name}<small>{monthly?money(monthly)+' / 月':'待定价'}</small></figcaption></figure>
  <div><h3>{dirty?'未保存预览':detail.selectedVersion?.status==='PUBLISHED'?'已发布套餐':detail.selectedVersion?.status==='SUSPENDED'?'已停用套餐':detail.selectedVersion?.status==='RETIRED'?'历史套餐':'草稿预览'}</h3>
   {album?<p>{album.headline} · 已发布图册第 {state?.publishedRevision} 版 · {credits[album.photos.cover.credit]}</p>:
    <p>{!state?read.error?'图册读取失败，暂以通用封面示意。':'正在核对图册…':state.draft?'图册仍是草稿，客户使用默认展示。':'未发布独立图册，使用默认展示。'}</p>}
    {flex?<><DrawTerms config={config} launch={detail.launch}/><p>每月里程 {config.kilometersPerMonth||'待核对'} 公里</p></>:<div className="lc-grid"><table aria-label="套餐费用核对" style={{minWidth:260}}><tbody>
     <tr><th>每月订阅费</th><td>{monthly?money(monthly):'待核对'}</td></tr>
     <tr><th>履约保证金</th><td>{monthly?money(monthly*2):'待核对'}</td></tr>
     <tr><th>首期订阅费</th><td>按整段预付</td></tr>
    <tr><th>每月里程</th><td>{config.kilometersPerMonth||'待核对'} 公里</td></tr>
   </tbody></table></div>}
   <p>本包可随机抽取 {scope.length} 条车型年款，允许付费指定 {flex&&detail.pool?supply.filter(r=>r.designated).length:config.designatedModelIds.length} 条。按实际库存安排交付，跨包指定另行核对。</p>
    <p>{scope.join('、')||'请核对车池范围。'}</p>
  </div>
 </div>;
}

type Navigation={center?:boolean;poolMode:boolean;onMode:(enabled:boolean)=>void;onDirty:(dirty:boolean)=>void};
type Move=(row:PoolRow,target:PoolTarget,keep:boolean)=>Promise<void>;

const statusNames={DRAFT:'草稿',PUBLISHED:'已发布',SUSPENDED:'已停用',RETIRED:'历史版本'};
const detailsPath=(path:string,version?:string)=>version?path+'?'+new URLSearchParams({versionId:version}):path;

export function BlindBoxPackagePanel({center=false,packageKey,refreshVersion,write,onLockedChange,onUpdated,poolMode,onMode,onDirty}:Navigation&{packageKey:PackageKey;refreshVersion:number;write:boolean;onLockedChange:(locked:boolean)=>void;onUpdated:()=>void}){
 const [dirty,setDirty]=useState(false);
 const [albumLocked,lockAlbum]=useState(false);
 useEffect(()=>{onDirty(dirty);return()=>onDirty(false);},[dirty,onDirty]);
 const [selectedId,setSelectedId]=useState('');
 const path=blindBoxPackagesPath+'/'+packageKey;
 const queue=useQueue(blindBoxPackagesPath,'',1,{intentScope:'package:'+packageKey});
 const load=useCallback((signal?:AbortSignal)=>api.request<PackageDetail>(detailsPath(path,selectedId),{permission:'luxury.read',signal}),[path,selectedId,queue.refreshVersion,refreshVersion]);
 const read=useRead(load),detail=read.value;
 useEffect(()=>{onLockedChange(queue.locked||albumLocked);return()=>onLockedChange(false);},[onLockedChange,queue.locked,albumLocked]);
 useEffect(()=>{if(queue.refreshVersion>0)onUpdated();},[onUpdated,queue.refreshVersion]);
 if(!detail)return <section className="luxury-workbench-card">{queue.notice}<ReadState {...read}/></section>;
 if(detail.key!==packageKey||selectedId&&detail.selectedVersion?.id!==selectedId)
  return <section className="luxury-workbench-card"><ErrorNotice error={Error('订阅包版本读取不一致。')} retry={read.retry}/></section>;
 const version=detail.selectedVersion,latest=detail.versions[0];
 const draft=version?.status==='DRAFT'&&version.id===latest?.id;
 const inUse=version?.status==='RETIRED'&&version.id===latest?.id
  ?detail.versions.find(item=>item.status==='PUBLISHED'||item.status==='DRAFT'):undefined;
 const canCreate=write&&!inUse&&(!version||version.id===latest?.id&&(version.status==='PUBLISHED'||version.status==='SUSPENDED'||version.status==='RETIRED'));
 const nextVersion=(latest?.version??0)+1;
 function run(label:string,route:string,body:Action['body'],expected:PackageWriteReadback){
  return queue.execute({label,path:route,body,readPath:detailsPath(path,expected.id),fixedRead:true,packageWrite:expected});
 }
 function createDraft(){
  setSelectedId('');
  void run('新建订阅包草稿',path+'/versions',{baseVersionId:latest?.id??null,revision:latest?.revision??0,ruleVersionId:drawFlexRule},{
   key:packageKey,version:nextVersion,revision:0,status:'DRAFT',
  });
 }
 return <section className="luxury-workbench-card" aria-label={detail.name+'订阅包配置'}>
  <header>
   <h2>{version?`${version.name} · 第 ${version.version} 版`:detail.name+' · 首发配置'}</h2>
   <div className="luxury-workbench-row-actions">
    {version?<label>订阅包版本 <select value={version.id} disabled={queue.locked||albumLocked} onChange={event=>{if(!dirty||window.confirm('当前草稿尚未保存，确认切换版本？'))setSelectedId(event.target.value);}}>
     {detail.versions.map(item=><option key={item.id} value={item.id}>第 {item.version} 版 · {statusNames[item.status]}</option>)}
    </select></label>:null}
    {canCreate?<button className="button primary" disabled={queue.locked||albumLocked} onClick={createDraft}>{version?.status==='RETIRED'?'新建空白草稿':version?'追加新版草稿':'新建首版草稿'}</button>:null}
   </div>
  </header>
  {inUse?<div className="luxury-workbench-row-actions">
   <span>当前仍有在用版本，请先核对订阅包版本。</span>
   <button className="button" disabled={queue.locked||albumLocked} onClick={()=>setSelectedId(inUse.id)}>查看第 {inUse.version} 版 · {statusNames[inUse.status]}</button>
  </div>:null}
  {queue.notice}
  {version?<PackageForm center={center}
   ledger={<PackageVersions detail={detail} write={write&&can(api.session?.user.permissions||[],'goods.write')}
    locked={queue.locked||albumLocked||dirty} select={setSelectedId} toggle={(row,head,reason)=>{
     const stop=row.status==='PUBLISHED';
     void run((stop?'停用':'恢复')+'套餐第 '+row.version+' 版',path+'/versions/'+encodeURIComponent(row.id)+(stop?'/suspend':'/resume'),
      {revision:row.revision,salesVersionId:head,confirmed:true,reason},
      {key:packageKey,id:row.id,version:row.version,revision:row.revision+1,salesVersionId:head,
       snapshotHash:row.snapshotHash!,status:stop?'SUSPENDED':'PUBLISHED'});
    }}/>} albumLocked={albumLocked} lockAlbum={lockAlbum}
   albumWrite={write&&version.status!=='RETIRED'&&can(api.session?.user.permissions||[],'goods.write')} albumBlocked={queue.locked} key={version.id+':'+version.revision} detail={detail} initial={version.configuration} disabled={!draft||!write||queue.locked}
   poolMode={poolMode} onMode={onMode} onDirty={setDirty}
   onMove={(row,target,keepDesignated)=>run('移动车池年款',path+'/versions/'+encodeURIComponent(version.id)+'/pool-transfer',
    {revision:version.revision,modelId:row.modelId,targetVersionId:target.id,targetRevision:target.revision,keepDesignated},
    {key:packageKey,id:version.id,version:version.version,revision:version.revision+1,status:'DRAFT',
     move:{targetId:target.id,revision:target.revision+1,modelId:row.modelId!,keepDesignated}})}
   drafting={draft&&write} onArchives={entries=>run('补齐车池档案',path+'/versions/'+encodeURIComponent(version.id)+'/pool-archives',{revision:version.revision,confirmed:true,entries},
    {key:packageKey,id:version.id,version:version.version,revision:version.revision+1,status:'DRAFT',entries})} onSave={configuration=>run('保存订阅包草稿',path+'/versions/'+encodeURIComponent(version.id)+'/edit',{revision:version.revision,configuration},
    {key:packageKey,id:version.id,version:version.version,revision:version.revision+1,status:'DRAFT',configuration})}
   onPublish={()=>run('发布订阅包',path+'/versions/'+encodeURIComponent(version.id)+'/publish',{revision:version.revision},
    {key:packageKey,id:version.id,version:version.version,revision:version.revision+1,status:'PUBLISHED',configuration:version.configuration})}/>:<p>建立草稿后确认月费、随机车池、付费指定范围和签署文书。</p>}
 </section>;
}

function PackageForm({center=false,ledger,albumWrite,albumBlocked,albumLocked,lockAlbum,detail,initial,disabled,drafting,onArchives,onSave,onPublish,poolMode,onMode,onDirty,onMove}:Navigation&{ledger:React.ReactNode;albumWrite:boolean;albumBlocked:boolean;albumLocked:boolean;lockAlbum:(locked:boolean)=>void;onMove:Move;onArchives:(entries:PoolEntry[])=>Promise<void>;detail:PackageDetail;initial:PackageConfiguration;disabled:boolean;drafting:boolean;onSave:(config:PackageConfiguration)=>Promise<void>;onPublish:()=>Promise<void>}){
 const [tab,section]=useState<PackageTab>(poolMode?'supply':'pricing');
 const [configuration,setConfiguration]=useState(initial);
 const [monthly,setMonthly]=useState((initial.monthlyFen/100).toFixed(2));
 const [error,setError]=useState<unknown>();
 const [confirmPublish,setConfirmPublish]=useState(false);
 const [review,setReview]=useState<PoolEntry[]>();
 const [checked,setChecked]=useState<number[]>([]);
 let monthlyFen:number|undefined;
 try{monthlyFen=moneyToCents(monthly);}catch{}
 const current={...configuration,monthlyFen:monthlyFen??0};
 const dirty=!samePackageConfiguration(current,initial);
 useEffect(()=>{onDirty(dirty);return()=>onDirty(false);},[onDirty,dirty]);
 const canPublish=detail.publishChecks.canPublish&&!dirty&&!disabled;
 const blockers=detail.publishChecks.blockers;
 const flex=configuration.ruleVersionId===drawFlexRule;
 const templates=flex?drawFlexDocuments:blindBoxDocuments;
 const optionsFor=(role:typeof blindBoxDocumentRoles[number])=>(detail.documentOptions[role]??[]).filter(doc=>doc.type===templates[role].type);
 const available=blindBoxDocumentRoles.filter(role=>!configuration.documents[role]&&optionsFor(role).length===1);
 const archiveRows=reviewPool(detail);
 const batch=review?.filter(row=>checked.includes(row.reference))??[];
 const canComplete=flex&&drafting&&can(api.session?.user.permissions??[],'model-definitions.write');
 const scopes=new Map(detail.modelOptions.map(row=>[row.reference,row.options]));
 const assignments=new Map(configuration.poolMappings.map(row=>[row.reference,row.modelId]));
 const designated=new Map(detail.designatedOptions.map(row=>[row.modelId,row]));
 function save(event:FormEvent){
  event.preventDefault();
  if(disabled||!dirty)return;
  if(!monthlyFen||monthlyFen>Math.floor(2147483647/3)){setError(Error('请填写有效的月租金额，精确到分。'));return;}
  setError(undefined);void onSave({...current,name:current.name.trim()});
 }
 function changeMapping(reference:number,modelId:string){
  setConfiguration(prior=>({...prior,poolMappings:[
   ...prior.poolMappings.filter(row=>row.reference!==reference),...(modelId?[{reference,modelId}]:[]),
  ].sort((a,b)=>a.reference-b.reference)}));
 }
 const pool=flex?detail.pool:undefined;
 const showPool=!!pool&&(center?tab==='supply':poolMode);
 const activeRows=configuration.poolRows??pool?.rows??[];
 const choose=(key:PackageTab)=>{section(key);setConfirmPublish(false);};
 const tabs=center&&<nav className="pa-tabs lt-tabs" aria-label="套餐详情">
   {sections.map(([key,label])=><button type="button" key={key} aria-pressed={tab===key} disabled={albumLocked&&tab!==key} onClick={()=>choose(key)}>{label}</button>)}
  </nav>;
 if(center&&tab==='album')return <div className="lc-editor">
  {tabs}
  {dirty&&<p role="status">套餐修改已保留。保存图册不会提交套餐定价或车池。</p>}
  <Suspense fallback={<p>正在读取套餐图册…</p>}>
   <AlbumEditor key={detail.key} packageKey={detail.key} write={albumWrite} disabled={albumBlocked} guard={lockAlbum}/>
  </Suspense>
 </div>;
 return <form className={center?'lc-editor':undefined} onSubmit={save}>
  {tabs}
  {center&&flex&&detail.selectedVersion?.status==='DRAFT'&&<DrawReadiness
   checks={detail.publishChecks} rows={activeRows} pool={pool} dirty={dirty} writable={drafting}
   required={blindBoxDocumentRoles.length} selected={blindBoxDocumentRoles.filter(role=>configuration.documents[role]).length}
   fillable={available.length} onOpen={choose}/>}
  {center&&tab==='preview'&&<DrawPreview detail={detail} config={current} supply={activeRows} flex={flex} dirty={dirty}/>}
  {!center&&pool&&<div className="luxury-workbench-row-actions" role="group" aria-label="套餐设置">
   <button type="button" className={'button'+(!showPool?' primary':'')} aria-pressed={!showPool} onClick={()=>onMode(false)}>套餐配置</button>
   <button type="button" className={'button'+(showPool?' primary':'')} aria-pressed={showPool} onClick={()=>onMode(true)}>车池管理 · {activeRows.length} 条年款</button>
   {dirty?<span>有未保存的修改</span>:null}
  </div>}
  {(center?tab==='pricing':!showPool)&&<>
  <p><strong>{flex?'R5 · 按月预付':'R4 · 整段预付'}</strong>{flex?'　12 个月档可在 15 个月内用完。':'　按自然月对应日计月，沿用原合同。'}</p>
  <fieldset disabled={disabled} className="luxury-package-fields">
   <label>订阅包名称<input required maxLength={100} value={configuration.name} onChange={event=>setConfiguration({...configuration,name:event.target.value})}/></label>
   <label>月费（元）<input required inputMode="decimal" value={monthly} onChange={event=>setMonthly(event.target.value)}/></label>
   <label>每月里程（公里）<input required min={1} max={999999} type="number" value={configuration.kilometersPerMonth||''} onChange={event=>setConfiguration({...configuration,kilometersPerMonth:Number(event.target.value)})}/></label>
  </fieldset>
  {flex?<DrawTerms config={current} launch={detail.launch}/>:<p>保证金 {monthlyFen?money(monthlyFen*2):'待核对'} · 最低 3 个月租金 {monthlyFen?money(monthlyFen*3):'待核对'}</p>}
  </>}
  {(center?tab==='pricing':!showPool)&&ledger}
  {center&&tab==='pricing'&&flex&&<p>按累计用车 30 天计一个订阅月。暂停保留已付时长及同月剩余里程。每次启用满 30 天后可自主暂停，须提前 72 小时申请并经同意、实际交车。最短暂停 7 天。换车不重置当次连续用车时长。</p>}
  {center&&tab==='pricing'&&<p>单车连续使用满 720 小时须轮换。正常轮换免费，留用须经确认，按 999 元／日折至分钟。主动指定另收 999 元／日及 800 元／次服务费。</p>}
  {(!center||tab==='supply')&&(!pool||showPool)&&canComplete&&archiveRows.length>0&&<section className="luxury-workbench-guide" aria-label="车池档案核对">
   <div className="luxury-workbench-row-actions">
    <button type="button" className="button" disabled={disabled||dirty} onClick={()=>{setChecked([]);setReview(review?undefined:archiveRows);}}>{review?'收起档案核对':'核对并补齐车池档案'}</button>
    <span>{dirty?'先保存当前修改，再继续核对。':`可匹配 ${archiveRows.filter(row=>row.modelId).length} 条，缺少 ${archiveRows.filter(row=>!row.modelId).length} 条。仅登记车型年款，库存以实际车辆为准。`}</span>
   </div>
   {review&&<fieldset disabled={disabled||dirty}>
    <p>请逐项核实车型、年款和动力类型。勾选缺失项会在车型资料中新增燃油车档案。其他动力类型请到<GuidanceLink href="#model-definitions">车型资料</GuidanceLink>登记。多个候选请在下方车池手动选择。</p>
    <div className="luxury-publishing-table"><table aria-label="待补齐档案">
     <thead><tr><th>车型与年款</th><th>处理方式</th></tr></thead>
     <tbody>{review.map(row=><tr key={row.reference}><td><label>
      <input type="checkbox" checked={checked.includes(row.reference)} onChange={e=>setChecked(e.target.checked?[...checked,row.reference]:checked.filter(ref=>ref!==row.reference))}/>
      {row.brand} {row.name} · {row.year} 款
     </label></td><td>{row.modelId?'关联唯一匹配档案':'新增燃油车档案'}{row.reference===4?' · 请核对 2019 款，勿关联 2018 款':''}</td></tr>)}</tbody>
    </table></div>
    <div className="luxury-workbench-row-actions">
     <button type="button" className="button" onClick={()=>setChecked(review.filter(x=>x.modelId).map(x=>x.reference))}>只选已有匹配</button>
     <button type="button" className="button primary" disabled={batch.length===0} onClick={()=>void onArchives(batch)}>确认新增 {batch.filter(x=>!x.modelId).length} 条并关联 {batch.length} 条</button>
    </div>
   </fieldset>}
  </section>}
  {(!center||tab==='supply')&&(pool?showPool?<PoolEditor pool={pool} rows={activeRows} dirty={dirty} disabled={disabled} onMove={onMove}
   onChange={poolRows=>setConfiguration({...configuration,poolRows,poolMappings:[],designatedModelIds:[]})}/>:null:<>
  <details className="luxury-workbench-guide">
   <summary>随机车池配置 · 已选 {assignments.size}／{detail.launch.models.length} 条</summary>
   <div className="luxury-publishing-table"><table aria-label="随机车池车型年款"><thead><tr><th scope="col">首发车型与年款</th><th scope="col">匹配系统车型档案</th><th scope="col">实车档案</th></tr></thead>
    <tbody>{detail.launch.models.map(model=>{
     const label=[model.brand,model.label,model.year,'款'].join(' ');
     const options=scopes.get(model.reference)??[],value=assignments.get(model.reference)??'';
     const coverage=detail.stockCoverage.find(row=>row.reference===model.reference&&row.modelId===value);
     return <tr key={model.reference}>
      <th scope="row">{label}{model.scarce?' · 稀缺':''}</th>
      <td><select aria-label={label} disabled={disabled||options.length===0&&!value} value={value} onChange={event=>changeMapping(model.reference,event.target.value)}>
       <option value="">{options.length?'请选择档案':'待补对应年款档案'}</option>
       {value&&!options.some(item=>item.modelId===value)?<option value={value}>原关联档案待核对</option>:null}
       {options.map(item=><option key={item.modelId} value={item.modelId}>{item.brand} {item.name} · {item.year} 款</option>)}
      </select> {value?<GuidanceLink href={'#model-definitions?'+new URLSearchParams({record:value})}>核对档案</GuidanceLink>:null}</td>
      <td>{coverage?`${coverage.registeredVehicleCount} 辆登记 · ${coverage.catalogVehicleCount} 辆展示`:'待匹配'}</td>
     </tr>;
    })}</tbody></table></div>
  </details>
  <details className="luxury-workbench-guide">
   <summary>付费指定范围 · {configuration.designatedModelIds.length} 个车型</summary>
   <fieldset disabled={disabled} className="luxury-package-fields">
    {[...new Set([...designated.keys(),...configuration.designatedModelIds])].map(id=>{
     const model=designated.get(id);
     return <label className="luxury-package-option" key={id}>
      <input type="checkbox" checked={configuration.designatedModelIds.includes(id)} onChange={event=>{
       const checked=event.target.checked;
       setConfiguration(prior=>({...prior,designatedModelIds:checked?[...prior.designatedModelIds,id]:prior.designatedModelIds.filter(value=>value!==id)}));
      }}/>{model?`${model.label} · ${model.year} 款`:'原指定车型待核对'}
     </label>;
    })}
    {!designated.size?<p>先在<GuidanceLink href="#luxury-product-warehouse">豪车产品仓库</GuidanceLink>核定可指定车型的定价。</p>:null}
   </fieldset>
  </details>
  </>)}
  {(center?tab==='rules':!showPool)&&<details open={center||undefined} className="luxury-workbench-guide">
   <summary>签署文书 · 已选 {Object.keys(configuration.documents).length}／{blindBoxDocumentRoles.length} 项</summary>
   {center&&<p><GuidanceLink href={documentGroupHref(flex?'draw':'history')}>{flex?'在合同中心核对抽卡 R5':'在合同中心核对历史抽卡 R4'}</GuidanceLink></p>}
   <fieldset disabled={disabled} className="luxury-package-fields">
    {drafting&&available.length>0?<button className="button" type="button" onClick={()=>{
     const documents={...configuration.documents};
     for(const role of available)documents[role]=optionsFor(role)[0].id;
     setConfiguration({...configuration,documents});
    }}>填入唯一匹配的 {available.length} 份文书</button>:null}
    {blindBoxDocumentRoles.map(role=>{
     const document=templates[role],choices=optionsFor(role),value=configuration.documents[role]??'';
     return <label key={role}>{document.label}
      <select value={value} onChange={event=>{
       const id=event.target.value,documents={...configuration.documents};
       if(id)documents[role]=id;else delete documents[role];
       setConfiguration({...configuration,documents});
      }}>
       <option value="">请选择已启用版本</option>
       {value&&!choices.some(choice=>choice.id===value)?<option value={value}>原版本待核对</option>:null}
       {choices.map(choice=><option key={choice.id} value={choice.id}>{choice.title} · 第 {choice.version} 版</option>)}
      </select><GuidanceLink href={workbenchRuleHref(document.type,value||undefined)}>核对文书</GuidanceLink>
     </label>;
    })}
   </fieldset>
  </details>}
  {error?<ErrorNotice error={error}/>:null}
  {drafting&&!center&&<div className="luxury-workbench-row-actions">
   <button className="button primary" type="submit" disabled={disabled||!dirty}>保存草稿</button>
   <button className="button" type="button" disabled={!canPublish} onClick={()=>setConfirmPublish(true)}>发布订阅包</button>
   {dirty?<span>保存后重新核验发布条件</span>:blockers.length?<span className="luxury-workbench-badge is-pending">{blockers.length} 项待核对</span>:null}
  </div>}
  {drafting&&(!center||tab==='preview')&&!dirty&&blockers.length>0&&<details className="luxury-workbench-guide" open>
   <summary>发布前待处理事项</summary>
   <ul className="luxury-package-blockers">{blockers.map((row,index)=><li key={row.code+':'+index}><span>{row.message}</span>{row.documentRole?<>{' '}<GuidanceLink href={workbenchRuleHref(templates[row.documentRole].type)}>办理文书</GuidanceLink></>:row.code==='DRAW_NOTICE_REQUIRED'?<GuidanceLink href={workbenchRuleHref('luxury-draw-application')}>核对须知</GuidanceLink>:null}</li>)}</ul>
  </details>}
  {center&&<div className="lc-bar">
   <span>{dirty?'有未保存的修改':drafting?blockers.length?blockers.length+' 项待核对':'草稿已保存':'只读版本'}</span>
   <button className="button" type="submit" disabled={disabled||!dirty||!current.name.trim()||!monthlyFen||monthlyFen<1||monthlyFen>Math.floor(2147483647/3)||!Number.isInteger(current.kilometersPerMonth)||current.kilometersPerMonth<1||current.kilometersPerMonth>999999}>保存草稿</button>
   <button className="button" type="button" onClick={()=>choose('preview')}>客户端预览</button>
   <button className="button primary" type="button" disabled={!canPublish} onClick={()=>{section('preview');setConfirmPublish(true);}}>发布新版</button>
  </div>}
  {canPublish&&confirmPublish&&<div className="luxury-workbench-attention">
   <p>确认将本版价格、车池、指定范围及文书用于当前商品。其他版本保留原启用状态，已签合同不变。</p>
   <div className="luxury-workbench-row-actions"><button className="button" type="button" onClick={()=>setConfirmPublish(false)}>取消</button>
    <button className="button primary" type="button" onClick={()=>void onPublish()}>确认发布此版</button></div>
  </div>}
 </form>;
}
