import type {Prisma} from '@prisma/client';
import {z} from 'zod';
import {canonicalHash} from '../customers/types';
import type {MainCarSnapshot} from './policy';
import type {StaffActor} from '../auth/staff.types';
import {requireCurrentStaff} from '../auth/staff-session';
import {ensure} from '../common/errors';
import {shanghaiDay} from '../usage/rules';
import {customerInsuredWindow} from '../insurance/delivery-coverage';
import {readLuxuryAgreementSnapshot} from '../partners/simple-agreements';
import {readSceneOccupancy} from '../luxury-scenarios/inventory';
import {publicationReadiness} from '../vehicles/publish-readiness';
import {mainCarVehicleFacts,type MainCarVehicleCriteria} from './policy';
import {policyDraft} from './types';

type Tx=Prisma.TransactionClient;
type Issue={code:string;message:string;target:string};
type Price={id:string;productId:string;modelDefinitionIds:string[];vehicleIds:string[];version:number};
type Window={startsAt:Date;endsAt:Date};
type Link={productVersionId:string;visible:boolean;status:string;subscriptionPlan:{active:boolean};productVersion:{version:number;status:string}};
const id=z.string().trim().min(1).max(200).refine(s=>!s.includes('\0'));
const positive=z.string().regex(/^[1-9]\d{0,5}$/).transform(Number);
const input=z.object({
 startDate:z.string().regex(/^\d{4}-\d\d-\d\d$/).refine(d=>Number.isFinite(Date.parse(d))&&new Date(d).toISOString().slice(0,10)===d),
 offerVersionId:id.optional(),page:positive.optional(),pageSize:positive.refine(v=>v<=20).optional(),
}).strict();

export function supplyLink(price:Price,links:Link[]){
 const exact=links.find(link=>link.productVersionId===price.id);
 const current=exact??links.filter(link=>link.productVersion.version<price.version).sort((a,b)=>b.productVersion.version-a.productVersion.version)[0];
 if(!current)return 'MISSING';
 if(!current.visible||current.status==='WITHDRAWN'||current.status==='REMOVED')return 'STOPPED';
 if(current.status==='DRAFT')return 'DRAFT';
 if(current.status!=='PUBLISHED'||!current.subscriptionPlan.active||current.productVersion.status!=='PUBLISHED')return 'STOPPED';
 return exact?'ACTIVE':'PREVIOUS';
}
export function supplyWindow(startDate:string){
 const startsAt=new Date(startDate+'T00:00:00+08:00');
 return {startsAt,endsAt:new Date(+startsAt+30*86400000)};
}
const fields={
 id:true,title:true,plateNumber:true,revision:true,status:true,vin:true,modelDefinitionId:true,virtualAcceptanceScopeId:true,
 catalogPublished:true,holdId:true,reservedOrderId:true,conditionAssessment:true,
 modelDefinition:{select:{id:true,name:true,brand:true,modelYear:true}},
 assignments:{where:{status:'ACTIVE'},select:{id:true},take:1},
 operationalRestrictions:{where:{status:'ACTIVE',scopes:{has:'ALLOCATION'}},select:{id:true},take:1},
 luxurySupply:{select:{excluded:true,revision:true}},
} as const;
type StockCar=Prisma.VehicleGetPayload<{select:typeof fields}>;

export async function inspectModelCar(tx:Tx,car:StockCar,criteria:MainCarVehicleCriteria,window:Window,occupied:boolean,now:Date){
 const blockers:Issue[]=[];
 function issue(code:string,message:string,target:string){blockers.push({code,message,target});}
 const {identity,assessed,withinLimits}=mainCarVehicleFacts(criteria,car,false);
 if(!identity)issue('MODEL','车型、年款或车架号不匹配','overview');
 if(!criteria.conditionLimits)issue('SCOPE','尚未核定商品车况要求','product');
 else if(!assessed||!withinLimits)issue('CONDITION',assessed?'车况超出商品范围':'待核验车况','inspection');
 if(!car.catalogPublished)issue('SHARED_OFF','共享车源未启用','supply');
 if(car.luxurySupply?.excluded)issue('EXCLUDED','已人工排除','supply');
 if(!['PUBLISHED','IN_USE','RESERVED'].includes(car.status))issue('INACTIVE','车辆尚未激活','overview');
 if(car.operationalRestrictions.length)issue('RESTRICTED','车辆限制调配','schedule');
 if(occupied||car.status==='IN_USE'||car.status==='RESERVED'||car.holdId||car.reservedOrderId||car.assignments.length)
  issue('OCCUPIED','有预约、占用或维修','schedule');
 const [ready,insured,agreement]=await Promise.all([
  publicationReadiness(tx,car.id,undefined,now),
  customerInsuredWindow(tx,car.id,window.startsAt,window.endsAt),
  readLuxuryAgreementSnapshot(tx,car.id,window),
 ]);
 for(const check of ready.checks){
  if(!check.required||check.passed||['PRODUCT','CONDITION'].includes(check.key))continue;
  issue(check.key,check.messages.join('、')||check.label,check.targetView);
 }
 if(!insured)issue('INSURANCE','保险或披露材料未覆盖所选期间','insurance');
 const owner=agreement?await tx.vehicleOwner.findUnique({where:{id:agreement.ownerId},select:{name:true}}):null;
 if(!owner?.name)issue('AUTHORITY','合作授权未覆盖所选期间','documents');
 return {blockers,ownerName:owner?.name??null};
}

