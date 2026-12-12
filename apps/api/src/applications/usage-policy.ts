import {ensure} from '../common/errors';
import {snapshotUsagePolicy,isQuarterPolicy} from '../usage/policy';

/** The monthly product field remains nominal; quarterly settlement owns the total allowance. */
export async function snapshotApplicationUsagePolicy(tx:any,product:any,application:any,input:{mileagePerMonthKm:number;excessMileagePriceAmount:number}){
 const policy=await snapshotUsagePolicy(tx,product,application.luxuryPackageSnapshot,application.mainCarSnapshot);
 const nominalMonthlyKm=isQuarterPolicy(policy.policyVersion)?1500:policy.baseAllowanceKm;
 ensure(input.mileagePerMonthKm===nominalMonthlyKm&&input.excessMileagePriceAmount===policy.excessPriceAmount,409,'USAGE_POLICY','方案里程与已批准的产品计费规则不一致');
 return policy;
}
