import {api,type Page} from './core';
import {readElectricShelf} from './electric-shelf';
import type {GoodsVehicle} from './goods-model';

export function electricGoodsPage(params:URLSearchParams,signal:AbortSignal){
 const session=api.session;
 async function request<T>(path:string,permission:string){
  if(!session||session!==api.session||signal.aborted)throw Error('当前会话已变化，请重新打开电车商品。');
  const result=await api.request<T>(path,{signal,permission});
  if(session!==api.session||signal.aborted)throw Error('当前会话已变化，请重新打开电车商品。');
  return result;
 }
 return readElectricShelf(params,q=>request('/admin/goods?'+q,'goods.read'),async()=>{
  if(!session?.user.permissions.some(p=>p==='*'||p==='vehicles.read'))throw Error('当前版本需核对车辆动力类型，请联系管理员核对车辆读取权限。');
  const cars:GoodsVehicle[]=[];
  let total:number|undefined;
  for(let page=1;;page++){
   const data=await request<Page<GoodsVehicle>>('/admin/vehicles?view=product-selection&pageSize=100&page='+page,'vehicles.read');
   if(!Array.isArray(data?.items)||data.page!==page||!Number.isSafeInteger(data.total)||data.total<0||total!==undefined&&total!==data.total)
    throw Error('车辆目录已变化，请刷新重试。');
   total=data.total;cars.push(...data.items);
   if(cars.length===total)return cars;
   if(!data.items.length||cars.length>total)throw Error('车辆目录不完整，请刷新重试。');
  }
 });
}
