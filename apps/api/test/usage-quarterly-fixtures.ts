import {snapshotUsagePolicy} from '../src/usage/policy';
import {buildPackageSnapshot} from '../src/luxury/policy';
export const quarterlyProduct={productVersionId:'luxury-product',configurationVersion:2,monthlyFeeAmount:2999900,months:3,minimumTermMonths:3,mileagePerMonthKm:1500,excessMileagePriceAmount:175};
export const quarterlyPackage=buildPackageSnapshot({id:'package-version',packageId:'package',version:1,title:'Luxury',description:'Synthetic',productVersionId:'luxury-product',vehicleIds:['car']},quarterlyProduct);
export const quarterlyTemplate='每 {{quarterMonths}} 个服务月共 {{quarterAllowanceKm}} 公里，不按月清零，超额 {{excessPriceYuan}} 元/公里，归还保留本季度全部额度。';
export const quarterlyDocument={id:'quarter-policy',type:'usage-policy-luxury-quarter-v1',status:'PUBLISHED',confirmedAt:new Date(),confirmedBy:'reviewer',version:1,content:quarterlyTemplate};
export async function quarterlyTerms(){const policy=await snapshotUsagePolicy({legalDocument:{findFirst:async()=>quarterlyDocument}} as any,quarterlyProduct,quarterlyPackage);return{startDate:'2024-01-31',monthlyFeeAmount:2999900,depositAmount:6000000,months:3,mileagePerMonthKm:1500,excessMileagePriceAmount:175,luxuryPackageSnapshot:quarterlyPackage,usagePolicyVersion:policy.policyVersion,usagePolicy:policy};}
