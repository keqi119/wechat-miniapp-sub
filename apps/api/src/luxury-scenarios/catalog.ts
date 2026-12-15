import {HttpException} from '@nestjs/common';
import {z} from 'zod';
import {ensure} from '../common/errors';
import {listCatalogRows,offerPriceIsCurrent,offerSourcesReady} from '../luxury-maincar/offers';
import {catalogSnapshot} from '../luxury-maincar/views';
import {readOfferCoverImages} from '../luxury-maincar/cover-image';
import {offerQuery} from '../luxury-maincar/types';
import {parseLiveSchedulingSource,schedulingType} from './scheduling-policy';
import {readSceneTemplate} from './scene-template';
import {projectSceneInventory,readSceneInventory,sceneInventoryRange} from './inventory';
import {scenarioEarliestStart} from './business-calendar';
import {DAY_MS} from './pricing-types';
import type {MainCarSnapshot} from '../luxury-maincar/policy';
import {selectSceneOfferModels} from './model-scope';
import {sceneBookingPricing,sceneDailyRentCatalogPrice} from './pricing';
import {mainCarScenePricingRule} from '../luxury-maincar/segmented-policy';

interface SceneCatalogueOrder {
 main:MainCarSnapshot;
 sceneRef?:{id:string;version:number;contentHash:string};
 monthlyFeeAmount:number;
 serviceEndAt:Date;
}

const inventoryQuery=z.object({inventoryFromDate:z.iso.date().optional(),inventoryThroughDate:z.iso.date().optional()}).strict();

