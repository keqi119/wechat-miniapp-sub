import test from 'node:test';
import assert from 'node:assert/strict';
import {Db} from '../src/common/db';
import {monthlyBillingPolicy} from '../src/luxury-maincar/monthly-version';

const fees={3:3500000,6:3300000,12:3100000};
const deposits={3:7100001,6:4400400,12:6000000};
function frozen(months:3|6|12){
 return {schema:'LUXURY_MAINCAR_SEGMENTED_V1',billingPolicy:monthlyBillingPolicy,months,monthlyFeeAmount:fees[months],
  firstMonthRentFen:fees[months],depositKind:'FIXED',depositAmount:deposits[months],termMonthlyFees:fees,termDepositAmounts:deposits};
}
test('数据库只允许冻结档位对应的订阅月费和保证金，旧模式仍须符合双倍规则',{skip:process.env.NODE_ENV!=='test'},async()=>{
 const db=new Db({datasourceUrl:process.env.TEST_DATABASE_URL});
 // Exercise the installed constraint without creating a customer, order or subscription.
 const attempt=(main:object,deposit:number,months=6,fee=fees[6])=>db.$transaction(async tx=>{
  await tx.$executeRaw`CREATE TEMP TABLE "CheckFirstMonth" (LIKE "LuxurySubscription" INCLUDING CONSTRAINTS INCLUDING DEFAULTS) ON COMMIT DROP`;
  const source=JSON.stringify({schema:'LUXURY_SUBSCRIPTION_V1',mainCarSnapshot:main});
  return tx.$executeRaw`INSERT INTO "CheckFirstMonth"
   ("id","orderId","customerId","contractEffectiveAt","validUntil","monthlyFeeAmount","minimumPaidMonths",
    "availableMonths","depositRequiredAmount","snapshot","snapshotHash","updatedAt")
   VALUES('sample','order','customer',now(),now()+interval '1 year',${fee},3,${months},${deposit},${source}::jsonb,repeat('a',64),now())`;
 });
 const blocked=(error:any)=>error?.meta?.code==='23514'&&String(error.meta.message).includes('LuxurySubscription_shape_check');
 try{
  const old={depositKind:'TWO_MONTHS'};
  assert.equal(await attempt(old,fees[6]*2),1);
  await assert.rejects(attempt(old,deposits[6]),blocked);
  for(const months of [3,6,12] as const){
   const main=frozen(months);
   assert.equal(await attempt(main,deposits[months],months,fees[months]),1);
   await assert.rejects(attempt(main,fees[months]*2,months,fees[months]),blocked);
  }
  const s=frozen(6);
  for(const patch of [{billingPolicy:undefined},{schema:'OTHER'},{depositKind:'TWO_MONTHS'},{depositAmount:1},
   {months:3},{monthlyFeeAmount:1},{firstMonthRentFen:1},{termMonthlyFees:null},{termDepositAmounts:null},
   {termDepositAmounts:{...deposits,6:String(deposits[6])}},{termDepositAmounts:{3:1,12:1}},{termMonthlyFees:{...fees,6:1}}]){
   await assert.rejects(attempt({...s,...patch},deposits[6]),blocked);
  }
  await assert.rejects(attempt({...s,depositAmount:0,termDepositAmounts:{...deposits,6:0}},0),blocked);
  await assert.rejects(attempt({...s,depositAmount:2147483647,termDepositAmounts:{...deposits,6:2147483647}},2147483647),blocked);
  await assert.rejects(attempt(s,deposits[6],3),blocked);
  await assert.rejects(attempt(s,deposits[6],6,fees[3]),blocked);
 }finally{await db.$disconnect();}
});
