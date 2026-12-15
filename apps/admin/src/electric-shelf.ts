import type {Goods,GoodsVehicle,GoodsVersion} from './goods-model';

type Power={powertrainType?:string|null};
type Group={vehicleId:string;vehicle:GoodsVehicle&Power;slots:Goods[]};
type ShelfPage={groupBy:'vehicle';items:Group[];total:number;page:number;pageSize:number};
type ResponsePage={items:unknown[];total:number;page:number;pageSize:number;shelf?:string;groupBy?:string};

export function electricPower(row:Power){
 return row.powertrainType==='PURE_ELECTRIC'||row.powertrainType==='RANGE_EXTENDED';
}
export function electricChoices<V extends GoodsVehicle&Power,P extends GoodsVersion>(vehicles:V[],versions:P[]){
 return {vehicles:vehicles.filter(electricPower),versions:versions.filter(v=>v.businessKind==='STANDARD_SUBSCRIPTION')};
}
const standard=(s:Goods)=>s.productVersion?.businessKind==='STANDARD_SUBSCRIPTION'&&['PUBLISHED','DRAFT','WITHDRAWN'].includes(s.status);
function check(value:ResponsePage,page:number){
 if(!Array.isArray(value?.items)||!Number.isSafeInteger(value.total)||value.total<0||value.page!==page||
  !Number.isSafeInteger(value.pageSize)||value.pageSize<1||value.items.length>value.pageSize||value.items.length>value.total)
  throw Error('电车商品列表不完整，请刷新重试。');
}
function checkGroup(group:Group,ids:Set<string>,slots:Set<string>){
 if(!group?.vehicleId||ids.has(group.vehicleId)||group.vehicle?.id!==group.vehicleId||!electricPower(group.vehicle)||
  !Array.isArray(group.slots)||!group.slots.length)throw Error('电车商品归属待核对，请刷新重试。');
 ids.add(group.vehicleId);
 for(const row of group.slots){
  if(!row?.id||slots.has(row.id)||!standard(row)||row.vehicleId!==group.vehicleId||row.vehicle?.id!==row.vehicleId||
   !row.plan||!row.productVersionId||row.productVersion?.id!==row.productVersionId)throw Error('电车方案与车辆不匹配，请刷新重试。');
  slots.add(row.id);
 }
}

export async function readElectricShelf(params:URLSearchParams,read:(p:URLSearchParams)=>Promise<ResponsePage>,
 powers:()=>Promise<Array<Power&{id:string}>>):Promise<ShelfPage>{
 const request=new URLSearchParams(params);
 request.set('shelf','ELECTRIC');request.set('groupBy','vehicle');
 const page=Number(params.get('page')),pageSize=Number(params.get('pageSize'));
 const first=await read(request);
 check(first,page);
 if(first.shelf!==undefined){
  if(first.shelf!=='ELECTRIC'||first.groupBy!=='vehicle'||first.pageSize!==pageSize)throw Error('电车商品范围不匹配，请刷新重试。');
  const ids=new Set<string>(),slots=new Set<string>();
  for(const group of first.items)checkGroup(group as Group,ids,slots);
  return first as ShelfPage;
 }
 // Older APIs filter vehicles by a matching slot but return every slot on that vehicle.
 // Read matching flat slots instead, then restore only that vehicle's other electric plans.
 async function legacy(filters:URLSearchParams){
  const rows:Goods[]=[],ids=new Set<string>(),q=new URLSearchParams(filters);
  q.delete('groupBy');q.delete('shelf');q.set('pageSize','50');
  let count:number|undefined;
  for(let n=1;;n++){
   q.set('page',String(n));
   const part=await read(q);check(part,n);
   if(part.groupBy||count!==undefined&&part.total!==count)throw Error('商品列表已变动，请刷新重试。');
   count=part.total;
   for(const row of part.items as Goods[]){
    if(!row?.id||ids.has(row.id)||!row.vehicleId||row.vehicle?.id!==row.vehicleId)throw Error('车辆或商品重复，请刷新重试。');
    ids.add(row.id);if(standard(row))rows.push(row);
   }
   if(ids.size===count)return rows;
   if(!part.items.length||ids.size>count)throw Error('商品列表已变动，请刷新重试。');
  }
 }
 const filtered=Array.from(params).some(([key,value])=>!['page','pageSize','groupBy','shelf'].includes(key)&&!!value);
 const matched=await legacy(params);
 const empty={groupBy:'vehicle' as const,total:0,items:[],page,pageSize};
 if(!matched.length)return empty;
 const [cars,rows]=await Promise.all([powers(),filtered?legacy(new URLSearchParams()):Promise.resolve(matched)]);
 const byId=new Map(cars.map(c=>[c.id,c])),matches=new Set(matched.map(v=>v.vehicleId)),groups=new Map<string,Group>();
 if(byId.size!==cars.length)throw Error('车辆来源重复，请刷新重试。');
 for(const slot of rows){
  const id=slot.vehicleId,car=byId.get(id);
  if(!matches.has(id)||!car||!electricPower(car))continue;
  const group=groups.get(id)??{vehicleId:id,vehicle:{...slot.vehicle,powertrainType:car.powertrainType},slots:[] as Goods[]};
  group.slots.push(slot);groups.set(id,group);
 }
 const ids=new Set<string>(),slots=new Set<string>();
 for(const group of groups.values()){
  group.slots.sort((a,b)=>a.plan.months-b.plan.months||a.plan.monthlyFeeAmount-b.plan.monthlyFeeAmount||a.id.localeCompare(b.id));
  checkGroup(group,ids,slots);
 }
 return {...empty,total:groups.size,items:Array.from(groups.values()).slice((page-1)*pageSize,page*pageSize)};
}
