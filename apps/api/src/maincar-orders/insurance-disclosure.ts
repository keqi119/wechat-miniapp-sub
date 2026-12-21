import type {Prisma} from '@prisma/client';
import {z} from 'zod';
import {ensure} from '../common/errors';
import {canonicalHash} from '../customers/types';
import {coverageLabels,singleVehicleDisclosureFiles} from '../insurance/delivery-coverage';
import {coverageItemInput} from '../insurance/types';
import {r4Disclosure} from '../luxury-maincar/r4-terms';

type Tx=Prisma.TransactionClient;
const when=(at:string|Date)=>new Date(+new Date(at)+28800000).toISOString().slice(0,19).replace('T',' ');
const types=['application/pdf','image/png','image/jpeg'];

// Only use version IDs returned by the coverage check in this same transaction.
// An insurance original can cover a fleet. Only separately bound, single-VIN
// files can become customer evidence. Neither paths nor filenames are exposed.
export async function policyDisclosure(tx:Tx,orderId:string,vehicleId:string,versionIds:string[]){
 const vehicle=await tx.vehicle.findUniqueOrThrow({where:{id:vehicleId},select:{vin:true}});
 const vin=vehicle.vin?.trim();
 ensure(vin,409,'MAINCAR_POLICY_SOURCE','缺少实车 VIN，请核对车辆档案');
 const versions=await tx.insurancePolicyVersion.findMany({
  where:{id:{in:versionIds},vehicleIds:{has:vehicleId}},orderBy:[{startAt:'asc'},{id:'asc'}],
  include:{policy:{select:{insurer:true,policyNumber:true}}}
 });
 ensure(versions.length&&versions.length===new Set(versionIds).size,409,'MAINCAR_POLICY_SOURCE','本车保单版本缺失，请核对保险档案');
 const policies=[];
 for(const v of versions){
  const kinds=coverageLabels(v),label=kinds.join('、');
  const insurerSnapshot=(v.insurerSnapshot||v.policy.insurer).trim();
  const policyNumberSnapshot=(v.policyNumberSnapshot||v.policy.policyNumber).trim();
  ensure(label&&insurerSnapshot&&policyNumberSnapshot,409,'MAINCAR_POLICY_SOURCE','请补齐本车保险的险种、保险人和保单号');
  const registered=v.registrationSnapshot as {vehicles?:{id:string;vin?:string|null}[]}|null;
  const bound=registered?.vehicles?.find(car=>car.id===vehicleId);
  ensure(v.status!=='REGISTERED'||bound?.vin?.trim()===vin,409,'MAINCAR_POLICY_SOURCE',label+'登记的 VIN 与实车不符，请核对对应保单');
  const links=await tx.insurancePolicyFile.findMany({where:{policyId:v.policyId,fileId:{in:v.fileIds},vehicleIds:{has:vehicleId}}});
  const ids=singleVehicleDisclosureFiles(links,vehicleId);
  const files=await tx.storedFile.findMany({where:{id:{in:ids},purpose:'insurance',customerId:null,adminId:{not:null}},
   orderBy:{id:'asc'},select:{id:true,sha256:true,mimeType:true,size:true}});
  ensure(ids.length&&files.length===ids.length&&files.every(f=>types.includes(f.mimeType)),
   409,'MAINCAR_POLICY_SOURCE',label+'缺少可供客户查阅的本车单独保单电子件，请在车辆保险档案补齐');
  // Simple registrations and fleet policies do not carry customer-specific
  // structured terms. In that case refer to the original, never infer a limit.
  const items=z.array(coverageItemInput).safeParse(v.coverageItems);
  const single=v.vehicleIds.length===1;
  policies.push({id:v.id,policyId:v.policyId,version:v.version,policyType:v.policyType,kinds,insurerSnapshot,
   policyNumberSnapshot,startAt:v.startAt.toISOString(),endAt:v.endAt.toISOString(),
   items:single&&items.success?items.data:[],terms:single?v.terms:'',
   files:files.map(f=>({...f,key:canonicalHash([orderId,vehicleId,v.id,f.id,f.sha256])}))});
 }
 const source={schema:'MAINCAR_INSURANCE_V1',orderId,vehicleId,vin,policies};
 return {...source,hash:canonicalHash(source)};
}
export type PolicyDisclosure=Awaited<ReturnType<typeof policyDisclosure>>;

export function reviewPolicies(d:PolicyDisclosure){
 return d.policies.map(({id,version,policyType,kinds,insurerSnapshot,policyNumberSnapshot,startAt,endAt,files})=>
  ({id,version,policyType,kinds,insurerSnapshot,policyNumberSnapshot,startAt,endAt,fileCount:files.length}));
}
export function signingDisclosures(row:any,d:PolicyDisclosure){
 const details=d.policies.map(p=>p.kinds.join('、')+'（'+p.insurerSnapshot+'，'+when(p.startAt)+' 至 '+when(p.endAt)+'）');
 const ref=d.policies.map(p=>p.policyNumberSnapshot+' 第'+p.version+'版');
 const fields=r4Disclosure.safeParse({
  insuranceDetails:details.join('；')+'。北京时间，截止时刻不含。责任限额、免赔及重要除外事项请核对随车披露清单及保单电子件。',
  insuranceReference:'保单 '+ref.join('、'),
  explanationReference:'本单下单须知第'+row.consents[0].version+'版（'+when(row.createdAt)+' 下单）。重点条款以实际签署记录为准，保单接收另由客户在电子交接单确认。'
 });
 ensure(fields.success,409,'MAINCAR_POLICY_SOURCE','签前保单信息无法完整写入合同，请核对保单编号及版本');
 return fields.data;
}