export function sceneCatalogItem(offer:any,scarce:boolean|null,admission:{enabled:boolean;templateReady:boolean;sourceReady:boolean;priceCurrent?:boolean;schedulingReady?:boolean;bookable?:boolean}={enabled:process.env.LUXURY_SCENE_TRANSACTIONS_ENABLED==='true',templateReady:false,sourceReady:false}){
 const {id,offerId,version,title,description,category,models,modelDefinitionIds,yearMin,yearMax,conditionStandard,specialRestrictions,monthlyFeeAmount}=offer;
 const blockers:{code:string;message:string}[]=[];
 if(!admission.sourceReady)blockers.push({code:'SCENE_OFFER_UNAVAILABLE',message:'车型产品或政策来源待核定'});
 if(admission.priceCurrent===false)blockers.push({code:'LUXURY_PRICING_NOT_CURRENT',message:'商品定价已停用或与车型不符，请核对所选版本'});
 if(!admission.enabled)blockers.push({code:'SCENE_TRANSACTIONS_DISABLED',message:'场景预约尚未开放'});
 if(scarce===null)blockers.push({code:'SCENE_SCHEDULING_REQUIRED',message:'请核对平台排期日历及该车型的定价类型'});
 else if(admission.schedulingReady===false)blockers.push({code:'SCENE_SCHEDULING_REQUIRED',message:'平台排期日历尚未覆盖预约提前量或查询日期'});
 if(!admission.templateReady)blockers.push({code:'SCENE_TEMPLATE_REQUIRED',message:'场景协议待核定'});
 if(!blockers.length&&admission.bookable===false)blockers.push({code:'SCENE_STOCK_UNAVAILABLE',message:'查询期间暂无满足预约提前量且可连续用车3天的车辆'});
 return {id,sceneOfferVersionId:id,offerId,version,title,description,category,models,modelDefinitionIds,yearMin,yearMax,conditionStandard,specialRestrictions,monthlyFeeAmount,sceneDailyRentFen:sceneDailyRentCatalogPrice(monthlyFeeAmount),leadTime:scarce===null?null:scarce?{days:7,unit:'CALENDAR_DAYS'}:{days:3,unit:'WORKING_DAYS'},availableActions:blockers.length?[]:['REQUEST_SCENE'],blockers};
}
async function catalogAdmission(tx:any,source:any,sceneRef?:SceneCatalogueOrder['sceneRef']){
 let templateReady=false;
 try{await readSceneTemplate(tx,source,sceneRef);templateReady=true;}catch(error){if(!(error instanceof HttpException&&error.getStatus()===409))throw error;}
 return {enabled:process.env.LUXURY_SCENE_TRANSACTIONS_ENABLED==='true',templateReady};
}
async function publishedCalendar(tx:any){
 const rows=await tx.legalDocument.findMany({where:{type:schedulingType,status:'PUBLISHED'},take:2});
 return rows.length===1?rows[0]:null;
}
function sceneCatalogSnapshot(row:any,allowed?:string[]){
 const published=catalogSnapshot(row);
 ensure(published,404,'NOT_FOUND','场景车型不存在');
 const snapshot=selectSceneOfferModels(allowed,published);
 ensure(snapshot,409,'SCENE_MODEL_NOT_ALLOWED','此场景车型不在本订单约定的可换用范围内');
 return snapshot;
}
async function catalogProjection(tx:any,row:any,snapshot:MainCarSnapshot,coverImageUrl:string|null,calendar:any,admission:{enabled:boolean;templateReady:boolean},range:ReturnType<typeof sceneInventoryRange>,order?:SceneCatalogueOrder){
 const offer={...snapshot,id:row.id};
 const sourceReady=await offerSourcesReady(tx,row);
 const priceCurrent=await offerPriceIsCurrent(tx,row);
 let policy:ReturnType<typeof parseLiveSchedulingSource>|undefined;
 if(calendar){
  try{policy=parseLiveSchedulingSource(calendar,row.snapshot,order?.main??row.snapshot);}
  catch(error){if(!(error instanceof HttpException&&error.getStatus()===409))throw error;}
 }
 let booking:Parameters<typeof readSceneInventory>[3];
 if(policy){
  const first=new Date(policy.calendar.fromDate+'T00:00:00+08:00');
  const latestEnd=new Date(Math.min(+new Date(policy.calendar.throughDate+'T00:00:00+08:00')+DAY_MS,order?+order.serviceEndAt:Infinity));
  try{const lead=scenarioEarliestStart(new Date(),policy.scarce,policy.calendar);booking={earliest:new Date(Math.max(+lead,+first)),latestEnd};}
  catch(error){if(!(error instanceof RangeError)&&!(error instanceof Error&&error.message==='WORKING_CALENDAR_OUT_OF_RANGE'))throw error;}
 }
 const inventory=sourceReady&&priceCurrent?await readSceneInventory(tx,snapshot,range,booking):projectSceneInventory(range,[],[]);
 const schedulingReady=!!booking&&booking.latestEnd>range.start&&booking.earliest<booking.latestEnd;
 return {...sceneCatalogItem(offer,policy?.scarce??null,{...admission,sourceReady,priceCurrent,schedulingReady,bookable:!!inventory.earliestBookableDate}),coverImageUrl,inventory,
  ...(order?{bookingPricing:sceneBookingPricing(order.monthlyFeeAmount,snapshot.monthlyFeeAmount,mainCarScenePricingRule(order.main))}:{})};
}
export async function listSceneCatalog(tx:any,query:unknown,order?:SceneCatalogueOrder){
 const {inventoryFromDate,inventoryThroughDate,...offerFilters}=offerQuery.extend(inventoryQuery.shape).parse(query);
 const range=sceneInventoryRange(new Date(),inventoryFromDate,inventoryThroughDate);
 const allowed=order?.main.sceneModelDefinitionIds;
 if(allowed?.length===0)return {page:offerFilters.page,pageSize:offerFilters.pageSize,total:0,items:[]};
 const include=allowed===undefined?undefined:(snapshot:MainCarSnapshot)=>{
  const selected=selectSceneOfferModels(allowed,snapshot);
  return !!selected&&(!offerFilters.modelDefinitionId||selected.modelDefinitionIds.includes(offerFilters.modelDefinitionId));
 };
 const {rows,...page}=await listCatalogRows(tx,offerFilters,false,include,'SCENE');
 const snapshots=rows.map(row=>sceneCatalogSnapshot(row,allowed));
 const [calendar,covers]=await Promise.all([publishedCalendar(tx),readOfferCoverImages(tx,snapshots)]);
 const items=[];
 for(const [index,row] of rows.entries())items.push(await catalogProjection(tx,row,snapshots[index],covers.get(row.id)??null,calendar,await catalogAdmission(tx,order?.main??row.snapshot,order?.sceneRef),range,order));
 return {...page,items};
}
export async function readSceneCatalog(tx:any,id:string,query:unknown={}){
 const {inventoryFromDate,inventoryThroughDate}=inventoryQuery.parse(query);
 const range=sceneInventoryRange(new Date(),inventoryFromDate,inventoryThroughDate);
 const row=await tx.mainCarOfferVersion.findFirst({where:{id,status:'PUBLISHED'}});
 ensure(row&&!await tx.mainCarOfferVersion.count({where:{offerId:row.offerId,status:'PUBLISHED',version:{gt:row.version}}}),404,'NOT_FOUND','场景车型不存在');
 const snapshot=sceneCatalogSnapshot(row);
 const [calendar,admission,covers]=await Promise.all([publishedCalendar(tx),catalogAdmission(tx,row.snapshot),readOfferCoverImages(tx,[snapshot])]);
 return catalogProjection(tx,row,snapshot,covers.get(row.id)??null,calendar,admission,range);
}
