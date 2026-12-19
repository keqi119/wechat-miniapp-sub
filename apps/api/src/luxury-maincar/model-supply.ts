import type {Prisma} from '@prisma/client';
import {z} from 'zod';
import {canonicalHash} from '../customers/types';
import type {MainCarSnapshot} from './policy';
import type {StaffActor} from '../auth/staff.types';
import {requireCurrentStaff} from '../auth/staff-session';
import {ensure} from '../common/errors';
import {shanghaiDay} from '../usage/rules';
import {customerInsuredVersions} from '../insurance/delivery-coverage';
import {readLuxuryAgreementSnapshot,readLuxuryReleaseAgreements} from '../partners/simple-agreements';
import {readSceneOccupancy} from '../luxury-scenarios/inventory';
import {publicationReadiness,type PublicationReview} from '../vehicles/publish-readiness';
import {mainCarVehicleFacts,type MainCarVehicleCriteria} from './policy';
import {policyDraft} from './types';

type Tx=Prisma.TransactionClient;
type Issue={code:string;message:string;target:string};
type Price={id:string;productId:string;modelDefinitionIds:string[];vehicleIds:string[];version:number};
type Window={startsAt:Date;endsAt:Date};
import {supplyLink,releaseStockAction} from './stock-link';
export {supplyLink} from './stock-link';
const id=z.string().trim().min(1).max(200).refine(s=>!s.includes('\0'));
const positive=z.string().regex(/^[1-9]\d{0,5}$/).transform(Number);
const input=z.object({
 startDate:z.string().regex(/^\d{4}-\d\d-\d\d$/).refine(d=>Number.isFinite(Date.parse(d))&&new Date(d).toISOString().slice(0,10)===d),
 offerVersionId:id.optional(),page:positive.optional(),pageSize:positive.refine(v=>v<=20).optional(),
}).strict();

// Populated only during a single checkout selection. Raw policy references
// never go into inventory DTOs or into the public vehicle snapshot.
export type CoverageProof=Map<string,string[]>;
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

async function preflightOwners(tx:Tx,ids:string[],window:Window){
 const grants=await readLuxuryReleaseAgreements(tx,ids,window.startsAt,window.endsAt);
 const ownerIds=[...new Set([...grants.values()].map(row=>row.ownerId))];
 const people=ownerIds.length?await tx.vehicleOwner.findMany({where:{id:{in:ownerIds}},select:{id:true,name:true}}):[];
 const byId=new Map(people.map(person=>[person.id,person]));
 return new Map([...grants].map(([vehicleId,row])=>[vehicleId,byId.get(row.ownerId)]));
}

async function currentOwner(tx:Tx,vehicleId:string,window:Window){
 const grant=await readLuxuryAgreementSnapshot(tx,vehicleId,window);
 return grant?tx.vehicleOwner.findUnique({where:{id:grant.ownerId},select:{name:true}}):null;
}

export async function inspectModelCar(tx:Tx,car:StockCar,criteria:MainCarVehicleCriteria,window:Window,occupied:boolean,now:Date,review?:PublicationReview){
 return inspectCar(tx,car,criteria,window,occupied,now,review);
}

async function inspectCar(tx:Tx,car:StockCar,criteria:MainCarVehicleCriteria,window:Window,occupied:boolean,now:Date,
 review?:PublicationReview,owners?:ReadonlyMap<string,{name:string}|undefined>,proof?:CoverageProof){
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
 const [ready,insured,owner]=await Promise.all([
  review?review.preflight(tx,car.id,now):publicationReadiness(tx,car.id,undefined,now),
  customerInsuredVersions(tx,car.id,window.startsAt,window.endsAt),
  owners?owners.get(car.id):currentOwner(tx,car.id,window),
 ]);
 for(const check of ready.checks){
  if(!check.required||check.passed||['PRODUCT','CONDITION'].includes(check.key))continue;
  issue(check.key,check.messages.join('、')||check.label,check.targetView);
 }
 if(!insured)issue('INSURANCE','保险或披露材料未覆盖所选期间','insurance');
 else proof?.set(car.id,insured);
 if(!owner?.name)issue('AUTHORITY','合作授权未覆盖所选期间','documents');
 return {blockers,ownerName:owner?.name??null};
}

/** Used for first-use selections and for rebooking a never-delivered order.
 * A future appointment or a coverage gap can invalidate an otherwise free VIN.
 * Signed rebookings use the frozen model and lessor, never the latest list price. */
