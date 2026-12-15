import type {Prisma} from '@prisma/client';
import {z} from 'zod';
import type {StaffActor} from '../auth/staff.types';
import {requireCurrentStaff} from '../auth/staff-session';
import {allowed} from '../auth/role-policy';
import {audit,hash} from '../common/data';
import {ensure} from '../common/errors';
import {canonicalHash} from '../customers/types';
import {archiveCommand} from '../offline-documents/command';
import {matchModelStock} from './model-supply';
import {GoodsService} from '../goods/service';
import {ProductService} from '../products/service';
import {productVersionInclude} from '../products/types';
import {versionSnapshot} from '../products/snapshot';
import {catalogHeads} from './catalog-settings';
import {checkMainCarPublication} from './publish-checks';
import {createMainCarDraft,publishMainCarOffer} from './offers';
import {commandInput,policyDraft} from './types';
import {luxuryCommercialRevision} from './segmented-policy';

type Tx=Prisma.TransactionClient;
const previewInput=z.object({stockMode:z.enum(['MODEL','SELECTED']).optional()}).strict();
const submit=commandInput.extend({...previewInput.shape,planHash:z.string().regex(/^[a-f0-9]{64}$/)}).strict();
const permissions=['luxury','products','goods'];
async function authorize(tx:Tx,actor:StaffActor,write:boolean){
 for(const permission of permissions)await requireCurrentStaff(tx,actor,permission,write);
}

type Slot={status:string;visible:boolean;subscriptionPlan:{active:boolean};productVersion:{status:string}};
function stockAction(target:Slot|undefined,prior:Slot|undefined,explicit:boolean){
 // A draft on the target IS an explicit selection. Never reactivate a listing
 // that was hidden, withdrawn or removed. Do not turn on the shared VIN switch.
 if(target){
  if(!target.visible)return 'BLOCKED';
  if(target.status==='DRAFT'&&!target.subscriptionPlan.active)return 'PUBLISH';
  if(target.status==='PUBLISHED'&&target.subscriptionPlan.active)return 'KEEP';
  return 'BLOCKED';
 }
 if(prior&&(!prior.visible||prior.status!=='PUBLISHED'))return 'BLOCKED';
 if(prior?.subscriptionPlan.active&&prior.productVersion.status==='PUBLISHED')return 'CREATE';
 // A suspended price can leave an inactive legacy plan. Only an express choice
 // on the new offer draft may authorize a new link. The old one stays untouched.
 if(explicit&&(!prior||prior.productVersion.status==='SUSPENDED'))return 'CREATE';
 return 'BLOCKED';
}

