import type {ProductLine} from './vehicle-product-lines';
import {electricPower} from './electric-shelf.ts';

const identifier=/^[A-Za-z0-9_-]{1,128}$/;
type Target={vehicleId:string;line:ProductLine;versionId?:string};
export function supplyHref(vehicleId:string,line:ProductLine,versionId?:string){
 const luxury=line==='LUXURY_MAINCAR';
 const params=new URLSearchParams({record:vehicleId,view:luxury?'supply':'vehicle'});
 if(luxury&&versionId)params.set('versionId',versionId);
 return (luxury?'#luxury-inventory?':'#goods?')+params;
}
export function supplyTarget(hash:string):Target|'invalid'|null{
 const [name,query='']=hash.split('?'),params=new URLSearchParams(query);
 // Deep links from old workbench tasks already identify the line and version.
 // Unscoped archive bookmarks open the read-only schedule instead.
 if(name==='#vehicles'&&params.getAll('view').includes('listing')&&params.has('productLine')){
  if(hash.split('?').length!==2||params.get('productLine')!=='LUXURY_MAINCAR'||params.has('versionId')||
    ['record','view','productLine','g_productVersionId'].some(key=>params.getAll(key).length>1))return 'invalid';
  const vehicleId=params.get('record')??'',versionId=params.get('g_productVersionId');
  if(!identifier.test(vehicleId)||versionId!==null&&!identifier.test(versionId))return 'invalid';
  return {vehicleId,line:'LUXURY_MAINCAR',...(versionId?{versionId}:{})};
 }
 const line=name==='#goods'?'STANDARD_SUBSCRIPTION':name==='#luxury-inventory'?'LUXURY_MAINCAR':null;
 if(!line||!params.getAll('view').includes(line==='LUXURY_MAINCAR'?'supply':'vehicle'))return null;
 const vehicleId=params.get('record')??'',versionId=params.get('versionId');
 if(!identifier.test(vehicleId)||hash.split('?').length!==2||
   ['record','view','versionId'].some(key=>params.getAll(key).length>1)||
   versionId!==null&&(line!=='LUXURY_MAINCAR'||!identifier.test(versionId)))return 'invalid';
 return {vehicleId,line,...(versionId?{versionId}:{})};
}

type Car={id:string;title:string;revision:number;status:string;plateNumber?:string|null;powertrainType?:string|null};
export function checkSupplyVehicle(value:unknown,id:string,line:ProductLine):Car{
 const car=value as Car;
 if(!car||car.id!==id||typeof car.title!=='string'||!car.title.trim()||
    !Number.isSafeInteger(car.revision)||car.revision<0||
    !['DRAFT','PUBLISHED','UNPUBLISHED','RESERVED','IN_USE'].includes(car.status)||
    car.plateNumber!=null&&typeof car.plateNumber!=='string')throw Error('车辆信息与当前入口不符，请重新读取。');
 if(line==='STANDARD_SUBSCRIPTION'&&!electricPower(car))throw Error('这台车不属于电车订阅范围，请核对动力类型。');
 return car;
}