export async function inspectCheckoutStock(tx:Tx,checkout:{id:string;vehicleId:string;requestedStartDate:string;expiresAt:Date},snapshot:MainCarSnapshot){
 const car=await tx.vehicle.findUnique({where:{id:checkout.vehicleId},select:fields});
 const hold=await tx.vehicleHold.findUnique({where:{checkoutId:checkout.id}});
 if(!car||car.virtualAcceptanceScopeId||car.status!=='PUBLISHED'||!hold||hold.kind!=='MAINCAR_CHECKOUT'||hold.status!=='HELD'
  ||car.holdId!==hold.id||hold.vehicleId!==car.id||!hold.expiresAt||+hold.expiresAt!==+checkout.expiresAt||+hold.expiresAt<=Date.now()){
  return {available:false,issues:['该订单的实车预留已变化或到期']};
 }
 const window=supplyWindow(checkout.requestedStartDate);
 const use=await readSceneOccupancy(tx,[car.id],window.startsAt,window.endsAt,[hold.id]);
 const busy=use.some(slot=>slot.start<window.endsAt&&slot.end>window.startsAt&&slot.holdId!==hold.id);
 // Only ignore this checkout's verified hold. All other stock, document and policy gates apply.
 const {blockers,ownerName}=await inspectModelCar(tx,{...car,holdId:null},snapshot,window,busy,new Date());
 const issues=blockers.map(b=>b.message);
 if(checkout.requestedStartDate<shanghaiDay(new Date()))issues.push('起租日已过，请核对交付安排');
 return {available:issues.length===0,issues,ownerName};
}
export async function initialDeliveryAvailable(tx:Tx,criteria:MainCarSnapshot,window:Window,onlyVehicle?:string,ownerId?:string){
 const cars=await tx.vehicle.findMany({where:{
  ...(onlyVehicle?{id:onlyVehicle}:ownerId?{}:{id:{in:criteria.vehicleIds}}),
  modelDefinitionId:{in:criteria.modelDefinitionIds},virtualAcceptanceScopeId:null,
  catalogPublished:true,status:'PUBLISHED',holdId:null,reservedOrderId:null,
  luxurySupply:{isNot:{excluded:true}},
 },select:fields});
 if(!cars.length)return false;
 const usage=await readSceneOccupancy(tx,cars.map(c=>c.id),window.startsAt,window.endsAt);
 const busy=new Set(usage.filter(row=>row.start<window.endsAt&&row.end>window.startsAt).map(row=>row.vehicleId));
 for(const car of cars){
  if(busy.has(car.id))continue;
  const review=await inspectModelCar(tx,car,criteria,window,false,new Date());
  if(review.blockers.length)continue;
  if(ownerId&&(await readLuxuryAgreementSnapshot(tx,car.id,window))?.ownerId!==ownerId)continue;
  return true;
 }
 return false;
}

async function inspectBatch(tx:Tx,cars:StockCar[],criteria:MainCarVehicleCriteria,price:Price,window:Window,now:Date,explicit?:boolean,review?:PublicationReview,proof?:CoverageProof){
 const ids=cars.map(row=>row.id);
 const [links,usage,owners]=await Promise.all([
  tx.vehicleListing.findMany({where:{vehicleId:{in:ids},productVersion:{productId:price.productId}},
   orderBy:{id:'asc'},select:{id:true,revision:true,vehicleId:true,productVersionId:true,visible:true,status:true,
    subscriptionPlan:{select:{active:true}},productVersion:{select:{version:true,status:true}}}}),
  ids.length?readSceneOccupancy(tx,ids,window.startsAt,window.endsAt):[],
  review&&ids.length>1?preflightOwners(tx,ids,window):undefined,
 ]);
 const occupied=new Set(usage.filter(row=>row.start<window.endsAt&&row.end>window.startsAt).map(row=>row.vehicleId));
 await review?.loadCandidates(ids);
 const items=[];
 for(const car of cars){
  const result=await inspectCar(tx,car,criteria,window,occupied.has(car.id),now,review,owners,proof);
  const sources=links.filter(row=>row.vehicleId===car.id);
  const link=supplyLink(price,sources);
  const associated=criteria.vehicleIds.includes(car.id);
  const releaseAction=explicit===undefined||!associated?undefined:
   car.catalogPublished?releaseStockAction(price,sources,explicit):'BLOCKED';
  const selectionHash=canonicalHash({id:car.id,vehicleRevision:car.revision,model:car.modelDefinitionId,
   stockRevision:car.luxurySupply?.revision??0,sources,owner:result.ownerName,window:[+window.startsAt,+window.endsAt]});
  if(link==='STOPPED'&&(!releaseAction||releaseAction==='BLOCKED'))result.blockers.push({code:'PLAN_STOPPED',message:'履约方案已停止或隐藏',target:'supply'});
  else if(releaseAction==='BLOCKED'&&car.catalogPublished)result.blockers.push({code:'PENDING_REVIEW',message:'已有待核对的履约关联',target:'supply'});
  items.push({vehicleId:car.id,title:car.title,plateNumber:car.plateNumber,year:car.modelDefinition?.modelYear??null,
   selectionHash,vehicleRevision:car.revision,shared:car.catalogPublished,excluded:car.luxurySupply?.excluded??false,
   associated,link,releaseAction,...result});
 }
 return items;
}

