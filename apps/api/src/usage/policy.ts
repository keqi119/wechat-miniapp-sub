import {assertMainCarProduct,readMainCarRule} from '../luxury-maincar/contracts';
import {assertMainCarSnapshot,quarterDocumentType,mainCarMileageDocumentType,isSegmentedMainCar} from '../luxury-maincar/policy';
import {z} from 'zod';
import { Prisma } from '@prisma/client';
import { hash } from '../common/data';
import { ensure } from '../common/errors';
import {assertPackageSnapshot,assertLuxuryProduct} from '../luxury/policy';
export const usageRules={policyVersion:'USAGE_V1',timezone:'Asia/Shanghai',monthBoundary:'ORIGINAL_DAY_CLAMPED_END_EXCLUSIVE',baseAllowanceKm:1500,baseCarry:false,baseFirst:true,excessPriceAmount:150,packCarry:'SUBSCRIPTION',packRetroactive:'CURRENT_UNSETTLED_ONLY',returnFullBase:true,returnUnusedPack:'EXPIRE_NONREFUNDABLE_WITH_LEGAL_EXCEPTIONS',minimumMonths:12} as const;
export const quarterlyUsageRules={...usageRules,policyVersion:'LUXURY_QUARTER_V1',baseAllowanceKm:4500,quarterAllowanceKm:4500,quarterMonths:3,settlementMonths:3,minimumMonths:3,packCarry:'UNSUPPORTED'} as const;
export const mainCarQuarterVersion='LUXURY_MAINCAR_QUARTER_V1' as const;
export const mainCarMonthlyVersion='LUXURY_MAINCAR_MONTHLY_V1' as const;
export const monthlyUsageRules={...usageRules,policyVersion:mainCarMonthlyVersion,baseCarry:false,packCarry:'UNSUPPORTED',returnFullBase:false,earlyReturnAllowance:'ACTUAL_DAYS_CEIL_KM',minimumMonths:1,settlementScope:'MONTH'} as const;
export function mainCarMonthlyBody(content:string){
 let raw:unknown;try{raw=JSON.parse(content);}catch{}
 const p=z.object({schema:z.literal(mainCarMonthlyVersion),earlyReturnAllowance:z.literal('ACTUAL_DAYS_CEIL_KM'),body:z.string().trim().min(1)}).strict().safeParse(raw);
 ensure(p.success,409,'MAINCAR_MONTHLY_UNAPPROVED','月度规则须明确客户提前归还按实际天数折算额度');return p.data.body;
}
export const isQuarterPolicy=(version:unknown)=>version==='LUXURY_QUARTER_V1'||version===mainCarQuarterVersion;
export function mainCarQuarterBody(content:string){
 let value:unknown;try{value=JSON.parse(content);}catch{}
 const parsed=z.object({schema:z.literal(mainCarQuarterVersion),earlyReturnAllowance:z.literal('FULL_QUARTER'),body:z.string().trim().min(1)}).strict().safeParse(value);
 ensure(parsed.success,409,'MAINCAR_QUARTER_UNAPPROVED','主驾季度正文须明确批准实际提前结束时的额度处理');
 return parsed.data.body;
}
function renderQuarterTemplate(template:string,price:number){
 ensure(typeof template==='string'&&['quarterAllowanceKm','quarterMonths','excessPriceYuan'].every(k=>template.includes('{{'+k+'}}'))&&validUsageInteger(price),409,'USAGE_POLICY','季度里程模板须明确季度数、总额度及超额单价');
 const cents=BigInt(price),values:Record<string,string>={quarterAllowanceKm:'4500',quarterMonths:'3',excessPriceAmount:String(price),excessPriceYuan:`${cents/100n}.${String(cents%100n).padStart(2,'0')}`};
 const content=template.replace(/{{([^{}]+)}}/g,(_,key:string)=>{ensure(Object.hasOwn(values,key),409,'USAGE_POLICY','季度里程模板包含未支持变量');return values[key];});ensure(!content.includes('{{')&&!content.includes('}}'),409,'USAGE_POLICY','季度里程变量不完整');return content;
}
export function validUsageInteger(value:unknown):value is number{return Number.isSafeInteger(value)&&Number(value)>=0&&Number(value)<=2147483647;}
function renderUsageTemplate(template:string,baseAllowanceKm:number,excessPriceAmount:number){
 ensure(typeof template==='string'&&template.includes('{{baseAllowanceKm}}')&&template.includes('{{excessPriceYuan}}')&&validUsageInteger(baseAllowanceKm)&&validUsageInteger(excessPriceAmount),409,'USAGE_POLICY','里程模板须包含每月公里数和超额单价，且数值须为有效整数');
 const cents=BigInt(excessPriceAmount),values:Record<string,string>={baseAllowanceKm:String(baseAllowanceKm),excessPriceYuan:`${cents/100n}.${String(cents%100n).padStart(2,'0')}`,excessPriceAmount:String(excessPriceAmount)};
 const content=template.replace(/{{([^{}]+)}}/g,(_,name:string)=>{ensure(Object.hasOwn(values,name),409,'USAGE_POLICY','里程模板包含未支持的占位符');return values[name];});
 ensure(!content.includes('{{')&&!content.includes('}}'),409,'USAGE_POLICY','里程模板占位符不完整');return content;
}
export async function snapshotUsagePolicy(tx:Prisma.TransactionClient,product?:{configurationVersion?:number;mileagePerMonthKm?:number;excessMileagePriceAmount?:number},luxuryPackageSnapshot?:any,mainCarSnapshot?:any){
 if(mainCarSnapshot){
  const s=assertMainCarSnapshot(mainCarSnapshot);assertMainCarProduct(s,product);
  if(isSegmentedMainCar(s)){
   const doc=await readMainCarRule(tx,s.mileagePolicy.document,mainCarMileageDocumentType(s)),baseAllowanceKm=s.mileagePolicy.monthlyAllowanceKm!;
   const content=renderUsageTemplate(mainCarMonthlyBody(doc.content),baseAllowanceKm,s.excessMileagePriceAmount);
   return {...monthlyUsageRules,baseAllowanceKm,excessPriceAmount:s.excessMileagePriceAmount,packageSnapshotHash:s.snapshotHash,documentId:doc.id,documentVersion:doc.version,templateContent:doc.content,templateHash:hash(doc.content),hash:hash(content),content};
  }
  const doc=await readMainCarRule(tx,s.mileagePolicy.document,quarterDocumentType),content=renderQuarterTemplate(mainCarQuarterBody(doc.content),s.excessMileagePriceAmount);
  return {...quarterlyUsageRules,policyVersion:mainCarQuarterVersion,excessPriceAmount:s.excessMileagePriceAmount,packageSnapshotHash:s.snapshotHash,documentId:doc.id,documentVersion:doc.version,templateContent:doc.content,templateHash:hash(doc.content),hash:hash(content),content};
 }
 if(luxuryPackageSnapshot){
  assertPackageSnapshot(luxuryPackageSnapshot);assertLuxuryProduct(luxuryPackageSnapshot,product);
  ensure(product?.mileagePerMonthKm===1500&&validUsageInteger(product.excessMileagePriceAmount),409,'USAGE_POLICY','豪车季度政策须保留每月1500公里标称及冻结单价');
  const doc=await tx.legalDocument.findFirst({where:{type:'usage-policy-luxury-quarter-v1',status:'PUBLISHED',confirmedAt:{not:null},confirmedBy:{not:null}},orderBy:{version:'desc'}});
  ensure(doc?.type==='usage-policy-luxury-quarter-v1'&&doc.status==='PUBLISHED'&&doc.confirmedAt&&doc.confirmedBy&&doc.content?.trim(),409,'USAGE_POLICY_UNPUBLISHED','豪车季度里程规则须独立批准发布');
  const content=renderQuarterTemplate(doc.content,product.excessMileagePriceAmount);
  return {...quarterlyUsageRules,excessPriceAmount:product.excessMileagePriceAmount,packageSnapshotHash:luxuryPackageSnapshot.snapshotHash,documentId:doc.id,documentVersion:doc.version,templateContent:doc.content,templateHash:hash(doc.content),hash:hash(content),content};
 }
 ensure(product?.configurationVersion===undefined||product.configurationVersion===1||product.configurationVersion===2,409,'USAGE_POLICY','产品配置版本不支持');
 const v2=product?.configurationVersion===2;
 const doc=await tx.legalDocument.findFirst({where:{type:v2?'usage-policy-v2':'usage-policy',status:'PUBLISHED',confirmedAt:{not:null},confirmedBy:{not:null}},orderBy:{version:'desc'}});
 ensure(doc&&doc.content?.trim(),409,'USAGE_POLICY_UNPUBLISHED','订阅里程与退订规则须先批准发布，才能出具正式方案');
 if(v2){
  ensure(doc.type==='usage-policy-v2'&&doc.status==='PUBLISHED'&&doc.confirmedAt&&doc.confirmedBy,409,'USAGE_POLICY_UNPUBLISHED','可配置里程模板须先批准发布');
  const baseAllowanceKm=product.mileagePerMonthKm,excessPriceAmount=product.excessMileagePriceAmount;
  ensure(validUsageInteger(baseAllowanceKm)&&validUsageInteger(excessPriceAmount),409,'USAGE_POLICY','产品里程数和超额单价须为有效非负整数');
  const content=renderUsageTemplate(doc.content,baseAllowanceKm,excessPriceAmount);
  return {...usageRules,policyVersion:'USAGE_V2' as const,baseAllowanceKm,excessPriceAmount,documentId:doc.id,documentVersion:doc.version,templateContent:doc.content,templateHash:hash(doc.content),hash:hash(content),content};
 }
 return {...usageRules,documentId:doc.id,documentVersion:doc.version,hash:hash(doc.content),content:doc.content};
}
export function usagePolicyAppendix(policy:any){
 if(policy?.policyVersion===mainCarMonthlyVersion){
  ensure(Object.entries(monthlyUsageRules).every(([k,v])=>['baseAllowanceKm','excessPriceAmount'].includes(k)||policy[k]===v)&&validUsageInteger(policy.baseAllowanceKm)&&validUsageInteger(policy.excessPriceAmount)&&typeof policy.packageSnapshotHash==='string'&&/^[a-f0-9]{64}$/.test(policy.packageSnapshotHash)&&typeof policy.documentId==='string'&&policy.documentId.trim()&&Number.isInteger(policy.documentVersion)&&policy.documentVersion>0&&typeof policy.templateContent==='string'&&policy.templateHash===hash(policy.templateContent)&&policy.content===renderUsageTemplate(mainCarMonthlyBody(policy.templateContent),policy.baseAllowanceKm,policy.excessPriceAmount)&&policy.hash===hash(policy.content),409,'USAGE_POLICY','月度里程附件与冻结规则不一致');
  return `\n\n豪车分段月度里程附件（版本 ${policy.documentVersion}；文档 ${policy.documentId}；SHA-256 ${policy.hash}）\n\n${policy.content}`;
 }
 if(isQuarterPolicy(policy?.policyVersion)){
  const rules={...quarterlyUsageRules,policyVersion:policy.policyVersion};
  ensure(Object.entries(rules).every(([k,v])=>k==='excessPriceAmount'||policy[k]===v)&&validUsageInteger(policy.excessPriceAmount)&&typeof policy.packageSnapshotHash==='string'&&/^[a-f0-9]{64}$/.test(policy.packageSnapshotHash)&&typeof policy.documentId==='string'&&policy.documentId.trim()&&Number.isInteger(policy.documentVersion)&&policy.documentVersion>0&&typeof policy.templateContent==='string'&&policy.templateHash===hash(policy.templateContent)&&policy.content===renderQuarterTemplate(policy.policyVersion===mainCarQuarterVersion?mainCarQuarterBody(policy.templateContent):policy.templateContent,policy.excessPriceAmount)&&policy.hash===hash(policy.content),409,'USAGE_POLICY','季度里程附件与冻结规则或原模板不一致');
  return `\n\n豪车季度里程规则附件（版本 ${policy.documentVersion}；文档 ${policy.documentId}；SHA-256 ${policy.hash}）\n\n${policy.content}`;
 }
 const v2=policy?.policyVersion==='USAGE_V2';
 ensure(policy&&Object.entries(usageRules).every(([k,v])=>v2&&['policyVersion','baseAllowanceKm','excessPriceAmount'].includes(k)||policy[k]===v)&&typeof policy.documentId==='string'&&Number.isInteger(policy.documentVersion)&&typeof policy.content==='string'&&policy.content.trim()&&policy.hash===hash(policy.content),409,'USAGE_POLICY','已确认的里程规则附件不完整或已变化');
 if(v2)ensure(typeof policy.templateContent==='string'&&policy.templateHash===hash(policy.templateContent)&&policy.content===renderUsageTemplate(policy.templateContent,policy.baseAllowanceKm,policy.excessPriceAmount),409,'USAGE_POLICY','里程附件与冻结模板或本单价格不符');
 return `\n\n订阅里程与退订规则附件（版本 ${policy.documentVersion}；文档 ${policy.documentId}；SHA-256 ${policy.hash}）\n\n${policy.content}`;
}
