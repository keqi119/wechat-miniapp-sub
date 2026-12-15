import {useCallback} from 'react';
import {api,can,money} from './core';
import type {Goods,GoodsVersion} from './goods-model';
import {mainCarRights,type Product} from './luxury/models';
import {directory,useRead} from './luxury/workspace';
import {termsFor} from './luxury/term-pricing';
import './vehicle-slot-prices.css';

// A vehicle plan keeps a single compatibility period. Read the actual named version once
// for the whole vehicle, never by name, price, or the newest version in the family.
export function useSlotPrices(active:boolean,revision:number){
 const allowed=mainCarRights(api.session?.user).read&&can(api.session?.user.permissions??[],'products.read');
 const read=useRead(useCallback(async()=>{
  if(!active||!allowed)return new Map<string,Product>();
  const products=await directory<{id:string;versions:Product[]}>('/admin/products?businessKind=LUXURY_MAINCAR','products.read');
  const versions=new Map<string,Product>();
  for(const family of products)for(const price of family.versions){
   if(!price.id||price.businessKind!=='LUXURY_MAINCAR'||price.productId!==family.id||versions.has(price.id))
    throw Error('主驾定价版本不一致，请刷新核对。');
   versions.set(price.id,price);
  }
  return versions;
 },[active,allowed,revision]));
 function find(item:Goods){
  const price=read.value?.get(item.productVersionId),ref=item.productVersion;
  if(!price||ref.id!==price.id||ref.version!==price.version||ref.businessKind!==price.businessKind||
   ref.productId&&ref.productId!==price.productId||!['PUBLISHED','SUSPENDED','RETIRED'].includes(price.status))return;
  if(item.vehicle.modelDefinitionId&&!price.modelDefinitionIds.includes(item.vehicle.modelDefinitionId)&&!price.vehicleIds.includes(item.vehicleId))return;
  return price;
 }
 return {find,allowed,pending:allowed&&!read.value&&!read.error,error:read.error,retry:read.retry};
}

type Version=GoodsVersion&Partial<Pick<Product,'termMonthlyFees'|'termDepositAmounts'|'months'|'monthlyFeeAmount'|'configurationVersion'>>;
export function SlotPriceTable({source}:{source?:Version}){
 const rows=termsFor(source);
 if(!source||!rows.length)return <p className="muted">未能核对本版定价，请刷新后重试。</p>;
 return <div className="slot-price">
  <p>定价第 {source.version} 版 · {rows.length===3?'三档订阅':'单档订阅'}{source.status==='SUSPENDED'?' · 已停用':source.status==='RETIRED'?' · 已归档':''}</p>
  <table aria-label={'定价第 '+source.version+' 版月费与履约保证金'}>
   <thead><tr><th scope="col">周期</th><th scope="col">月费</th><th scope="col">履约保证金</th></tr></thead>
   <tbody>{rows.map(r=><tr key={r.months}><th scope="row">{r.months} 个月</th><td>{money(r.monthlyFeeAmount)}</td><td>{money(r.depositAmount)}</td></tr>)}</tbody>
  </table>
 </div>;
}
export function SlotPrices({item,prices}:{item:Goods;prices:ReturnType<typeof useSlotPrices>}){
 if(!prices.allowed)return <p className="muted">定价第 {item.productVersion.version} 版 · 需主驾与产品读取权限</p>;
 if(prices.pending)return <p className="muted">正在核对定价第 {item.productVersion.version} 版…</p>;
 if(prices.error)return <button type="button" className="text-button" onClick={prices.retry}>定价读取失败，重新读取</button>;
 return <SlotPriceTable source={prices.find(item)}/>;
}
