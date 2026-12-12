import {z} from 'zod';
import {hash} from '../common/data';
import {ensure} from '../common/errors';
import {assertLuxuryPricing,assertPackageSnapshot,LUXURY_DEPOSIT,LUXURY_MONTHS,LUXURY_PRICE,PREFERENCE_NOTICE} from './policy';

export const LUXURY_SUBSCRIPTION_TEMPLATE_TYPE='ELECTRONIC_LUXURY_SUBSCRIPTION_V1';
export type LuxuryContractTemplateReference={id:string;version:number;hash:string};
const safeText=z.string().trim().min(1).max(2000).refine(v=>!/[\u0000-\u001f]|\{\{|\}\}/.test(v));
const rules=z.object({months:z.literal(LUXURY_MONTHS),monthlyFeeAmount:z.literal(LUXURY_PRICE),depositKind:z.literal('FIXED'),depositAmount:z.literal(LUXURY_DEPOSIT),poolEntitlementSeparateFromFirstVehicle:z.literal(true),preferencesBinding:z.literal(false),operationalSwapChangesBaseFee:z.literal(false),mileagePolicyVersion:z.literal('LUXURY_QUARTER_V1'),quarterMonths:z.literal(3),quarterAllowanceKm:z.literal(4500),quarterCarryOver:z.literal(false)}).strict();
const schema=z.object({schema:z.literal('LUXURY_SUBSCRIPTION_TEMPLATE_V1'),kind:z.literal('SUBSCRIPTION'),editorialStatus:z.enum(['DRAFT','REVIEWED']),title:safeText,unresolvedReviewItems:z.array(safeText).max(30),requiredSigners:z.tuple([z.literal('CUSTOMER'),z.literal('OWNER'),z.literal('PLATFORM')]),rules,body:z.string().min(1).max(100000)}).strict();
const variables=['packageTitle','packageVersionId','poolVehicleIds','firstVehicleTitle','firstVehicleId','firstVehicleVin','firstVehiclePlateNumber','preferredVehicleIds','months','monthlyFeeYuan','depositYuan','quarterMonths','quarterAllowanceKm','excessPriceYuan'] as const;
// These invariants prevent relabelling ordinary monthly rental text as this template family.
// They are technical checks, not an assessment of legal sufficiency or approval.
const coreClauses=['产品包车型池权益与实际首车分别确认。',PREFERENCE_NOTICE,'固定押金60000元，不按月费倍数计算。','运营调换时基础月订阅费保持不变。','季度间不结转、不折现。','月度读数用于核验及季度累计，不按月清零或按月计收超里程费。','订阅期限{{months}}个月','基础月订阅费{{monthlyFeeYuan}}元','押金为FIXED固定{{depositYuan}}元','每{{quarterMonths}}个订阅服务月合计包含{{quarterAllowanceKm}}公里','单价{{excessPriceYuan}}元/公里'];
const errors={
 LUXURY_CONTRACT_TEMPLATE_UNAVAILABLE:'尚无可用的豪华订阅专用合同模板。',
 LUXURY_CONTRACT_NOT_APPROVED:'豪华订阅合同尚未完成审阅、批准和发布。',
 LUXURY_CONTRACT_TEMPLATE_INVALID:'豪华订阅合同结构、固定商业规则或数据绑定不完整。',
 LUXURY_CONTRACT_TEMPLATE_CHANGED:'客户确认的豪华合同模板版本或正文摘要已变化。',
} as const;
const invalid=()=>ensure(false,409,'LUXURY_CONTRACT_TEMPLATE_INVALID',errors.LUXURY_CONTRACT_TEMPLATE_INVALID);

export function validateLuxuryContractTemplate(value:unknown){
 const parsed=schema.safeParse(value);if(!parsed.success)invalid();
 const content=parsed.data!;
 const found=[...content.body.matchAll(/\{\{(\w+)\}\}/g)].map(match=>match[1]);
 ensure(variables.every(key=>found.includes(key))&&found.every(key=>(variables as readonly string[]).includes(key))&&!/\{\{|\}\}/.test(content.body.replace(/\{\{\w+\}\}/g,''))&&coreClauses.every(text=>content.body.includes(text)),409,'LUXURY_CONTRACT_TEMPLATE_INVALID',errors.LUXURY_CONTRACT_TEMPLATE_INVALID);
 return content;
}

