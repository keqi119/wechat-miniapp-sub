import {Fragment,useEffect,useRef,useState,type ReactNode} from 'react';
import {api,ApiError} from '../core';
import {albumPath,drawAlbumPath,type DrawKey,credits,partOrder,partTitle,visibleParts,visiblePhotos,type Part,editPhoto,fromServer,isImage,photoSrc,publicationBlocker,sameContent,slotName,
 type Album,type AlbumState,type Picture,type Slot} from './product-album-model';
import './product-album.css';

// Reuse the mini program artwork in the build. No local drive path or image upload is required for a preset.
const imported=import.meta.glob<string>('../../../luxury-miniprogram/src/assets/drive/*.jpg',{eager:true,query:'?url',import:'default'});
const artwork=Object.fromEntries(Object.entries(imported).map(([path,url])=>[path.slice(path.lastIndexOf('/assets/')),url]));
const memory=new WeakMap<object,Map<string,{revision:number;content:Album}>>();
function unsaved(){
 const session=api.session;
 if(!session)return;
 if(!memory.has(session))memory.set(session,new Map());
 return memory.get(session)!;
}
type Props={write:boolean;disabled:boolean;guard:(locked:boolean)=>void}&(
 {versionId:string;packageKey?:never}|{packageKey:DrawKey;versionId?:never}
);
type Action='draft'|'publish'|'withdraw';
type Task=Action|'read'|Slot;
const labels:Record<Action,string>={draft:'保存草稿',publish:'发布图册',withdraw:'撤回发布'};
const failText=(error:unknown)=>error instanceof ApiError?
 (error.code==='VALIDATION'?'请核对图片和文字，文案限纯文本，不能含尖括号或换行。':error.message)+(error.requestId?'（请求编号 '+error.requestId+'）':''):'操作未完成，请稍后重试。';

function Field({title,value,change,max,rows,hint}:{title:string;value:string;change:(value:string)=>void;max:number;rows?:number;hint?:string}){
 const props={value,maxLength:max,placeholder:hint||'填写'+title,'aria-label':title};
 return <label className={'pa-field'+(rows?' pa-long':'')}><span>{title}{rows?<small>{value.length} / {max}</small>:null}</span>
  {rows?<textarea {...props} rows={rows} onChange={e=>change(e.target.value.replace(/[\r\n]+/g,' '))}/>:
   <input {...props} onChange={e=>change(e.target.value)}/>}</label>;
}

