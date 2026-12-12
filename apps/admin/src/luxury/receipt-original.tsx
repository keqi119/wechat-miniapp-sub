import {useEffect,useRef,useState} from 'react';
import {api,ApiError} from '../core';
import {ErrorNotice} from '../ui';

// The payout receipt digest binds the command. The separate file digest identifies the bytes.
export function ReceiptOriginal({fileId,fileHash,onRead,label='原始银行回单'}:{fileId:string;fileHash?:string;onRead?:()=>void;label?:string}){
 const [preview,setPreview]=useState<{url:string;type:string}>(),[error,setError]=useState<unknown>(),[busy,setBusy]=useState(false);
 const request=useRef<AbortController|null>(null),objectUrl=useRef('');
 useEffect(()=>()=>{request.current?.abort();if(objectUrl.current)URL.revokeObjectURL(objectUrl.current);},[]);
 async function read(){
  if(request.current||preview)return;
  if(!fileHash||!/^[0-9a-f]{64}$/.test(fileHash)){setError(Error('缺少可核验的'+label+'摘要'));return;}
  const session=api.session,controller=new AbortController();request.current=controller;setBusy(true);setError(undefined);
  try{
   const r=await fetch(api.fileUrl(fileId),{credentials:'include',cache:'no-store',signal:controller.signal});
   if(api.session!==session||controller.signal.aborted)return;
   if(!r.ok){
    if(r.status===401){api.setSession(null);api.onExpired?.();}
    throw new ApiError('无法读取'+label+'，请核对当前账号权限及原件来源',r.status);
   }
   const type=r.headers.get('content-type')?.split(';')[0].trim()||'';
   if(!['application/pdf','image/png','image/jpeg'].includes(type))throw Error(label+'格式无效');
   const bytes=await r.arrayBuffer();
   if(!bytes.byteLength||bytes.byteLength>10*1024*1024)throw Error(label+'大小无效');
   {
    const digest=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),b=>b.toString(16).padStart(2,'0')).join('');
    if(digest!==fileHash)throw Error((label==='原始银行回单'?'原始回单':label)+'摘要与登记记录不一致');
   }
   if(controller.signal.aborted||api.session!==session)return;
   objectUrl.current=URL.createObjectURL(new Blob([bytes],{type}));
   setPreview({url:objectUrl.current,type});
  }catch(e){if(!controller.signal.aborted&&api.session===session)setError(e);}
  finally{if(!controller.signal.aborted){request.current=null;setBusy(false);}}
 }
 return <div>{!preview&&<button className="button" type="button" disabled={busy} onClick={()=>void read()}>读取{label}</button>}
 {error?<ErrorNotice error={error}/>:null}{preview&&(preview.type==='application/pdf'?<a href={preview.url} onClick={onRead} target="_blank" rel="noreferrer">查看已读取的 PDF · {label}</a>:<img className="receipt-original" alt={label} onLoad={onRead} src={preview.url}/>)}</div>;
}
