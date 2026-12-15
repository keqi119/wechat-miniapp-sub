import {useCallback,useEffect,useRef,useState} from 'react';
import {api,can} from './core';
import {useCommandDisabled} from './domain-ui';
import {accessFailure,mediaError} from './vehicle-media';
import {checkPublishReadiness,publicationCheckHref,type PublicationScope,type PublishReadiness} from './vehicle-publish-readiness-model';
import {supplyHref} from './vehicle-supply-model';
import './vehicle-publish-readiness.css';
type Props=PublicationScope&{businessKind?:'LUXURY_MAINCAR';archive?:boolean;active?:boolean;refreshKey?:number;compact?:boolean;onReady?:(ready:boolean)=>void};
export function VehiclePublishReadiness(props:Props){
 const session=api.session,signature=JSON.stringify([session?.user.id,session?.user.role,session?.user.permissions]),epoch=useRef({session,signature,value:0});if(epoch.current.session!==session||epoch.current.signature!==signature)epoch.current={session,signature,value:epoch.current.value+1};
 const allowed=['ADMIN','OPERATIONS'].includes(session?.user.role||'')&&can(session?.user.permissions||[],props.goodsId?'goods.read':'vehicles.read');
 useEffect(()=>{if(!allowed)props.onReady?.(false);},[allowed,props.onReady]);
 return allowed?<ReadinessBody key={`${props.vehicleId}:${props.goodsId||''}:${epoch.current.value}`} {...props}/>:null;
}
function ReadinessBody({vehicleId,vehicleRevision,goodsId,goodsRevision,businessKind,archive=false,active=true,refreshKey=0,compact=false,onReady}:Props){
 const luxury=businessKind==='LUXURY_MAINCAR',label=archive?'供车资料':luxury?'车源履约条件':'发布条件';
 const blocked=useCommandDisabled(),permission=goodsId?'goods.read':'vehicles.read',path=goodsId?`/admin/goods/${encodeURIComponent(goodsId)}/publish-readiness`:`/admin/vehicles/${encodeURIComponent(vehicleId)}/publish-readiness`;
 const session=useRef(api.session),signature=useRef(JSON.stringify([api.session?.user.id,api.session?.user.role,api.session?.user.permissions])),alive=useRef(false),controller=useRef<AbortController|undefined>(undefined),sequence=useRef(0),availability=useRef({active,blocked}),notify=useRef(onReady);availability.current={active,blocked};notify.current=onReady;
 const[data,setData]=useState<PublishReadiness>(),[reading,setReading]=useState(false),[error,setError]=useState<unknown>(),[denied,setDenied]=useState(false);
 const current=useCallback(()=>alive.current&&session.current===api.session&&signature.current===JSON.stringify([api.session?.user.id,api.session?.user.role,api.session?.user.permissions])&&availability.current.active&&!availability.current.blocked,[]);
 const load=useCallback(async()=>{
  if(!current())return;const token=++sequence.current;controller.current?.abort();const requestController=new AbortController();controller.current=requestController;notify.current?.(false);setReading(true);setError(undefined);
  try{const value=checkPublishReadiness(await api.request<unknown>(path,{signal:requestController.signal,permission}),{vehicleId,vehicleRevision,goodsId,goodsRevision});if(!current()||requestController.signal.aborted||token!==sequence.current)return;setData(value);notify.current?.(value.ready);
  }catch(e){if(!alive.current||requestController.signal.aborted||token!==sequence.current)return;if(accessFailure(e)){setData(undefined);setDenied(true);notify.current?.(false);setError(e);}else if(current()){setError(e);notify.current?.(false);}}
  finally{if(alive.current&&token===sequence.current)setReading(false);}
 },[current,path,permission,vehicleId,vehicleRevision,goodsId,goodsRevision]);
 useEffect(()=>{alive.current=true;return()=>{alive.current=false;sequence.current++;controller.current?.abort();notify.current?.(false);};},[]);
 useEffect(()=>{if(active&&!blocked)void load();else{sequence.current++;controller.current?.abort();setReading(false);notify.current?.(false);}return()=>{sequence.current++;controller.current?.abort();};},[load,active,blocked,refreshKey]);
 if(!active)return null;if(denied)return <p role="alert">发布条件访问权限已失效，请重新核对登录权限。</p>;
 const fresh=!!data&&!reading&&!error&&!blocked;
 const modelRoute=!goodsId&&(luxury||archive&&data?.powertrainType==='FUEL');
 const vehicleReady=modelRoute&&data?.checks.every(c=>!c.required||c.key==='PRODUCT'||c.passed);
 function checkLink(target:string){
  if(target!=='listing')return publicationCheckHref(vehicleId,target);
  const main=luxury||data?.powertrainType==='FUEL';
  const perms=api.session?.user.permissions||[];
  if(!data?.powertrainType||!can(perms,'goods.read')||main&&!can(perms,'luxury.read'))
   return publicationCheckHref(vehicleId,'overview');
  return supplyHref(vehicleId,main?'LUXURY_MAINCAR':'STANDARD_SUBSCRIPTION');
 }
 return <section className={'vehicle-publish-readiness'+(compact?' vehicle-readiness-compact':'')} aria-label={label}><header><div><h3>{label}</h3><p>{blocked?`车辆资料正在核对，${label}待重新确认。`:reading?`正在核对${label}…`:fresh&&vehicleReady?'本车基础资料齐全，供车资格及档期另行核对。':fresh&&data.ready?archive?'本车资料齐全，实际供车仍需核对授权和档期。':`已具备${label}`:fresh?`请补全以下${label}`:`${label}尚未确认。`}</p></div><button type="button" className="button" disabled={reading||blocked} onClick={()=>void load()}>{compact?'重新核对':'重新核对'+label}</button></header>
 {luxury?<p>按共享车源启用要求核对本车资料；主驾商品、统一规则及实际档期仍需分别核定。</p>:null}
 {error?<p className="publication-read-error" role="alert">{mediaError(error)}</p>:null}{data?<><div className="publication-checks">{data.checks.filter(check=>check.key!=='BAAS'||data.powertrainType==='PURE_ELECTRIC').map(check=>modelRoute&&check.key==='PRODUCT'&&!check.passed?
 <article key={check.key} data-publish-check={check.key} className="publication-check optional">
  <div><strong>单车方案</strong><span>未关联</span><a href={checkLink(check.targetView)} aria-label="查看供车设置">定位</a></div>
  <ul><li>按车型供车无需单车方案。请核对共享车源和适用产品。</li></ul>
 </article>:<article key={check.key} data-publish-check={check.key} className={`publication-check ${!check.required?'optional':check.passed?'complete':'missing'}`}><div><strong>{check.label}</strong><span>{!check.required?'不适用':check.passed?'已完成':'待补全'}</span><a href={checkLink(check.targetView)} aria-label={'查看'+check.label}>{compact?'定位':'查看资料'}</a></div>{check.messages.length&&(!compact||!check.passed)?<ul>{check.messages.map((message,index)=><li key={index}>{message}</li>)}</ul>:null}</article>)}</div><p className="publication-date">按 {data.publicationDate}（上海）核对{archive?'。仅供查阅，供车和上架请前往产品中心。':`，${luxury?'启用共享车源或履约方案':'提交商品上架'}时将再次检查当前资料。`}</p></>:null}
 </section>;
}
