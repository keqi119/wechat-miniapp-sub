import {useEffect,useRef} from 'react';
import {api} from '../core';
import {mainCarRights} from './models';
import {inventoryIntentBody} from './inventory-intent-model';
import {ReadState,useQueue} from './workspace';
import {Form} from './scene-workspace';
import {offerOptions,useDirectory,usePublishedOffers} from './scene-sources';
import {scenarios,type Row} from './scene-models';

interface IntentProps{vehicleId?:string;modelDefinitionId?:string;startDay?:string;updated:()=>void}

export function InventoryIntent({modelDefinitionId,startDay,updated}:IntentProps){
 const writable=mainCarRights(api.session?.user).write;
 return writable?<IntentForm key={`${modelDefinitionId||''}:${startDay||''}`} modelDefinitionId={modelDefinitionId} startDay={startDay} updated={updated}/>:<p>当前账号仅可查看排期。</p>;
}

function IntentForm({modelDefinitionId,startDay,updated}:IntentProps){
 const work=useQueue<Row>(scenarios,'',1,{intentScope:'stock-intent'});
 const prior=useRef(work.completedAction);
 useEffect(()=>{
  if(work.completedAction&&prior.current!==work.completedAction)updated();
  prior.current=work.completedAction;
 },[work.completedAction,updated]);
 const orders=useDirectory<Row>('/admin/orders?status=ACTIVE','orders.read');
 const offers=usePublishedOffers();
 if(!orders.value)return <ReadState {...orders}/>;
 if(!offers.value)return <ReadState {...offers}/>;
 const active=orders.value.filter(o=>o.businessKind==='LUXURY_MAINCAR'&&o.status==='ACTIVE'&&o.vehicleContext==='CURRENT'&&Number.isSafeInteger(o.revision));
 const models=offerOptions(offers.value.filter(row=>!modelDefinitionId||row.modelDefinitionIds?.includes(modelDefinitionId)));
 if(!active.length)return <p>暂无可登记意向的在租豪车主驾订单。</p>;
 if(!models.length)return <p>该车型暂无已发布的豪车商品。</p>;
 if(work.completedAction)return <p role="status">已登记预约意向，可在客户预约待办中打开此单办理。</p>;
 return <div className="luxury-scene">
  {work.notice}
  <Form title="登记预约意向" locked={work.locked} fields={[
   {key:'orderId',label:'在租主驾订单',options:active.map(o=>({value:o.id,label:[o.customer?.name,o.vehicle?.plateNumber,o.vehicle?.model,o.id].filter(Boolean).join(' · ')}))},
   {key:'sceneOfferVersionId',label:'意向车型',options:models,value:models.length===1?models[0].value:undefined},
   {key:'startAt',label:'意向开始时间',type:'time',value:startDay?startDay+'T09:00':undefined},
   {key:'days',label:'完整用车日',options:Array.from({length:12},(_,n)=>({value:String(n+3),label:`${n+3} 天`})),value:'3'},
   {key:'address',label:'交接地址'},
  ]} submit={values=>{
   const order=active.find(row=>row.id===values.orderId);
   if(!order||!models.some(model=>model.value===values.sceneOfferVersionId))throw Error('订单或换用车型已变化，请重新选择。');
   return work.execute({path:scenarios+'/intents',readPath:scenarios,label:'登记预约意向',body:inventoryIntentBody({id:order.id,revision:order.revision},values)});
  }}><p>意向进入预约待办。实车释放后核对档期、锁车并发报价。</p></Form>
 </div>;
}
