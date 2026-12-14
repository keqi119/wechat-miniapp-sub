import {customerBaasInput} from '../contract-terms/types';
import {termMonthsInput,validTermMonths} from '../service-calendar/rules';
import { z } from 'zod';
import { key, money, text } from '../common/data';
export type ProductActor={id:string;role:string;authVersion?:number};
export const commandInput=z.object({revision:z.number().int().nonnegative(),idempotencyKey:key}).strict();
const scope=z.array(z.string().trim().min(1).max(100)).max(1000).refine(v=>new Set(v).size===v.length,'范围不可重复');
const base=z.object({kind:z.literal('BASE_SUBSCRIPTION')}).strict();
const item=z.object({kind:z.literal('BENEFIT'),benefitVersionId:text}).strict();
const commonDraft={businessKind:z.literal('STANDARD_SUBSCRIPTION').optional(),customerBaas:customerBaasInput.optional(),name:text,months:termMonthsInput,minimumTermMonths:termMonthsInput.optional(),conditions:text,vehicleIds:scope,modelDefinitionIds:scope,items:z.array(z.discriminatedUnion('kind',[base,item])).min(1).max(51)};
export const swapPolicyInput=z.object({version:z.literal(2),period:z.literal('TERM'),includedCount:money,extraFeeAmount:money.positive()}).strict();
export const SELF_PAID_ENERGY='充换电费用由客户自付';
export const productV1DraftInput=z.object({...commonDraft,configurationVersion:z.literal(1).optional(),monthlyFeeAmount:money.positive(),mileagePerMonthKm:z.literal(1500),excessMileagePriceAmount:z.literal(150),energyDescription:text}).strict();
export const mainCarProductDraftInput=productV1DraftInput.extend({businessKind:z.literal('LUXURY_MAINCAR'),scarceVehicle:z.boolean().optional(),configurationVersion:z.literal(1),months:z.literal(3),minimumTermMonths:z.literal(3),excessMileagePriceAmount:money.positive()}).strict();
const termFee=money.positive().max(715827882);
export const termMonthlyFeesInput=z.object({'3':termFee,'6':termFee,'12':termFee}).strict()
 .refine(f=>f[3]>f[6]&&f[6]>f[12],'3、6、12 个月的月费须依次降低');
export type TermMonthlyFees=z.infer<typeof termMonthlyFeesInput>;
export const termDepositAmountsInput=z.object({'3':money.positive(),'6':money.positive(),'12':money.positive()}).strict();
export type TermDepositAmounts=z.infer<typeof termDepositAmountsInput>;
export function validTermDeposits(fees:TermMonthlyFees|undefined,values:TermDepositAmounts){
 return !!fees&&([3,6,12] as const).every(n=>values[n]+fees[n]<=2147483647);
}
function consistentTermPricing(input:any){
 if(input.termDepositAmounts&&!validTermDeposits(input.termMonthlyFees,input.termDepositAmounts))return false;
 return input.termMonthlyFees===undefined||input.months===3&&input.monthlyFeeAmount===input.termMonthlyFees[3];
}
export const segmentedMainCarProductDraftInput=productV1DraftInput.extend({businessKind:z.literal('LUXURY_MAINCAR'),scarceVehicle:z.boolean().optional(),termMonthlyFees:termMonthlyFeesInput.optional(),termDepositAmounts:termDepositAmountsInput.optional(),configurationVersion:z.literal(3),months:z.number().int().min(3).max(12),minimumTermMonths:z.literal(3),monthlyFeeAmount:money.positive().max(715827882),mileagePerMonthKm:money,excessMileagePriceAmount:money.positive()}).strict();
export const legacyLuxuryProductDraftInput=productV1DraftInput.extend({businessKind:z.literal('LUXURY_LEGACY'),configurationVersion:z.literal(1),months:z.literal(3),minimumTermMonths:z.literal(3),monthlyFeeAmount:z.literal(2999900)}).strict();
const v2Draft=z.object({...commonDraft,configurationVersion:z.literal(2),baseFeeAmount:money,mileageMonthlyFeeAmount:money,mileagePerMonthKm:money,excessMileagePriceAmount:money,swapPolicy:swapPolicyInput}).strict();
const validTotal=(value:{baseFeeAmount:number;mileageMonthlyFeeAmount:number})=>value.baseFeeAmount+value.mileageMonthlyFeeAmount>0&&value.baseFeeAmount+value.mileageMonthlyFeeAmount<=2147483647;
export const productV2DraftInput=v2Draft.refine(validTotal,'合计月费必须为正整数分且不超过金额上限');
export const productDraftInput=z.union([productV1DraftInput,productV2DraftInput,mainCarProductDraftInput,segmentedMainCarProductDraftInput,legacyLuxuryProductDraftInput]).refine(v=>validTermMonths(v.months,v.minimumTermMonths),'实际期限不得小于最短期限').refine(consistentTermPricing,'请核对三档月费和履约保证金，基准月费须与 3 个月档相同，首月合计不得超限');
export const draftCommandInput=z.union([productV1DraftInput.extend(commandInput.shape).strict(),v2Draft.extend(commandInput.shape).strict().refine(validTotal,'合计月费必须为正整数分且不超过金额上限'),mainCarProductDraftInput.extend(commandInput.shape).strict(),segmentedMainCarProductDraftInput.extend(commandInput.shape).strict(),legacyLuxuryProductDraftInput.extend(commandInput.shape).strict()]).refine(v=>validTermMonths(v.months,v.minimumTermMonths),'实际期限不得小于最短期限').refine(consistentTermPricing,'请核对三档月费和履约保证金，基准月费须与 3 个月档相同，首月合计不得超限');
export const benefitInput=z.discriminatedUnion('kind',[
 z.object({kind:z.literal('DESCRIPTION'),name:text,description:text,provider:text,conditions:text,validity:z.literal('ORDER'),unit:z.null().default(null),totalQuantity:z.null().default(null)}).strict(),
 z.object({kind:z.literal('COUNT'),name:text,description:text,provider:text,conditions:text,validity:z.literal('ORDER'),unit:text.refine(v=>!['公里','km','月'].includes(v),'服务次数不可重复里程额度'),totalQuantity:z.number().int().positive().max(100000)}).strict()
]);
export type ProductDraft=z.infer<typeof productDraftInput>;
export type BenefitSnapshot={benefitVersionId:string;definitionId:string;version:number;name:string;description:string;provider:string;conditions:string;kind:'DESCRIPTION'|'COUNT';unit:string|null;totalQuantity:number|null;validity:'ORDER'};
export type SwapPolicy=z.infer<typeof swapPolicyInput>;
export type ProductSnapshot={termMonthlyFees?:TermMonthlyFees;termDepositAmounts?:TermDepositAmounts;businessKind?:'LUXURY_MAINCAR';scarceVehicle?:boolean;productId:string;productVersionId:string;version:number;name:string;months:number;minimumTermMonths?:number;customerBaas?:z.infer<typeof customerBaasInput>;monthlyFeeAmount:number;mileagePerMonthKm:number;excessMileagePriceAmount:number;energyDescription:string;conditions:string;vehicleIds:string[];modelDefinitionIds:string[];benefits:BenefitSnapshot[]}&({configurationVersion?:1|3}|{configurationVersion:2;baseFeeAmount:number;mileageMonthlyFeeAmount:number;swapPolicy:SwapPolicy});
export type ListedProductSnapshot=ProductSnapshot&{listingId:string;listingRevision:number;sourceHash:string};
export type ProductVersionView=Record<string,any>;
export const productVersionInclude={items:{orderBy:{position:'asc' as const},include:{benefitVersion:true}}};
