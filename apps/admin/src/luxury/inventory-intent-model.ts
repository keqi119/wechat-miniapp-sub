import {inputDate,iso} from './scene-models.ts';

export function inventoryIntentBody(order:{id:string;revision:number},fields:Record<string,string>){
 const {sceneOfferVersionId}=fields;
 const address=fields.address?.trim(),days=Number(fields.days);
 if(!order.id||!Number.isSafeInteger(order.revision)||order.revision<0||!sceneOfferVersionId||!address||!Number.isInteger(days)||days<3||days>14){
  throw Error('请核对在租订单、换用车型、交接地址及 3 至 14 个完整用车日。');
 }
 const startAt=iso(fields.startAt);
 if(inputDate(startAt).slice(0,16)!==fields.startAt.slice(0,16))throw Error('请填写有效的上海日期和时间。');
 const endAt=new Date(Date.parse(startAt)+days*86_400_000).toISOString();
 return {orderId:order.id,revision:order.revision,sceneOfferVersionId,address,startAt,endAt};
}
