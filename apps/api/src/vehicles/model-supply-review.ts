import {HttpException} from '@nestjs/common';
import type {Prisma} from '@prisma/client';
import {z} from 'zod';
import {canonicalHash} from '../customers/types';
import {productVersionInclude} from '../products/types';
import {isCurrentPublishedLuxuryPricingVersion} from '../products/model-pricing';
import {requireMainCarProductSnapshot} from '../luxury-maincar/product-source';
import {supplyLink} from '../luxury-maincar/stock-link';
import {drawSalesVersions} from '../luxury-blindbox/sales-version';
import {readPublishedBlindBoxPackage} from '../luxury-blindbox/package-service';
import {readSceneOccupancy} from '../luxury-scenarios/inventory';
import {readLuxuryAgreementSnapshot} from '../partners/simple-agreements';
import {inspectCustomerCoverage} from '../insurance/delivery-coverage';
import type {PublicationReadiness} from './publish-readiness';
import {ensure} from '../common/errors';

type Tx=Prisma.TransactionClient;
type Source={line:'MAINCAR'|'DRAW';label:string;version:number;versionId:string;digest:string};
type Identity={id:string;modelDefinitionId:string;year:number};

function unavailable(e:unknown){
 return e instanceof z.ZodError||e instanceof HttpException&&e.getStatus()===409;
}

// The authorization belongs to the car, never to a new retail offer. A matching
// enabled price may precede the first offer. Assignment rechecks its actual terms.
export async function readSharedModels(tx:Tx,car:Identity):Promise<Source[]>{
 const model=await tx.modelDefinition.findFirst({where:{id:car.modelDefinitionId,modelYear:car.year}});
 if(!model)return [];
 const [prices,links,packages]=await Promise.all([
  tx.productVersion.findMany({
   where:{status:'PUBLISHED',businessKind:'LUXURY_MAINCAR',modelDefinitionIds:{has:model.id},publishedAt:{lte:new Date()}},
   include:{...productVersionInclude,product:{select:{luxuryPricingModelId:true}}},
   orderBy:[{productId:'asc'},{version:'desc'},{id:'asc'}],
  }),
  tx.vehicleListing.findMany({where:{vehicleId:car.id,productVersion:{businessKind:'LUXURY_MAINCAR'}},orderBy:{id:'asc'},
   select:{id:true,revision:true,productVersionId:true,visible:true,status:true,subscriptionPlan:{select:{active:true}},
    productVersion:{select:{productId:true,version:true,status:true}}}}),
  drawSalesVersions(tx),
 ]);
 const result:Source[]=[],seen=new Set<string>();
 for(const price of prices){
  if(seen.has(price.productId)||!price.product.luxuryPricingModelId)continue;
  if(!await isCurrentPublishedLuxuryPricingVersion(tx,price))continue;
  seen.add(price.productId);
  const family=links.filter(row=>row.productVersion.productId===price.productId);
  const link=supplyLink(price,family);
  if(link==='STOPPED'||link==='DRAFT')continue;
  try{
   const source=requireMainCarProductSnapshot(price);
   result.push({line:'MAINCAR',versionId:price.id,label:price.name,version:price.version,digest:canonicalHash({source,family})});
  }catch(e){if(!unavailable(e))throw e;}
 }
 for(const pkg of packages){
  try{
   const source=await readPublishedBlindBoxPackage(tx,pkg.id);
   if([...source.poolMappings,...source.designatedScope].some(row=>row.modelId===model.id&&row.year===car.year))
    result.push({line:'DRAW',label:source.name,version:source.version,versionId:pkg.id,digest:source.snapshotHash});
  }catch(e){if(!unavailable(e))throw e;}
 }
 return result;
}

export async function reviewSharedSupply(tx:Tx,ready:PublicationReadiness){
 const id=ready.vehicleId;
 const car=await tx.vehicle.findFirst({where:{id,virtualAcceptanceScopeId:null},select:{
  revision:true,vin:true,status:true,reservedOrderId:true,holdId:true,modelDefinition:{select:{id:true,modelYear:true}},
  conditionAssessment:{select:{revision:true}},coverFileId:true,mediaFileIds:true,
  assignments:{where:{status:'ACTIVE'},select:{id:true},orderBy:{id:'asc'}},
  operationalRestrictions:{where:{status:'ACTIVE',scopes:{has:'ALLOCATION'}},select:{id:true},orderBy:{id:'asc'}},
  luxurySupply:{select:{excluded:true,revision:true}},
 }});
 ensure(car,404,'NOT_FOUND','未找到可核对的实车');
 ensure(ready.vehicleRevision===car.revision,409,'REVISION_CONFLICT','车辆资料已变化，请重新核对');
 const blockers=ready.checks.filter(c=>c.required&&!c.passed&&c.key!=='PRODUCT').flatMap(c=>c.messages.length?c.messages:[c.label]);
 if(car.status!=='PUBLISHED')blockers.push('请先激活车辆');
 if(!/^[A-HJ-NPR-Z0-9]{17}$/.test(car.vin||''))blockers.push('请先核对车架号');
 if(car.luxurySupply?.excluded)blockers.push('已人工排除，请先核对排除原因');
 if(car.operationalRestrictions.length)blockers.push('车辆限制调配');
 const instant=new Date(),end=new Date(+instant+1);
 const model=car.modelDefinition;
 const [matched,occupancy,agreement,insurance]=await Promise.all([
  model?.modelYear?readSharedModels(tx,{id,modelDefinitionId:model.id,year:model.modelYear}):[],
  readSceneOccupancy(tx,[id],instant,end),
  readLuxuryAgreementSnapshot(tx,id,{startsAt:instant,endsAt:end}),
  inspectCustomerCoverage(tx,id,instant,end,instant),
 ]);
 if(!matched.length)blockers.push('未匹配可供车的主驾定价或抽卡套餐，请核对车型年款、产品版本及停供设置');
 const overlap=occupancy.filter(x=>x.start<end&&x.end>instant);
 if(car.reservedOrderId||car.holdId||car.assignments.length||overlap.some(x=>!x.maintenance))blockers.push('车辆正被占用或预留');
 if(overlap.some(x=>x.maintenance))blockers.push('车辆有维修或保养安排');
 // Sharing tests the instant only. A first-month start separately checks 720 h.
 for(const issue of insurance.issues)blockers.push(issue.message.split('，')[0]);
 const owner=agreement?await tx.vehicleOwner.findUnique({where:{id:agreement.ownerId},select:{name:true}}):null;
 if(!owner?.name)blockers.push('未确认有效的合作及供车授权');
 const hash=canonicalHash({id,car,day:ready.publicationDate,matched,insurance:insurance.policyVersionIds,agreement,owner,blockers});
 return {allowed:!blockers.length,hash,blockers,sources:matched.map(({line,label,version})=>({line,label,version}))};
}
