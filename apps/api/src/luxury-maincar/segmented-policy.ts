import {sceneDailyRentPricingRule} from '../luxury-scenarios/pricing-types';

export const segmentedMainCarSchema='LUXURY_MAINCAR_SEGMENTED_V1' as const;
export const monthlyMainCarPolicyVersion='LUXURY_MAINCAR_MONTHLY_V1' as const;
export const segmentedMainCarTemplateType='ELECTRONIC_LUXURY_MAINCAR_SEGMENTED_V1' as const;
export const monthlyMainCarDocumentType='usage-policy-luxury-maincar-monthly-v1' as const;
export const luxuryCommercialRevision='LUXURY_MAINCAR_COMMERCIAL_V2' as const;
export const currentSegmentedMainCarTemplateType='ELECTRONIC_LUXURY_MAINCAR_SEGMENTED_V2' as const;
export const currentMonthlyMainCarDocumentType='usage-policy-luxury-maincar-monthly-v2' as const;
export const currentSceneDocumentType='luxury-scene-policy-v2' as const;
export const dailyRentSceneDocumentType='luxury-scene-policy-v3' as const;
export const dailyRentMainCarTemplateType='ELECTRONIC_LUXURY_MAINCAR_SEGMENTED_V3' as const;
// This exact object is still used to validate immutable already-agreed snapshots.
export const legacySegmentedCommercialPolicy={minimumPaidMonths:3,validityMonths:12,minimumSegmentMonths:1,depositMonths:2,monthlyCarry:false,earlyReturnAllowance:'ACTUAL_DAYS_CEIL_KM',partialMonthCharge:'FULL_MONTH',voluntaryTerminationMonths:1,ordinaryLeadWorkingDays:3,scarceLeadCalendarDays:7,sceneMinDays:3,sceneMaxDays:14,sceneServiceFeeAmount:80000,sceneUpgradeRoundAmount:5000,transportPriceAmountPerKm:750,temporaryCompensationDailyAmount:50000,noCarCompensationDailyAmount:100000,restorationExitHours:72,lateReturnDailyAmount:100000,lateReturnGraceMinutes:60,refundWorkingDays:7} as const;
const {restorationExitHours,...continuing}=legacySegmentedCommercialPolicy;
export const segmentedCommercialPolicy={...continuing,commercialRevision:luxuryCommercialRevision,temporaryCompensationDailyAmount:0,noCarCompensationDailyAmount:0,restorationCalendarDays:7,restorationHolidayTreatment:'STATE_COUNCIL_HOLIDAY_PAUSE',incidentRateBasisPoints:3000,severeBreachMonths:2,ordinaryBreachAfterHours:72} as const;
const {sceneUpgradeRoundAmount,...dailyRentCommercialTerms}=segmentedCommercialPolicy;
export const dailyRentSegmentedCommercialPolicy={...dailyRentCommercialTerms,sceneDailyRentRoundAmount:10000} as const;
export function isCurrentLuxuryCommercialPolicy(source:any):boolean{const s=source?.finalPlanSnapshot?.mainCarSnapshot??source?.mainCarSnapshot??source;return (s?.segmentedPolicy?.commercialRevision??s?.commercialRevision)===luxuryCommercialRevision;}
export function isSegmentedMainCar(value:any):boolean{return(value?.finalPlanSnapshot?.mainCarSnapshot??value?.mainCarSnapshot??value)?.schema===segmentedMainCarSchema;}
export function mainCarScenePricingRule(source:any){
 const snapshot=source?.finalPlanSnapshot?.mainCarSnapshot??source?.mainCarSnapshot??source;
 return isSegmentedMainCar(snapshot)&&isCurrentLuxuryCommercialPolicy(snapshot)&&snapshot?.scenePolicy?.pricingRule===sceneDailyRentPricingRule?sceneDailyRentPricingRule:undefined;
}
export function mainCarSigningKind(source:any){return mainCarScenePricingRule(source)?dailyRentMainCarTemplateType:isCurrentLuxuryCommercialPolicy(source)?luxuryCommercialRevision:isSegmentedMainCar(source)?segmentedMainCarSchema:source===true||(source?.finalPlanSnapshot?.mainCarSnapshot??source?.mainCarSnapshot??source)?.schema==='LUXURY_MAINCAR_V1';}