export function assertApprovedLuxuryContractTemplate(row:any,expected?:LuxuryContractTemplateReference){
 ensure(row?.type===LUXURY_SUBSCRIPTION_TEMPLATE_TYPE,409,'LUXURY_CONTRACT_TEMPLATE_UNAVAILABLE',errors.LUXURY_CONTRACT_TEMPLATE_UNAVAILABLE);
 const confirmed= new Date(row.confirmedAt).getTime(),published=new Date(row.publishedAt).getTime();
 ensure(safeText.safeParse(row.id).success&&row.status==='PUBLISHED'&&safeText.safeParse(row.confirmedBy).success&&row.confirmedAt&&row.publishedAt&&Number.isFinite(confirmed)&&Number.isFinite(published)&&published>=confirmed&&Number.isSafeInteger(row.version)&&row.version>0,409,'LUXURY_CONTRACT_NOT_APPROVED',errors.LUXURY_CONTRACT_NOT_APPROVED);
 let raw:unknown;try{ensure(typeof row.content==='string',409,'LUXURY_CONTRACT_TEMPLATE_INVALID',errors.LUXURY_CONTRACT_TEMPLATE_INVALID);raw=JSON.parse(row.content);}catch{invalid();}
 const content=validateLuxuryContractTemplate(raw);
 ensure(content.editorialStatus==='REVIEWED'&&content.unresolvedReviewItems.length===0&&!/草稿|未审定|尚未完成审定|不得生成正式签署任务|待审/.test(content.title+content.body),409,'LUXURY_CONTRACT_NOT_APPROVED',errors.LUXURY_CONTRACT_NOT_APPROVED);
 const template={id:row.id as string,version:row.version as number,hash:hash(row.content)};
 if(expected)ensure(expected.id===template.id&&expected.version===template.version&&expected.hash===template.hash,409,'LUXURY_CONTRACT_TEMPLATE_CHANGED',errors.LUXURY_CONTRACT_TEMPLATE_CHANGED);
 return{template,content};
}

/** Called by authorized server flows. A frozen reference is exact: never silently use a newer body. */
export async function selectPublishedLuxuryContractTemplate(tx:any,expected?:LuxuryContractTemplateReference){
 const row=expected?await tx.legalDocument.findUnique({where:{id:expected.id}}):await tx.legalDocument.findFirst({where:{type:LUXURY_SUBSCRIPTION_TEMPLATE_TYPE,status:'PUBLISHED'},orderBy:{version:'desc'}});
 return assertApprovedLuxuryContractTemplate(row,expected);
}

/** Template-only readiness is not authorization to create orders, render signing PDFs or call a provider. */
export async function luxuryContractTemplateReadiness(tx:any,expected?:LuxuryContractTemplateReference):Promise<{templateReady:boolean;template?:LuxuryContractTemplateReference;blockers:{code:string;message:string}[]}>{
 try{const result=await selectPublishedLuxuryContractTemplate(tx,expected);return{templateReady:true,template:result.template,blockers:[]};}
 catch(error:any){const code=error.getResponse?.()?.error?.code;if(typeof code!=='string'||!Object.hasOwn(errors,code))throw error;return{templateReady:false,blockers:[{code,message:errors[code as keyof typeof errors]}]};}
}

/** Private review preview only. Facts must be resolved by server-side customer/vehicle authorization.
 * No provider task, signatures, approval record or runtime readiness can be created by this function. */
export function buildLuxuryContractPreview(input:{template:unknown;packageSnapshot:any;firstVehicle:{id:string;title:string;vin:string;plateNumber:string};preferredVehicleIds:string[];terms:{monthlyFeeAmount:number;depositAmount:number;months:number;excessMileagePriceAmount:number}}){
 const content=validateLuxuryContractTemplate(input.template),snapshot=assertPackageSnapshot(input.packageSnapshot);
 assertLuxuryPricing(snapshot,input.terms);
 ensure(input.terms.depositAmount===LUXURY_DEPOSIT,409,'LUXURY_FIXED_PRICE','豪华订阅须使用固定押金60000元');
 const pool=snapshot.vehicleIds,first=input.firstVehicle,prefs=input.preferredVehicleIds,fee=input.terms.excessMileagePriceAmount;
 ensure(Array.isArray(pool)&&pool.length>0&&pool.length<=100&&new Set(pool).size===pool.length&&pool.every((id:unknown)=>safeText.safeParse(id).success)&&first&&[first.id,first.title,first.vin,first.plateNumber,snapshot.title,snapshot.packageVersionId].every(v=>safeText.safeParse(v).success)&&pool.includes(first.id)&&Array.isArray(prefs)&&prefs.length<=5&&new Set(prefs).size===prefs.length&&prefs.every(id=>pool.includes(id))&&Number.isSafeInteger(fee)&&fee>=0&&fee<=2147483647,409,'LUXURY_CONTRACT_SOURCE_INVALID','豪华订阅草稿须有完整冻结车池、实际首车、有效偏好及整数分单价');
 const values:Record<typeof variables[number],string>={packageTitle:snapshot.title,packageVersionId:snapshot.packageVersionId,poolVehicleIds:pool.join('、'),firstVehicleTitle:first.title,firstVehicleId:first.id,firstVehicleVin:first.vin,firstVehiclePlateNumber:first.plateNumber,preferredVehicleIds:prefs.length?prefs.join('、'):'无',months:String(LUXURY_MONTHS),monthlyFeeYuan:(LUXURY_PRICE/100).toFixed(2),depositYuan:(LUXURY_DEPOSIT/100).toFixed(2),quarterMonths:'3',quarterAllowanceKm:'4500',excessPriceYuan:(fee/100).toFixed(2)};
 const body='草稿 · 未批准 · 不可用于正式签署\n'+content.body.replace(/\{\{(\w+)\}\}/g,(_match,key)=>values[key as keyof typeof values]);
 return{status:'DRAFT' as const,signable:false as const,body,bodyHash:hash(body),templateHash:hash(JSON.stringify(content)),packageSnapshotHash:snapshot.snapshotHash,facts:{poolVehicleIds:[...pool],firstVehicleId:first.id,preferredVehicleIds:[...prefs]},unresolvedReviewItems:[...content.unresolvedReviewItems]};
}