async function inspectBatch(tx:Tx,cars:StockCar[],criteria:MainCarVehicleCriteria,price:Price,window:Window,now:Date){
 const ids=cars.map(row=>row.id);
 const [links,usage]=await Promise.all([
  tx.vehicleListing.findMany({where:{vehicleId:{in:ids},productVersion:{productId:price.productId}},
   orderBy:{id:'asc'},select:{id:true,revision:true,vehicleId:true,productVersionId:true,visible:true,status:true,
    subscriptionPlan:{select:{active:true}},productVersion:{select:{version:true,status:true}}}}),
  ids.length?readSceneOccupancy(tx,ids,window.startsAt,window.endsAt):[],
 ]);
 const occupied=new Set(usage.filter(row=>row.start<window.endsAt&&row.end>window.startsAt).map(row=>row.vehicleId));
 const items=[];
 for(const car of cars){
  const result=await inspectModelCar(tx,car,criteria,window,occupied.has(car.id),now);
  const sources=links.filter(row=>row.vehicleId===car.id);
  const link=supplyLink(price,sources);
  const selectionHash=canonicalHash({id:car.id,vehicleRevision:car.revision,model:car.modelDefinitionId,
   stockRevision:car.luxurySupply?.revision??0,sources,owner:result.ownerName,window:[+window.startsAt,+window.endsAt]});
  if(link==='STOPPED')result.blockers.push({code:'PLAN_STOPPED',message:'履约方案已停止或隐藏',target:'supply'});
  items.push({vehicleId:car.id,title:car.title,plateNumber:car.plateNumber,year:car.modelDefinition?.modelYear??null,
   selectionHash,vehicleRevision:car.revision,shared:car.catalogPublished,excluded:car.luxurySupply?.excluded??false,
   associated:criteria.vehicleIds.includes(car.id),link,...result});
 }
 return items;
}

/** The published list documents release-time choices. MODEL is the only opt-in
 * that can use a different approved car on a subsequent request. No write on read. */
export async function readModelCandidates(tx:Tx,snapshot:MainCarSnapshot,startDay:string,vehicleId?:string){
 ensure(snapshot.stockMode==='MODEL',409,'MAINCAR_MODEL_REQUIRED','该商品按原关联车辆履约');
 const price=await tx.productVersion.findFirst({where:{id:snapshot.productVersionId,status:'PUBLISHED',businessKind:'LUXURY_MAINCAR'},
  select:{id:true,productId:true,modelDefinitionIds:true,vehicleIds:true,version:true}});
 if(!price)return [];
 const ids=snapshot.modelDefinitionIds.filter(id=>price.modelDefinitionIds.includes(id));
 const cars=await tx.vehicle.findMany({where:{virtualAcceptanceScopeId:null,...(vehicleId?{id:vehicleId}:{}),
   modelDefinitionId:{in:ids},catalogPublished:true,status:'PUBLISHED',holdId:null,reservedOrderId:null,
   luxurySupply:{isNot:{excluded:true}}},
   orderBy:{id:'asc'},select:fields});
 if(!cars.length)return [];
 const entries=await inspectBatch(tx,cars,snapshot,price,supplyWindow(startDay),new Date());
 return entries.filter(car=>!car.blockers.length&&car.link!=='DRAFT'&&car.link!=='STOPPED');
}

type MatchScope={modelDefinitionIds:string[];yearMin:number;yearMax:number;vehicleIds:string[];conditionLimits?:MainCarVehicleCriteria['conditionLimits']};

