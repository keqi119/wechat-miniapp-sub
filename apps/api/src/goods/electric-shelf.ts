import {z} from 'zod';
import {ownerVehicleIds} from '../vehicles/admin-query';
import {effectiveVehiclePowertrain} from '../vehicles/powertrain';
import {ensure} from '../common/errors';

const text=z.string().trim().min(1).max(100).refine(v=>!v.includes('\0'));
const integer=z.string().regex(/^\d+$/).transform(Number).pipe(z.number().int().min(0).max(2147483647));
const querySchema=z.object({
 shelf:z.literal('ELECTRIC'),groupBy:z.literal('vehicle'),
 page:z.coerce.number().int().min(1).max(100000).default(1),pageSize:z.coerce.number().int().min(1).max(100).default(12),
 keyword:z.string().trim().max(100).refine(v=>!v.includes('\0')).default(''),
 status:z.enum(['DRAFT','PUBLISHED','WITHDRAWN']).optional(),visible:z.enum(['true','false']).optional(),
 vehicleId:text.optional(),cooperationOwnerId:text.optional(),modelDefinitionId:text.optional(),productId:text.optional(),productVersionId:text.optional(),
 brand:text.optional(),model:text.optional(),plateNumber:text.optional(),vin:text.optional(),productName:text.optional(),
 modelYear:integer.pipe(z.number().min(1900).max(2100)).optional(),months:integer.pipe(z.number().positive().max(1200)).optional(),
 monthlyFeeMin:integer.optional(),monthlyFeeMax:integer.optional(),
}).strict().refine(q=>q.monthlyFeeMin===undefined||q.monthlyFeeMax===undefined||q.monthlyFeeMin<=q.monthlyFeeMax,'请核对月费范围');

// Matching, counting and pagination all share the same vehicle predicate. Only electric
// siblings are projected even if the VIN also participates in another business.
export async function electricShelf(tx:any,raw:unknown,include:object,project:(tx:any,row:any,at:Date)=>Promise<any>){
 const q=querySchema.parse(raw),at=new Date();
 const vehicle:Record<string,unknown>={};
 for(const key of ['brand','model','plateNumber','vin'] as const)if(q[key])vehicle[key]={contains:q[key],mode:'insensitive'};
 if(q.modelDefinitionId)vehicle.modelDefinitionId=q.modelDefinitionId;
 if(q.modelYear!==undefined)vehicle.modelDefinition={is:{modelYear:q.modelYear}};
 if(q.cooperationOwnerId)vehicle.id={in:await ownerVehicleIds(tx,q.cooperationOwnerId,at)};
 const productVersion={businessKind:'STANDARD_SUBSCRIPTION'};
 const range={...(q.monthlyFeeMin===undefined?{}:{gte:q.monthlyFeeMin}),...(q.monthlyFeeMax===undefined?{}:{lte:q.monthlyFeeMax})};
 const plan={...(q.months?{months:q.months}:{}),...(Object.keys(range).length?{monthlyFeeAmount:range}:{})};
 const scope={status:{not:'REMOVED'},productVersion};
 const contains={contains:q.keyword,mode:'insensitive'};
 const match={
  ...scope,...(q.status?{status:q.status}:{}),...(q.visible!==undefined?{visible:q.visible==='true'}:{}),
  ...(q.vehicleId?{vehicleId:q.vehicleId}:{}),...(q.productVersionId?{productVersionId:q.productVersionId}:{}),
  ...(Object.keys(vehicle).length?{vehicle}:{}),...(Object.keys(plan).length?{subscriptionPlan:plan}:{}),
  productVersion:{...productVersion,...(q.productId?{productId:q.productId}:{}),...(q.productName?{name:{contains:q.productName,mode:'insensitive'}}:{})},
  ...(q.keyword?{OR:[{id:contains},{vehicle:{title:contains}},{vehicle:{vin:contains}},{vehicle:{plateNumber:contains}},{productVersion:{name:contains}}]}:{}),
 };
 const powertrainType={in:['PURE_ELECTRIC','RANGE_EXTENDED']};
 const where={listings:{some:match},OR:[{modelDefinitionId:null,powertrainType},{modelDefinition:{is:{powertrainType}}}]};
 const select={id:true,modelDefinitionId:true,powertrainType:true,modelDefinition:{select:{powertrainType:true}},
  listings:{where:scope,include,orderBy:[{subscriptionPlan:{months:'asc'}},{subscriptionPlan:{monthlyFeeAmount:'asc'}},{id:'asc'}]}};
 const [vehicles,total]=await Promise.all([
  tx.vehicle.findMany({where,select,skip:(q.page-1)*q.pageSize,take:q.pageSize,orderBy:[{createdAt:'desc'},{id:'asc'}]}),
  tx.vehicle.count({where}),
 ]);
 const items=await Promise.all(vehicles.map(async(v:any)=>{
  const power=effectiveVehiclePowertrain(v);
  ensure(power&&powertrainType.in.includes(power)&&v.listings.length&&
   v.listings.every((row:any)=>row.vehicleId===v.id&&row.status!=='REMOVED'&&row.productVersion?.businessKind===productVersion.businessKind),
   409,'ELECTRIC_GOODS_SCOPE_CONFLICT','请重新核对车辆和电车方案。');
  const slots=await Promise.all(v.listings.map((s:any)=>project(tx,s,at)));
  return {vehicleId:v.id,vehicle:{...slots[0].vehicle,powertrainType:power},slots};
 }));
 return {shelf:'ELECTRIC',groupBy:'vehicle',items,total,page:q.page,pageSize:q.pageSize};
}