/** The published list documents release-time choices. MODEL is the only opt-in
 * that can use a different approved car on a subsequent request. No write on read. */
export async function readModelCandidates(tx:Tx,snapshot:MainCarSnapshot,startDay:string,vehicleId?:string,proof?:CoverageProof){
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
 const entries=await inspectBatch(tx,cars,snapshot,price,supplyWindow(startDay),new Date(),undefined,undefined,proof);
 return entries.filter(car=>!car.blockers.length&&car.link!=='DRAFT'&&car.link!=='STOPPED');
}

type MatchScope={modelDefinitionIds:string[];yearMin:number;yearMax:number;vehicleIds:string[];conditionLimits?:MainCarVehicleCriteria['conditionLimits']};

export async function checkSelectedStock(tx:Tx,price:Price,scope:MatchScope,now:Date,explicit:boolean,review?:PublicationReview){
 const modelIds=scope.modelDefinitionIds.filter(id=>price.modelDefinitionIds.includes(id));
 const [models,cars]=await Promise.all([
  tx.modelDefinition.findMany({where:{id:{in:modelIds}},select:{id:true,brand:true,name:true,modelYear:true}}),
  tx.vehicle.findMany({where:{id:{in:scope.vehicleIds},virtualAcceptanceScopeId:null},select:fields,orderBy:{id:'asc'}}),
 ]);
 // A checked selection is a closed set. Report ineligible cars; never drop or replace them.
 return inspectBatch(tx,cars,{...scope,models},price,supplyWindow(shanghaiDay(now)),now,explicit,review);
}

// Called inside the release transaction as well as its preview. Only an explicitly
// authorized model range can expand. Listings on hold or pending manual review
// must never be silently re-enabled while cloning an offer.
export async function matchModelStock(tx:Tx,price:Price,scope:MatchScope,now:Date,review?:PublicationReview){
 const ids=scope.modelDefinitionIds.filter(id=>price.modelDefinitionIds.includes(id));
 const [models,cars]=await Promise.all([
  tx.modelDefinition.findMany({where:{id:{in:ids}},select:{id:true,brand:true,name:true,modelYear:true}}),
  tx.vehicle.findMany({where:{virtualAcceptanceScopeId:null,modelDefinitionId:{in:ids}},select:fields,orderBy:{id:'asc'}}),
 ]);
 const items=await inspectBatch(tx,cars,{...scope,models},price,supplyWindow(shanghaiDay(now)),now,undefined,review);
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
  select:{id:true,productId:true,version:true,modelDefinitionIds:true,vehicleIds:true,configurationVersion:true,termMonthlyFees:true,termDepositAmounts:true,status:true}});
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
 const selectedDraft=offer?.status==='DRAFT'&&scope?.success&&scope.data.stockMode!=='MODEL'&&price.status==='PUBLISHED'&&
  price.configurationVersion===3&&!!price.termMonthlyFees&&!!price.termDepositAmounts;
 const items=(await inspectBatch(tx,cars,criteria,price,window,now,selectedDraft?true:undefined)).map(({selectionHash,...item})=>item);
 return {page,pageSize,total,items,productVersionId:price.id,offerVersionId:offer?.id??null,offerStatus:offer?.status??null,
  startDate,throughDate:shanghaiDay(new Date(+window.endsAt-1))};
}