// Called inside the release transaction as well as its preview. Only an explicitly
// authorized model range can expand. Listings on hold or pending manual review
// must never be silently re-enabled while cloning an offer.
export async function matchModelStock(tx:Tx,price:Price,scope:MatchScope,now:Date){
 const ids=scope.modelDefinitionIds.filter(id=>price.modelDefinitionIds.includes(id));
 const [models,cars]=await Promise.all([
  tx.modelDefinition.findMany({where:{id:{in:ids}},select:{id:true,brand:true,name:true,modelYear:true}}),
  tx.vehicle.findMany({where:{virtualAcceptanceScopeId:null,modelDefinitionId:{in:ids}},select:fields,orderBy:{id:'asc'}}),
 ]);
 const items=await inspectBatch(tx,cars,{...scope,models},price,supplyWindow(shanghaiDay(now)),now);
 const skipped=[];
 const vehicleIds:string[]=[];
 for(const car of items){
  if(car.link==='DRAFT'&&!car.associated)
   car.blockers.push({code:'PENDING_REVIEW',message:'未确认的履约草稿，需人工核对',target:'supply'});
  if(car.blockers.length){
   skipped.push({id:car.vehicleId,title:car.title,plateNumber:car.plateNumber,
    blockers:car.blockers.map(({code,message})=>({code,message}))});
  }else vehicleIds.push(car.vehicleId);
 }
 ensure(vehicleIds.length<=100,409,'MAINCAR_VEHICLE_LIMIT','符合条件的车辆超过本版可登记数量，请核对履约范围');
 return {vehicleIds,skipped};
}

// Sharing permission and model membership are independent. A read must never open
// either the vehicle switch or a customer product or create a per-car plan.
export async function reviewModelStock(tx:Tx,actor:StaffActor,productVersionId:string,raw:unknown,now=new Date()){
 for(const p of ['luxury','products','goods','vehicles'])await requireCurrentStaff(tx,actor,p,false);
 ensure(['ADMIN','OPERATIONS'].includes(actor.role),403,'FORBIDDEN','仅管理员和运营人员可核对豪车履约车源');
 const {startDate,page=1,pageSize=20,offerVersionId}=input.parse(raw);
 ensure(startDate>=shanghaiDay(now)&&startDate<='9998-12-31',400,'INVALID_START_DATE','请选择今天或之后的日期');
 const price=await tx.productVersion.findFirst({where:{id:id.parse(productVersionId),businessKind:'LUXURY_MAINCAR'},
  select:{id:true,productId:true,version:true,modelDefinitionIds:true,vehicleIds:true}});
 ensure(price,404,'NOT_FOUND','定价不存在');
 const offer=await tx.mainCarOfferVersion.findFirst({
  where:{productVersionId:price.id,...(offerVersionId?{id:offerVersionId}:{}),status:{in:['DRAFT','PUBLISHED']}},
  orderBy:[{createdAt:'desc'},{version:'desc'},{id:'desc'}],
  select:{id:true,modelDefinitionIds:true,yearMin:true,yearMax:true,policyDraft:true,vehicleIds:true,status:true},
 });
 ensure(!offerVersionId||offer,409,'REVISION_CONFLICT','商品与定价版本不匹配，请刷新');
 const modelIds=price.modelDefinitionIds;
 const where:Prisma.VehicleWhereInput={virtualAcceptanceScopeId:null,
  OR:[{modelDefinitionId:{in:modelIds}},{id:{in:price.vehicleIds}}]};
 const [total,cars,models]=await Promise.all([
  tx.vehicle.count({where}),
  tx.vehicle.findMany({where,orderBy:{id:'asc'},skip:(page-1)*pageSize,take:pageSize,select:fields}),
  tx.modelDefinition.findMany({where:{id:{in:modelIds.filter(modelId=>!offer||offer.modelDefinitionIds.includes(modelId))}},
   select:{id:true,brand:true,name:true,modelYear:true}}),
 ]);
 const scope=offer?policyDraft.safeParse(offer.policyDraft):null;
 const criteria={models,yearMin:offer?.yearMin??1900,yearMax:offer?.yearMax??9999,vehicleIds:offer?.vehicleIds??[],
  conditionLimits:scope?.success?scope.data.conditionLimits:undefined};
 const window=supplyWindow(startDate);
 const items=(await inspectBatch(tx,cars,criteria,price,window,now)).map(({selectionHash,...item})=>item);
 return {page,pageSize,total,items,productVersionId:price.id,offerVersionId:offer?.id??null,offerStatus:offer?.status??null,
  startDate,throughDate:shanghaiDay(new Date(+window.endsAt-1))};
}
