import {api,can} from '../core';
import {AllocationDocuments,type AllocationDocumentsRow} from './blind-box-allocation-documents';
import {Command} from '../domain-ui';
import type {BusinessField} from '../domain-commands';
import type {Custody} from './blind-box-custody-model';

export type ConfirmedCar=AllocationDocumentsRow&{id:string;vehicle:{id:string;title:string;vin:string|null;plateNumber:string|null};
 delivery:{id:string;revision:number;status:string;responseReason:string|null}|null};
const evidence:BusinessField[]=[
 {key:'actualAt',label:'实际交接时间（北京时间）',kind:'datetime-local',required:true},
 {key:'readingKm',label:'实际仪表里程（公里）',kind:'number',required:true},
 {key:'location',label:'现场交接地点',required:true},
 {key:'inspection',label:'车况、随车物品及交接情况',kind:'textarea',required:true},
 {key:'fileIds',label:'现场照片或交接凭证',kind:'files',required:true,uploadFields:{purpose:'evidence'}},
];
export function PhysicalHandovers({confirmed,custodies,path,write,refresh}:{confirmed:ConfirmedCar[];custodies:Custody[];path:string;write:boolean;refresh:()=>void}){
 const handoverWrite=write&&can(api.session?.user.permissions??[],'handovers.write');
 return <>{confirmed.map(row=>{
  const delivery=row.delivery,cycle=custodies.find(c=>c.allocationId===row.id);
  if(cycle?.returnedAt||cycle?.exchangeBooked)return null;
  const correction=delivery?.status==='OBJECTION_SUBMITTED';
  return <div key={row.id} className="blind-handover-row"><div><strong>{row.vehicle.title}</strong> · {row.vehicle.plateNumber||'未登记车牌'}
   <small>{row.vehicle.vin}</small>{correction&&<small>客户异议 · {delivery.responseReason}</small>}</div>
   <div className="actions">
    <AllocationDocuments row={row} write={write} refresh={refresh}/>
    {delivery&&<a href={'#handovers?record='+encodeURIComponent(delivery.id)}>查看交付凭据</a>}
    {delivery?.status==='PUBLISHED'&&<span>待客户核对交付</span>}
    {handoverWrite&&(!delivery||correction)&&<Command label={correction?'更正交付凭据':'登记实际交付'} path={path+'/handovers'} permission="luxury.write"
     fields={evidence} presentation="drawer" afterUpload={()=>{}} after={refresh} note="请核对实际交付的 VIN 并上传现场凭据。客户将在本次配车单内核对。"
     build={values=>({...values,direction:'DELIVERY',allocationId:row.id,...(correction?{previousRevision:delivery.revision}:{})})}/>}
    {handoverWrite&&delivery?.status==='CUSTOMER_CONFIRMED'&&<Command label="完成实车交付" path={'/admin/handovers/'+encodeURIComponent(delivery.id)+'/complete'}
     permission="handovers.write" revision={delivery.revision} presentation="drawer" after={refresh} note="客户已确认本版交接事实。完成后按凭据中的实际交付时刻登记本车使用周期。"/>}
    {handoverWrite&&cycle&&!cycle.returnedAt&&<Command label="登记实际收车" path={path+'/handovers'} permission="luxury.write" afterUpload={()=>{}} after={refresh} presentation="drawer"
     fields={[{key:'direction',label:'归还类型',kind:'select',required:true,choices:[
      ...(cycle.rotation&&cycle.rotation.status!=='CANCELLED'?[{value:'ROTATION_RETURN',label:'正常轮换，继续本用车段'}]:[]),
      {value:'SEGMENT_RETURN',label:'结束本段用车'}]},...evidence]} build={values=>({...values,allocationId:row.id})}
     note="请在现场已实际收回本车后登记。收车时间和里程将计入本单使用记录。"/>}
   </div></div>;
 })}</>;
}
