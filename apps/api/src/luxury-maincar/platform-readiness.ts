import {HttpException} from '@nestjs/common';
import {ZodError} from 'zod';
import {checkOfferSources} from './offers';
import {mainCarBody,mainCarTemplateType,mainCarTemplateFor} from './contracts';
import {readSceneTemplate,sceneTemplateFor} from '../luxury-scenarios/scene-template';
import {parseLiveSchedulingSource,schedulingType} from '../luxury-scenarios/scheduling-policy';

type Blocker={code:string;message:string};
function businessBlocker(error:unknown):Blocker{
 if(error instanceof ZodError)return {code:'MAINCAR_SOURCE_INVALID',message:'已发布车型商品或政策来源无效，请核对版本'};
 if(!(error instanceof HttpException)||![400,403,404,409].includes(error.getStatus()))throw error;
 const e=(error.getResponse() as {error:Blocker}).error;return {code:e.code,message:e.message};
}
/** Global configuration only. Actual order, stock, identity, money and signing checks remain mandatory. */
export async function readLuxuryPlatformReadiness(tx:any,flags={maincarEnabled:process.env.LUXURY_MAINCAR_TRANSACTIONS_ENABLED==='true',sceneEnabled:process.env.LUXURY_SCENE_TRANSACTIONS_ENABLED==='true'}){
 const rows=await tx.mainCarOfferVersion.findMany({where:{status:'PUBLISHED'},orderBy:[{offerId:'asc'},{version:'desc'}]}),seen=new Set<string>();
 const offers:{id:string;ready:boolean;blockers:Blocker[]}[]=[];
 for(const row of rows){
  if(seen.has(row.offerId))continue;seen.add(row.offerId);
  try{await checkOfferSources(tx,row,true);offers.push({id:row.id,ready:true,blockers:[]});}
  catch(error){offers.push({id:row.id,ready:false,blockers:[businessBlocker(error)]});}
 }
 const usable=offers.filter(o=>o.ready),catalogBlockers:Blocker[]=usable.length?[]:[{code:'MAINCAR_OFFER_REQUIRED',message:'尚无来源有效的已发布车型商品'}];
 const maincarBlockers=[...catalogBlockers],sceneBlockers=[...catalogBlockers];
 if(!flags.maincarEnabled)maincarBlockers.push({code:'MAINCAR_TRANSACTIONS_DISABLED',message:'主驾新交易尚未开放'});
 if(!flags.sceneEnabled)sceneBlockers.push({code:'SCENE_TRANSACTIONS_DISABLED',message:'新场景预约尚未开放'});
 try{const types=new Set(usable.map(o=>mainCarTemplateFor(rows.find((r:any)=>r.id===o.id)?.snapshot)));if(!types.size)types.add(mainCarTemplateType);for(const type of types)mainCarBody(await tx.legalDocument.findFirst({where:{type,status:'PUBLISHED'},orderBy:{version:'desc'}}));}
 catch(error){maincarBlockers.push(businessBlocker(error));}
 try{const sources=new Map(usable.map(o=>{const snapshot=rows.find((r:any)=>r.id===o.id)?.snapshot;return [sceneTemplateFor(snapshot),snapshot];}));if(!sources.size)sources.set(sceneTemplateFor(),undefined);for(const snapshot of sources.values())await readSceneTemplate(tx,snapshot);}catch(error){sceneBlockers.push(businessBlocker(error));}
 const calendars=await tx.legalDocument.findMany({where:{type:schedulingType,status:'PUBLISHED'},take:2});
 const sceneOffers=usable.map(o=>{
  if(calendars.length!==1)return {...o,ready:false,blockers:[{code:'SCENE_SCHEDULING_REQUIRED',message:'场景预约日历与稀缺车型规则待核定'}]};
  try{parseLiveSchedulingSource(calendars[0],rows.find((r:any)=>r.id===o.id).snapshot);return o;}catch(error){return {...o,ready:false,blockers:[businessBlocker(error)]};}
 });
 if(!sceneOffers.some(o=>o.ready))sceneBlockers.push({code:'SCENE_SCHEDULING_REQUIRED',message:'尚无已核定预约排期的有效场景车型'});
 return {scope:'GLOBAL_CONFIGURATION' as const,orderVerificationRequired:true as const,existingFulfillmentAffected:false as const,
  documentDraftGroups:{maincar:true,maincarR7:true,maincarR8:true,orderNotice:true,notice:true,maincarNotice:true},
  catalog:{ready:catalogBlockers.length===0,blockers:catalogBlockers,publishedVersions:offers.length,usableVersions:usable.length,offers},
  maincarTransactions:{enabled:flags.maincarEnabled,ready:maincarBlockers.length===0,blockers:maincarBlockers},
  scenarioTransactions:{enabled:flags.sceneEnabled,ready:sceneBlockers.length===0,blockers:sceneBlockers,offers:sceneOffers},
 };
}
