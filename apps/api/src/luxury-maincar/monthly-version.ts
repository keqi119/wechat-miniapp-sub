import {ensure} from '../common/errors';

export const monthlyExitRule='CONFIRMED_30D_V1' as const;
export const sharedMileageRule='SHARED_30D_V1' as const;
export const monthlyBillingPolicy='MAINCAR_30D_PREPAID_V1' as const;
export function monthlyTermMonths(value:unknown):3|6|12{
 ensure(value===3||value===6||value===12,400,'MONTHLY_TERM','主驾订阅周期仅可选择 3、6 或 12 个月');
 return value;
}