async function prepare(tx:Tx,actor:StaffActor,id:string,mode?:'MODEL'|'SELECTED'){
 const now=new Date();
 const price=await tx.productVersion.findUnique({where:{id},include:productVersionInclude});
 ensure(price?.businessKind==='LUXURY_MAINCAR',404,'NOT_FOUND','主驾定价不存在');
 ensure(price.configurationVersion===3&&price.termMonthlyFees&&price.termDepositAmounts&&typeof price.scarceVehicle==='boolean'&&
  ['PUBLISHED','DRAFT'].includes(price.status),409,'MAINCAR_RELEASE_PRICE','请核对启用状态、三档月费与保证金');
 const {productId}=price;
 const [newer,offers,setting]=await Promise.all([
  tx.productVersion.count({where:{productId,version:{gt:price.version}}}),
  tx.mainCarOfferVersion.findMany({where:{productVersion:{productId},status:{in:['PUBLISHED','DRAFT']}},
   include:{productVersion:{select:{productId:true}}},orderBy:[{publishedAt:'desc'},{createdAt:'desc'},{id:'desc'}]}),
  tx.luxuryCatalogSetting.findUnique({where:{line_subjectId:{line:'MAINCAR',subjectId:productId}}}),
 ]);
 ensure(!newer,409,'REVISION_CONFLICT','已有更新的定价，请刷新后重新预览');
 const current=catalogHeads(offers.filter(row=>row.status==='PUBLISHED'))[0];
 const drafts=offers.filter(row=>row.status==='DRAFT'&&!offers.some(other=>other.offerId===row.offerId&&other.version>row.version));
 ensure(drafts.length<=1,409,'MAINCAR_RELEASE_AMBIGUOUS','存在多个商品草稿，请在履约与换用中核对要发布的版本');
 const base=drafts[0]??current;
 ensure(base,409,'MAINCAR_RELEASE_SOURCE','尚未设置履约与换用，请先配置主驾商品');
 const previous=base.status==='DRAFT'&&base.productVersionId===id;
 ensure(previous||base.productVersionId!==id,409,'REVISION_CONFLICT','该版定价和商品已发布，请刷新后核对');
 const {title,description,category,modelDefinitionIds,yearMin,yearMax,conditionStandard}=base;
 const {stockMode:sourceMode,...terms}=policyDraft.parse(base.policyDraft);
 const stockMode=mode??sourceMode??'SELECTED';
 const matched=stockMode==='MODEL';
 if(matched)await requireCurrentStaff(tx,actor,'vehicles',false);
 const {vehicleIds,skipped}=matched?await matchModelStock(tx,price,{
  modelDefinitionIds,yearMin,yearMax,conditionLimits:terms.conditionLimits,vehicleIds:base.vehicleIds,
 },now):{vehicleIds:base.vehicleIds,skipped:[]};
 const rules={...terms,...(matched?{stockMode:'MODEL' as const}:{})};
 // Never overwrite a reviewed draft or a signed source with an expanded VIN list.
 const append=!previous||matched||!!sourceMode;
 const projected={title,description,category,modelDefinitionIds,yearMin,yearMax,conditionStandard,vehicleIds,productVersionId:id,
  policyDraft:previous?rules:{...rules,scarce:price.scarceVehicle,commercialRevision:luxuryCommercialRevision}};
 const ids=[...vehicleIds].sort();
 const [vehicles,listings]=await Promise.all([
  tx.vehicle.findMany({where:{id:{in:ids}},select:{id:true,title:true,plateNumber:true,revision:true,catalogPublished:true,status:true,modelDefinitionId:true},orderBy:{id:'asc'}}),
  tx.vehicleListing.findMany({where:{vehicleId:{in:ids},productVersion:{productId}},orderBy:{id:'asc'},
   select:{id:true,vehicleId:true,status:true,productVersionId:true,revision:true,visible:true,
    subscriptionPlan:{select:{active:true,id:true}},productVersion:{select:{version:true,status:true}}}}),
 ]);
 const pending=new Set<string>();
 const links=ids.map(vehicleId=>{
  const vehicle=vehicles.find(v=>v.id===vehicleId);
  const matches=listings.filter(row=>row.vehicleId===vehicleId);
  const target=matches.find(row=>row.productVersionId===id);
  const prior=matches.find(row=>row.productVersionId===current?.productVersionId)
   ??matches.filter(row=>row.productVersionId!==id).sort((a,b)=>b.productVersion.version-a.productVersion.version)[0];
  const action=vehicle?.catalogPublished?stockAction(target,prior,previous||matched):'BLOCKED';
  if(action!=='KEEP')pending.add(vehicleId);
  return {id:vehicleId,title:vehicle?.title,plateNumber:vehicle?.plateNumber,action,slot:target};
 });
 const candidate={...base,...projected,status:'DRAFT',version:append?base.version+1:base.version};
 const checks=await checkMainCarPublication(tx,actor,candidate,now,{price,pending});
 const blockers=checks.sourceBlockers;
 if(!checks.latest)blockers.push({code:'REVISION_CONFLICT',message:'请先核对最新商品版本'});
 if(!modelDefinitionIds.every(model=>price.modelDefinitionIds.includes(model)))
  blockers.push({code:'MAINCAR_MODEL_REQUIRED',message:'商品约定车型年款与本次定价不一致'});
 const items=links.map(({slot,...link})=>{
  const reasons=checks.vehicles.find(v=>v.id===link.id)?.blockers??[];
  if(link.action==='BLOCKED'&&!reasons.some(item=>item.code==='MAINCAR_STOCK_DISABLED'))
   reasons.push({code:'MAINCAR_STOCK_EXCLUDED',message:'该车未参与履约或方案已停用，请在履约与换用核对'});
  return {...link,blockers:reasons};
 });
 const sceneIds=projected.policyDraft.sceneModelDefinitionIds??[];
 const documentIds=[projected.policyDraft.monthlyPolicyDocumentId,projected.policyDraft.scenePolicyDocumentId].filter((value):value is string=>!!value);
 const [scenes,policies]=await Promise.all([
  tx.modelDefinition.findMany({where:{id:{in:sceneIds}},select:{id:true,brand:true,name:true,modelYear:true},orderBy:{id:'asc'}}),
  tx.legalDocument.findMany({where:{id:{in:documentIds}},select:{id:true,title:true,version:true,content:true},orderBy:{id:'asc'}}),
 ]);
 const view={productId,productVersionId:id,priceVersion:price.version,priceStatus:price.status,revision:price.revision,
  baseId:base.id,baseVersion:base.version,baseStatus:base.status,append,title,stockMode,skipped,visible:setting?.visible??true,
  currentId:current?.id??null,termMonthlyFees:price.termMonthlyFees,termDepositAmounts:price.termDepositAmounts,
  allowedModels:projected.policyDraft.sceneModelDefinitionIds?.length??null,
  sceneModels:scenes.map(row=>[row.brand,row.name,row.modelYear+' 款'].join(' ')),
  documents:policies.map(row=>row.title+' · 第 '+row.version+' 版'),conditionStandard,specialRestrictions:projected.policyDraft.specialRestrictions,
  blockers,vehicles:items,canPublish:permissions.every(name=>allowed(actor.role,name,true))&&
   !blockers.length&&items.length>0&&items.every(row=>!row.blockers.length)};
 const planHash=canonicalHash({view,projected,source:versionSnapshot(price),baseRevision:base.revision,
  settingsRevision:setting?.revision??0,vehicles,listings,policies:policies.map(row=>hash(row))});
 return {preview:{...view,planHash},base,links,projected};
}