function AlbumSequence({value,disabled,update}:{value:Album;disabled:boolean;update:(value:Album)=>void}){
 const shown=visibleParts(value),hidden=partOrder.filter(key=>!shown.includes(key));
 const change=(layout:Part[])=>update({...value,layout});
 function move(index:number,delta:number){
  const next=[...shown];
  next.splice(index+delta,0,...next.splice(index,1));
  change(next);
 }
 return <div className="pa-sequence">
  <span>封面下方</span>
  <ul aria-label="图文栏目顺序">
   {shown.map((part,index)=><li key={part}>
    <strong>{partTitle[part]}</strong>
    <button type="button" aria-label={'上移'+partTitle[part]} disabled={disabled||!index} onClick={()=>move(index,-1)}>←</button>
    <button type="button" aria-label={'下移'+partTitle[part]} disabled={disabled||index===shown.length-1} onClick={()=>move(index,1)}>→</button>
    <button type="button" aria-label={'隐藏'+partTitle[part]} disabled={disabled} onClick={()=>change(shown.filter(p=>p!==part))}>隐藏</button>
   </li>)}
   {hidden.map(part=><li key={part} className="pa-hidden-part">
    <strong>{partTitle[part]}</strong>
    <button type="button" aria-label={'显示'+partTitle[part]} disabled={disabled} onClick={()=>change([...shown,part])}>显示</button>
   </li>)}
  </ul>
 </div>;
}
function AlbumPreview({title,model,content,url,close}:{title:string;model:string;content:Album;url:(slot:Slot)=>string;close:()=>void}){
 const ref=useRef<HTMLDialogElement>(null);
 useEffect(()=>{const node=ref.current!;node.showModal();return()=>node.close();},[]);
 const image=(slot:Slot)=>url(slot)?<figure><img src={url(slot)} alt={slotName[slot]}/>
  <figcaption>{credits[content.photos[slot].credit]} · {slotName[slot]}</figcaption></figure>:null;
 const chapter=(n:number)=><section><h3>{content.sections[n].heading}</h3><p>{content.sections[n].body}</p></section>;
 return <dialog className="pa-proof" ref={ref} onCancel={close} aria-label={title}>
  <header><span>{title}</span><button type="button" onClick={close}>关闭</button></header>
  <div className="pa-scroll"><div className="pa-hero">{image('cover')}<div><small>{model}</small><strong>{content.headline}</strong></div></div>
   {visibleParts(content).map(part=><Fragment key={part}>
    {part==='opening'?chapter(0):part==='detail'?<>{image('detail')}{chapter(1)}</>:
     part==='features'?<div className="pa-specs">{content.features.map((text,i)=><span key={i}>{text}</span>)}</div>:
     part==='walk'?<section><small>散步灵感　/　{content.city}</small><h3>{content.walk}</h3><p>{content.walkNote}</p></section>:
     <>{image('away')}<section><small>下一站　/　{content.away.city}</small><h3>{content.away.walk}</h3><p>{content.away.caption}</p></section></>}
   </Fragment>)}
  </div>
 </dialog>;
}
export function ProductAlbum({versionId,packageKey,write,disabled,guard}:Props){
 const path=packageKey?drawAlbumPath(packageKey):albumPath(versionId);
 const [state,setState]=useState<AlbumState>();
 const [content,setContent]=useState<Album>();
 const [busy,setBusy]=useState<Task|null>('read');
 const [preview,setPreview]=useState<'working'|'published'|null>(null);
 const [message,setMessage]=useState(''),[error,setError]=useState('');
 const [stale,setStale]=useState(false);
 const [broken,setBroken]=useState<string[]>([]);
 const [retry,setRetry]=useState(0);
 const operation=useRef<AbortController|null>(null);
 const intent=useRef<{fingerprint:string;idempotencyKey:string}|undefined>(undefined);
 const dirty=!!(state&&content&&!sameContent(fromServer(state),content));
 const locked=disabled||!!busy;
 const protect=dirty||!!busy;
 useEffect(()=>{guard(protect);return()=>guard(false);},[guard,protect]);
 useEffect(()=>{
  if(!protect)return;
  const pause=(event:BeforeUnloadEvent)=>{event.preventDefault();event.returnValue=true;};
  window.addEventListener('beforeunload',pause);
  return()=>window.removeEventListener('beforeunload',pause);
 },[protect]);
 function showError(err:unknown){
  setError(failText(err));
  if(err instanceof ApiError&&err.status===409)setStale(true);
 }
 async function read(signal:AbortSignal,notice=''){
  const next=await api.request<AlbumState>(path,{signal,permission:'luxury.read',cache:'no-store'});
  if(signal.aborted)return;
  if(next.packageKey!==packageKey||!Array.isArray(next.models)||
    (packageKey?(next.models.length||next.preset||!/^[a-f0-9]{64}$/.test(next.scopeKey)):!next.models.length))
   throw Error('图册与当前商品不一致，请刷新后核对。');
  const local=unsaved()?.get(next.scopeKey);
  const resume=local&&write&&local.revision===next.revision;
  setState(next);setContent(resume?local.content:fromServer(next));setStale(false);
  setMessage(resume?'已保留上次未保存的编辑，请核对后保存。':notice);
  setError('');setBroken([]);intent.current=undefined;
 }
 useEffect(()=>{
  const task=new AbortController();
  operation.current=task;
  read(task.signal).catch(e=>{if(!task.signal.aborted)showError(e);})
   .finally(()=>{if(!task.signal.aborted)setBusy(null);});
  return()=>{operation.current?.abort();};
 },[path]);
 if(!state||!content)return <div className="pa-notice" role={error?'alert':'status'}>
  {error||'正在读取商品图册…'}
  {error?<button className="button" disabled={locked} onClick={()=>void execute('read',signal=>read(signal))}>重新读取</button>:null}
 </div>;
 const current=content,source=state;
 const model=packageKey?(packageKey==='BUSINESS'?'顶奢商务':'性能超跑')+' · 套餐图册':source.models[0].brand+' '+source.models[0].name+' · '+source.models.map(m=>m.modelYear).sort().join(' / ')+' 款';
 const resolve=(album:Album,slot:Slot)=>photoSrc(source,slot,album.photos[slot],artwork,id=>packageKey?api.drawAlbumImageUrl(packageKey,id):api.productAlbumImageUrl(versionId,id));
 const blocker=publicationBlocker(current)||(visiblePhotos(current).some(slot=>!resolve(current,slot)||broken.includes(resolve(current,slot)))?'请核对无法显示的图片':'');
 const hasChanges=!sameContent(current,source.published);
 const protection=locked||stale||!write;
 function edit(next:Album){
  setContent(next);setError('');setMessage('');intent.current=undefined;
  const local=unsaved();
  if(sameContent(next,fromServer(source)))local?.delete(source.scopeKey);
  else local?.set(source.scopeKey,{content:next,revision:source.revision});
 }
 function reset(){
  if(!dirty||window.confirm('放弃未保存的修改并重新读取当前图册？')){
   unsaved()?.delete(source.scopeKey);
   setRetry(i=>i+1);
   void execute('read',signal=>read(signal));
  }
 }
 async function execute(task:Task,fn:(signal:AbortSignal)=>Promise<void>){
  if(locked)return;
  operation.current?.abort();
  const controller=new AbortController();
  operation.current=controller;
  setBusy(task);setError('');setMessage('');
  try{await fn(controller.signal)}
  catch(err){if(!controller.signal.aborted)showError(err);}
  finally{if(!controller.signal.aborted)setBusy(null);}
 }
 async function upload(slot:Slot,file:File){
  if(protection)return;
  if(!isImage(file)){setError('请选择 5 MB 以内的 JPG 或 PNG 图片。');return;}
  const data=new FormData();
  data.append('file',file);data.append('scopeKey',source.scopeKey);
  await execute(slot,async signal=>{
   const image=await api.request<{id:string;name:string}>(path+'/images',{signal,body:data,permission:'luxury.write',method:'POST'});
   if(signal.aborted)return;
   edit(editPhoto(current,slot,{fileId:image.id,credit:'AI'}));
   setMessage(slotName[slot]+'已上传，请核对图片来源并保存草稿。');
  });
 }
 async function action(kind:Action){
  if(protection||kind!=='draft'&&dirty)return;
  if(kind==='publish'&&(!source.draft||blocker||!hasChanges||!window.confirm('将「'+model+'」已保存的图文发布至小程序？'+(packageKey?'同一套餐各版本共用图册。已展示的套餐将同步更新，未上架的套餐保持下架。':'该车型年款的所有定价版本将共用此图册。'))))return;
  if(kind==='withdraw'&&(!source.published||!window.confirm('撤回「'+model+'」的图册？草稿会保留，小程序重新读取后将使用默认展示。')))return;
  const body={scopeKey:source.scopeKey,expectedRevision:source.revision,...(kind==='draft'?{content:current}:{})};
  const fingerprint=JSON.stringify([kind,body]);
  if(intent.current?.fingerprint!==fingerprint)intent.current={fingerprint,idempotencyKey:crypto.randomUUID()};
  const {idempotencyKey}=intent.current;
  await execute(kind,async signal=>{
   await api.request(path+'/'+kind,{signal,method:'POST',permission:'luxury.write',body:{...body,idempotencyKey}});
   if(signal.aborted)return;
   unsaved()?.delete(source.scopeKey);
   try{await read(signal,kind==='draft'?'草稿已保存，尚未改变小程序展示。':kind==='publish'?(packageKey?'图册已发布，套餐上架后可见。':'已发布，小程序重新读取商品后生效。'):'已撤回发布，草稿已保留。');}
   catch(e){if(!signal.aborted)setStale(true);throw e;}
  });
 }
 function section(i:number){
  const value=current.sections[i];
  const update=(patch:Partial<typeof value>)=>edit({...current,sections:current.sections.map((s,n)=>n===i?{...s,...patch}:s)});
  return <><Field title={i?'第二节标题':'第一节标题'} value={value.heading} max={30} change={heading=>update({heading})}/>
   <Field title={i?'第二节正文':'第一节正文'} value={value.body} max={240} rows={3} change={body=>update({body})}/></>;
 }
 function panel(slot:Slot,title:string,body:ReactNode){
  const photo=current.photos[slot],src=resolve(current,slot),local=photo.fileId==='PRESET';
  const update=(next:Picture)=>edit(editPhoto(current,slot,next));
  const choose='pa-'+slot+'-upload';
  return <section className={'pa-column pa-'+slot}>
   <div className="pa-art" data-preset={local?source.preset?.sources[slot]:undefined}>
    {src&&!broken.includes(src)?<img key={src+retry} src={src} alt={slotName[slot]} onError={()=>setBroken(v=>v.includes(src)?v:[...v,src])}/>:
     <span>{src?'加载失败，请刷新':'待上传 · '+(slot==='cover'?'建议竖图 9∶16':'建议横图 3∶2')}</span>}
    <div><b>{title}</b>{photo.fileId?<small>{local?'内置图':'上传图'} · {credits[photo.credit]}</small>:null}</div>
   </div>
   <fieldset className="pa-media" disabled={protection}>
    {write?<><input hidden id={choose} type="file" accept="image/jpeg,image/png" aria-label={'上传'+slotName[slot]}
     onChange={e=>{const file=e.currentTarget.files?.[0];e.currentTarget.value='';if(file)void upload(slot,file);}}/>
     <button type="button" className="button" onClick={()=>document.getElementById(choose)?.click()}>{busy===slot?'上传中…':photo.fileId?'替换图片':'上传图片'}</button>
     {photo.fileId&&!local?<select aria-label={slotName[slot]+'来源'} value={photo.credit} onChange={e=>update({...photo,credit:e.target.value as Picture['credit']})}>
      {Object.entries(credits).map(([id,name])=><option key={id} value={id}>{name}</option>)}</select>:null}
     {source.preset&&!local?<button type="button" className="text-button" onClick={()=>update(source.preset!.content.photos[slot])}>用内置图</button>:null}
     {photo.fileId?<button type="button" className="text-button" aria-label={'移除'+slotName[slot]} onClick={()=>update({fileId:'',credit:'AI'})}>移除</button>:null}</>:
     <span>仅供查看</span>}
   </fieldset>
   <fieldset disabled={protection} className="pa-copy">{body}</fieldset>
  </section>;
 }
 const status=dirty?'有未保存修改':source.published&&sameContent(source.draft,source.published)?'已发布':source.draft?'草稿待发布':source.preset?'内置图册':'待配置';
 const visible=preview==='published'?source.published:current;
 return <div className="pa">
  <div className="pa-bar">
   <div className="pa-context"><strong>{model}</strong><span className={status==='已发布'?'is-live':''}>{status}</span>
    {source.publishedAt?<small>线上第 {source.publishedRevision} 版 · {new Date(source.publishedAt).toLocaleString('zh-CN',{hour12:false})}</small>:null}</div>
   <div className="pa-actions">
    {source.published?<button type="button" className="text-button" onClick={()=>setPreview('published')}>查看线上版</button>:null}
    <button type="button" className="text-button" disabled={locked} onClick={reset}>{dirty?'放弃修改':'刷新'}</button>
    {write&&source.published?<button type="button" className="text-button" disabled={protection||dirty} onClick={()=>void action('withdraw')}>撤回发布</button>:null}
    <button type="button" className="button" onClick={()=>setPreview('working')}>手机预览</button>
    {write?<><button type="button" className="button" disabled={protection||!dirty&&!!source.draft} onClick={()=>void action('draft')}>{busy==='draft'?'保存中…':labels.draft}</button>
     <button type="button" className="button primary" disabled={protection||!!blocker||dirty||!source.draft||!hasChanges}
      onClick={()=>void action('publish')}>{busy==='publish'?'发布中…':labels.publish}</button></>:null}
   </div>
  </div>
  <div className="pa-guide"><span>{packageKey?'同一套餐各版本共用':'同车型年款共用'} · 仅更新商品展示 · JPG / PNG，每张 ≤ 5 MB</span>
   <span role={error?'alert':'status'}>{error||(stale?'请刷新图册':message||blocker||(dirty||!source.draft?'先保存草稿，预览后发布。':'图片仅用于商品展示。'))}</span>
  </div>
  <AlbumSequence value={current} disabled={protection} update={edit}/>
  <div className="pa-grid">
   {panel('cover',packageKey?'01　套餐封面':'01　首页封面',<>
    <Field title="封面短句" value={current.headline} max={32} change={headline=>edit({...current,headline})}/>
    <div className="pa-trio">{current.features.map((f,i)=><Field key={i} title={'亮点 '+(i+1)} value={f} max={16}
     change={value=>edit({...current,features:current.features.map((s,n)=>n===i?value:s)})}/>)}</div>
    {section(0)}
   </>)}
   {panel('detail',packageKey?'02　图文故事':'02　车型特写',<>
    {section(1)}
    <div className="pa-pair"><Field title="所在城市" value={current.city} max={28} change={city=>edit({...current,city})}/>
     <Field title="散步路线" value={current.walk} max={56} change={walk=>edit({...current,walk})}/></div>
    <Field title="路线短文" value={current.walkNote} max={160} rows={3} change={walkNote=>edit({...current,walkNote})}/>
   </>)}
   {panel('away','03　下一站',<>
    <Field title="下一站城市" value={current.away.city} max={28} change={city=>edit({...current,away:{...current.away,city}})}/>
    <Field title="下一站路线" value={current.away.walk} max={56} change={walk=>edit({...current,away:{...current.away,walk}})}/>
    <Field title="下一站短文" value={current.away.caption} max={160} rows={4} change={caption=>edit({...current,away:{...current.away,caption}})}/>
    <div className="pa-revert">
     {source.published&&hasChanges?<button type="button" className="text-button" onClick={()=>{if(window.confirm('用线上版替换当前编辑内容？保存草稿后生效。'))edit(structuredClone(source.published!));}}>载入线上版</button>:null}
     {source.preset&&!sameContent(current,source.preset.content)?<button type="button" className="text-button" onClick={()=>{if(window.confirm('用内置图文替换当前编辑内容？保存草稿后生效。'))edit(structuredClone(source.preset!.content));}}>恢复内置图文</button>:null}
    </div>
   </>)}
  </div>
  {preview&&visible?<AlbumPreview title={preview==='published'?'线上图册':'编辑预览'} model={model} content={visible}
   url={slot=>resolve(visible,slot)} close={()=>setPreview(null)}/>:null}
 </div>;
}
