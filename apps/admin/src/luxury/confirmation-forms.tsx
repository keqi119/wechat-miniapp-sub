import {GuidanceLink,resourceHref} from '../guidance-link';
import {useCallback,useEffect,useRef,useState} from 'react';
import {api,ApiError,date} from '../core';
import {ErrorNotice} from '../ui';
import {useRead} from './workspace';
import {canReadConfirmationForms,confirmationPath,confirmationPdfPath,confirmationTypes,readConfirmationForms,type ConfirmationType} from './confirmation-forms-model';
import './confirmation-forms.css';
type Props={orderId:string;disabled:boolean;refreshKey:number};

export function ConfirmationForms(props:Props){
 const [sessionEpoch,changed]=useState(0);
 useEffect(()=>{const listener=()=>changed(v=>v+1);window.addEventListener('admin-session-change',listener);return()=>window.removeEventListener('admin-session-change',listener);},[]);
 return canReadConfirmationForms(api.session?.user)?<ConfirmationFormsBody key={`${props.orderId}:${sessionEpoch}`} {...props}/>:<p className="muted">当前岗位无权读取交易与交还确认单。</p>;
}
function ConfirmationFormsBody({orderId,disabled,refreshKey}:Props){
 const [epoch,refresh]=useState(0),[type,setType]=useState<ConfirmationType>('TRANSACTION'),[selected,setSelected]=useState(''),[fileError,setFileError]=useState<unknown>(),[denied,setDenied]=useState(false),[stale,setStale]=useState(false),[busy,setBusy]=useState(false),[preview,setPreview]=useState('');
 const request=useRef<AbortController|null>(null),urls=useRef(new Set<string>());
 const load=useCallback(async(signal?:AbortSignal)=>readConfirmationForms(await api.request(confirmationPath(orderId),{permission:'luxury-settlements.read',signal}),orderId),[orderId,refreshKey,epoch]);
 const read=useRead(load),view=denied?undefined:read.value,forms=view?.forms.filter(f=>f.type===type)||[],form=forms.find(f=>f.id===selected)||forms[0];
 const clearFiles=useCallback(()=>{request.current?.abort();request.current=null;for(const url of urls.current)URL.revokeObjectURL(url);urls.current.clear();setPreview('');setBusy(false);},[]);
 useEffect(()=>{clearFiles();setFileError(undefined);setStale(false);return clearFiles;},[load,type,selected,clearFiles]);
 useEffect(()=>()=>{request.current?.abort();for(const url of urls.current)URL.revokeObjectURL(url);urls.current.clear();},[]);
 const reload=()=>{clearFiles();setDenied(false);setFileError(undefined);setStale(false);refresh(n=>n+1);};
 async function pdf(mode:'preview'|'download'){
  if(!view||!form||disabled||stale||request.current)return;
  const current=api.session,controller=new AbortController();request.current=controller;setBusy(true);setFileError(undefined);
  const active=()=>!controller.signal.aborted&&api.session===current&&request.current===controller;
  try{
   const blob=await api.readPrivateFile(confirmationPdfPath(view,form.id),'application/pdf',controller.signal);
   const prefix=new TextDecoder().decode(await blob.slice(0,5).arrayBuffer());
   if(!active())return;if(prefix!=='%PDF-')throw Error('文件不是有效 PDF，请刷新确认单后重试。');
   const url=URL.createObjectURL(blob);urls.current.add(url);
   if(mode==='preview'){setPreview(old=>{if(old){URL.revokeObjectURL(old);urls.current.delete(old);}return url;});}
   else{const a=document.createElement('a');a.href=url;a.download=`${form.title}_${orderId}_${form.id.replace(':','-')}.pdf`.replace(/[\\/:*?"<>|]/g,'_');document.body.append(a);a.click();a.remove();setTimeout(()=>{URL.revokeObjectURL(url);urls.current.delete(url);},30000);}
  }catch(error){if(!active())return;if(error instanceof ApiError&&error.status===409){setStale(true);setFileError(Error('资料已变化，请刷新确认单后重新核对。'));}
   else{if(error instanceof ApiError&&[401,403].includes(error.status)){clearFiles();setDenied(true);}setFileError(error);}
  }finally{if(request.current===controller){request.current=null;setBusy(false);}}
 }
 return <section className="confirmation-forms" aria-label="交易与交还确认单">
  <header><div><h3>{view?.templateVersion==='R4'||view?.templateVersion==='R7'||view?.templateVersion==='R8'?'M06 · 主驾订阅交易与交还确认单':'交易与交还确认单'}</h3><p>按本单记录自动汇总；事实资料仍在原业务页面办理。</p></div><button className="button" type="button" onClick={reload}>刷新确认单</button></header>
  {!view&&!read.error&&!fileError?<p role="status">正在读取本单确认单…</p>:null}
  {read.error?<ErrorNotice error={read.error} retry={reload}/>:null}{fileError?<ErrorNotice error={fileError}/>:null}
  {view?<><p className="confirmation-forms-notice">{view.notice}</p><p className="muted">文书版本 {view.templateVersion} · 读取时间 {date(view.generatedAt)}</p>
   {!view.forms.length?<p>本单暂无可汇总的确认单。</p>:<><div className="confirmation-forms-selectors">
    <label><span>确认单类型</span><select aria-label="确认单类型" value={type} onChange={e=>{setSelected('');setType(e.target.value as ConfirmationType);}}>{Object.entries(confirmationTypes).map(([value,label])=><option key={value} value={value}>{label}</option>)}</select></label>
    <label><span>本单业务记录</span><select aria-label="本单业务记录" value={form?.id||''} onChange={e=>setSelected(e.target.value)} disabled={!forms.length}>{forms.length?forms.map(f=><option key={f.id} value={f.id}>{f.instanceLabel}</option>):<option value="">暂无对应记录</option>}</select></label>
   </div>{form?<><div className="confirmation-forms-title"><h4>{form.title}</h4><span className={form.missingCount?'confirmation-forms-missing':'muted'}>{form.missingCount?`待补录 ${form.missingCount} 项`:form.status==='READY'?'资料已汇总，请核对内容':'待业务核验'}</span></div>
    <div className="confirmation-forms-table"><table><thead><tr><th>项目</th><th>本单资料</th><th>来源与补录提示</th></tr></thead><tbody>{form.rows.map(row=><tr key={row.key} data-state={row.state}><th scope="row">{row.label}</th><td>{row.value||'尚未提供'}{row.state==='NOT_APPLICABLE'?<small>本记录不适用</small>:null}</td><td>{row.source?<small>{row.source}</small>:null}{row.missingHint?<p>{row.missingHint}</p>:null}</td></tr>)}</tbody></table></div>
    <div className="confirmation-forms-actions"><button className="button" type="button" disabled={disabled||stale||busy} onClick={()=>void pdf('preview')}>预览 PDF</button><button className="button" type="button" disabled={disabled||stale||busy} onClick={()=>void pdf('download')}>下载 PDF</button>{busy?<span role="status">正在核对来源并读取 PDF…</span>:null}</div>
    {preview?<div className="confirmation-forms-preview"><button className="text-button" type="button" onClick={()=>{URL.revokeObjectURL(preview);urls.current.delete(preview);setPreview('');}}>关闭 PDF 预览</button><iframe src={preview} title="确认单 PDF 预览"/><a href={preview} target="_blank" rel="noopener noreferrer">在新页打开 PDF</a></div>:null}
   </>:<p>本单暂无此类业务记录，请在<GuidanceLink href={type==='TRANSACTION'?resourceHref('orders',orderId,'plan'):type==='SEGMENT'?resourceHref('orders',orderId,'services')+'&businessPanel=segments':type==='SCENE'?resourceHref('orders',orderId,'services')+'&businessPanel=bookings':resourceHref('orders',orderId,'funds')}>对应业务页面</GuidanceLink>办理后刷新。</p>}</>}
  </>:null}
 </section>;
}
