import {audit} from '../common/data';
import {ensure} from '../common/errors';
import {canonicalHash} from '../customers/types';
import {inspectCustomerCoverage,singleVehicleDisclosureFiles,verifiedPolicyBytes} from '../insurance/delivery-coverage';
import {policyDisclosure,type PolicyDisclosure} from './insurance-disclosure';

type RecordInsurance=PolicyDisclosure&{actualAt:string;first:boolean;changed:boolean};
type Owner={customerId:string;appId:string};

async function actualDisclosure(tx:any,h:any,first:boolean){
 const at=new Date(h.actualAt);
 ensure(h.actualAt&&Number.isFinite(+at)&&h.vehicleId,409,'MAINCAR_POLICY_SOURCE','请核对实际交接车辆和时间');
 // A new first delivery owes a full month. Later legs keep their own coverage gates.
 const until=new Date(+at+(first?30*86400000:1));
 const proof=await inspectCustomerCoverage(tx,h.vehicleId,at,until,at);
 ensure(proof.ready,409,'MAINCAR_INSURANCE_COVERAGE',proof.issues.map(s=>s.message).join('。')||'本车交强险、商业险或单车附件待核实');
 return policyDisclosure(tx,h.orderId,h.vehicleId,proof.policyVersionIds);
}

export async function freezeDeliveryInsurance(tx:any,h:any,order:any){
 if(order.businessKind!=='LUXURY_MAINCAR'||!['DELIVERY','SWAP_DELIVERY'].includes(h.type))return;
 const checkout=await tx.mainCarCheckout.findFirst({where:{id:order.id,orderId:order.id},select:{reviewSnapshot:true,customerId:true,vehicleId:true}});
 const source=checkout?.reviewSnapshot?.insuranceDisclosure;
 if(!source)return; // historical approval and agreements
 const first=h.type==='DELIVERY'&&!order.serviceAnchor;
 ensure(source.schema==='MAINCAR_INSURANCE_V1'&&checkout.customerId===h.customerId&&order.customerId===h.customerId&&
  source.orderId===h.orderId&&(!first||checkout.vehicleId===h.vehicleId&&order.vehicleId===h.vehicleId),
  409,'MAINCAR_POLICY_SOURCE','保单对应的订单、实车或客户有变化，请核对本次交接');
 const current=await actualDisclosure(tx,h,first);
 ensure(!first||source.vin===current.vin,409,'MAINCAR_POLICY_SOURCE','实际交付 VIN 与签约实车不一致，请核对');
 return {...current,actualAt:new Date(h.actualAt).toISOString(),first,changed:source.hash!==current.hash};
}

export function publicInsurance(d:RecordInsurance){
 return {hash:d.hash,actualAt:d.actualAt,changed:d.changed,vinTail:d.vin.slice(-6),
  policies:d.policies.map(p=>({version:p.version,insurer:p.insurerSnapshot,number:p.policyNumberSnapshot,
   kinds:p.kinds,startAt:p.startAt,endAt:p.endAt,items:p.items.map(({label,amount,deductible,terms})=>({label,amount,deductible,terms})),terms:p.terms,
   files:p.files.map(({key,mimeType,size})=>({key,mimeType,size}))}))};
}

export async function requirePolicyOwner(tx:any,h:any,owner:Owner){
 const checkout=await tx.mainCarCheckout.findFirst({where:{id:h.orderId,orderId:h.orderId,customerId:owner.customerId,originAppId:owner.appId},
  select:{id:true}});
 ensure(checkout&&h.customerId===owner.customerId,404,'NOT_FOUND','交接单不存在');
}
export async function verifyDeliveryInsurance(tx:any,h:any){
 const d:RecordInsurance|undefined=h.onlineRecordSnapshot?.insurance;
 if(!d)return;
 ensure(d.orderId===h.orderId&&d.vehicleId===h.vehicleId&&d.actualAt===new Date(h.actualAt).toISOString(),
  409,'MAINCAR_DISCLOSURE_CHANGED','本次交接车辆或时间已变化，请重新出具电子交接单');
 if(h.status==='COMPLETED')return;
 const current=await actualDisclosure(tx,h,d.first);
 ensure(current.hash===d.hash,409,'MAINCAR_DISCLOSURE_CHANGED','有效保单或本车披露附件有变化，请现场人员重新发布交接单，再由客户确认');
}