export async function previewMainCarRelease(tx:Tx,actor:StaffActor,id:string,raw:unknown={}){
 await authorize(tx,actor,false);
 return (await prepare(tx,actor,id,previewInput.parse(raw).stockMode)).preview;
}

/** The caller supplies one serializable transaction for the entire change, including the receipt. */
export async function releaseMainCar(tx:Tx,actor:StaffActor,id:string,raw:unknown){
 const input=submit.parse(raw);
 await authorize(tx,actor,true);
 await tx.$queryRaw`SELECT id FROM "ProductVersion" WHERE id=${id} FOR UPDATE`;
 return archiveCommand(tx,actor,'maincar-release:'+id,'RELEASE',input,async()=>{
  const {preview,base,links,projected}=await prepare(tx,actor,id,input.stockMode);
  ensure(input.revision===preview.revision&&input.planHash===preview.planHash,409,'REVISION_CONFLICT','定价、商品或车源状态已变化，请重新预览');
  ensure(preview.canPublish,409,'MAINCAR_RELEASE_BLOCKED','尚有项目阻止发布，请先核对车源和文书');
  const key=(step:string,item='')=>hash(['maincar-release',actor.id,id,input.idempotencyKey,step,item]);
  if(preview.priceStatus==='DRAFT'){
   await new ProductService().publish(tx,actor,preview.productId,{versionId:id,revision:input.revision,idempotencyKey:key('price')});
  }
  const goods=new GoodsService();
  for(const link of links){
   if(link.action==='KEEP')continue;
   const slot=link.action==='CREATE'?await goods.create(tx,actor,{
    vehicleId:link.id,productVersionId:id,visible:true,recommended:false,sortOrder:0,revision:0,idempotencyKey:key('create',link.id),
   }):link.slot;
   ensure(slot?.id,409,'REVISION_CONFLICT','请重新核对车辆方案');
   await goods.publish(tx,actor,slot.id,{revision:slot.revision,idempotencyKey:key('activate',link.id)});
  }
  const offer=preview.append?await createMainCarDraft(tx,actor,{
   ...projected,previousVersionId:base.id,revision:base.revision,idempotencyKey:key('draft'),
  },preview.stockMode==='MODEL'):base;
  const result=await publishMainCarOffer(tx,actor,{offerVersionId:offer.id,revision:offer.revision,idempotencyKey:key('offer')});
  const receipt={id:result.id,productId:preview.productId,productVersionId:id,version:result.version,
   visible:preview.visible,stockCount:links.length,stockMode:preview.stockMode,planHash:input.planHash};
  await audit(tx,actor.id,'RELEASE','maincar-release',result.id,receipt);
  return receipt;
 });
}