const logKey=(h:any)=>({actorId:h.customerId,actorType:'CUSTOMER',resourceType:'handovers',resourceId:h.id,action:'OPEN_HANDOVER_INSURANCE'});

export async function openDeliveryPolicy(tx:any,owner:Owner,orderId:string,handoverId:string,key:string,manifestHash:string){
 const h=await tx.handover.findFirst({where:{id:handoverId,orderId,customerId:owner.customerId,confirmationMode:'ONLINE_RECORD',
  status:{in:['PUBLISHED','CUSTOMER_CONFIRMED','COMPLETED']}}});
 const d:RecordInsurance|undefined=h?.onlineRecordSnapshot?.insurance;
 ensure(d,404,'NOT_FOUND','交接保单不存在');
 await requirePolicyOwner(tx,h,owner);
 const {assertOnlineRecord}=await import('../operations/online-handover');
 assertOnlineRecord(h);
 ensure(h.manifestHash===manifestHash,409,'MANIFEST_CONFLICT','交接单已修订，请重新查阅');
 const selected=d.policies.find(p=>p.files.some(f=>f.key===key));
 const ref=selected?.files.find(f=>f.key===key);
 ensure(selected&&ref,404,'NOT_FOUND','交接保单不存在');
 await verifyDeliveryInsurance(tx,h);
 // An archived version may be superseded. Still require the original exclusive
 // binding and immutable file bytes. Never serve a replacement by policy number.
 const links=await tx.insurancePolicyFile.findMany({where:{policyId:selected.policyId,fileId:ref.id}});
 const file=await tx.storedFile.findFirst({where:{id:ref.id,sha256:ref.sha256,purpose:'insurance',size:ref.size,mimeType:ref.mimeType,
  customerId:null,adminId:links[0]?.uploadedBy}});
 ensure(singleVehicleDisclosureFiles(links,h.vehicleId).includes(ref.id)&&file?.adminId,409,'MAINCAR_DISCLOSURE_CHANGED','本车保单电子件已变更，请联系现场人员');
 const bytes=await verifiedPolicyBytes(file);
 ensure(bytes,409,'MAINCAR_DISCLOSURE_CHANGED','电子保单已变化或原件不可读取，请联系运营核实');
 await audit(tx,h.customerId,logKey(h).action,'handovers',h.id,{orderId,revision:h.revision,manifestHash,insuranceHash:d.hash,
  key,policyVersionId:selected.id,sha256:ref.sha256},'CUSTOMER');
 return {bytes,mimeType:ref.mimeType};
}

const fileKeys=(d:RecordInsurance)=>d.policies.flatMap(p=>p.files.map(f=>f.key));
export function insuranceReceipt(h:any,input:any){
 const d:RecordInsurance|undefined=h.onlineRecordSnapshot?.insurance;
 if(!d)return {};
 ensure(input.insuranceReceived===true&&input.insuranceHash===d.hash,409,'MAINCAR_INSURANCE_RECEIPT','请查阅本次交接的保单电子件，单独确认已接收保险披露清单及保单');
 return {insuranceReceived:true,insuranceHash:d.hash,insuranceFiles:fileKeys(d)};
}
export function validateReceipt(h:any){
 const d=h.onlineRecordSnapshot?.insurance;
 if(!d)return;
 const c=h.onlineConfirmation;
 insuranceReceipt(h,c??{});
 ensure(Array.isArray(c.insuranceFiles)&&canonicalHash(c.insuranceFiles)===canonicalHash(fileKeys(d))&&c.confirmedAt===new Date(h.confirmedAt).toISOString(),
  409,'MAINCAR_INSURANCE_RECEIPT','本版交接单保单接收记录不完整，请重新核对');
}
export async function requirePoliciesOpened(tx:any,h:any){
 const d:RecordInsurance|undefined=h.onlineRecordSnapshot?.insurance;
 if(!d)return;
 const rows=await tx.auditLog.findMany({where:logKey(h),select:{data:true}});
 const opened=new Set(rows.filter((r:any)=>r.data?.revision===h.revision&&r.data.manifestHash===h.manifestHash&&r.data.insuranceHash===d.hash).map((r:any)=>r.data.key));
 ensure(fileKeys(d).every(key=>opened.has(key)),400,'MAINCAR_INSURANCE_UNREAD','请先逐一打开本次交接的保单电子件');
}
