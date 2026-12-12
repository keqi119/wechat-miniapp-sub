import type {Db} from '../common/db';
import {monthlyBillingPolicy} from '../luxury-subscription/monthly-policy';
import {ensureNextMonthlyRent} from '../luxury-subscription/monthly-rent';

/** Recheck custody and credits in the locked transaction. Never initiate an actual payment. */
export async function scanMonthlyRent(db:Pick<Db,'serial'|'order'>,asOf:Date,stopped:()=>boolean,issue=ensureNextMonthlyRent){
 const result={created:0,failed:0};
 let cursor:string|undefined;
 const limit=100;
 while(!stopped()){
  const rows=await db.order.findMany({
   where:{businessKind:'LUXURY_MAINCAR',status:'ACTIVE',contractMode:'ELECTRONIC',
    finalPlanSnapshot:{path:['mainCarSnapshot','billingPolicy'],equals:monthlyBillingPolicy},...(cursor?{id:{gt:cursor}}:{})},
   orderBy:{id:'asc'},take:limit,select:{id:true,customerId:true,businessKind:true,finalPlanSnapshot:true}
  });
  for(const row of rows){
   if(stopped())return result;
   try{
    if(await db.serial(tx=>issue(tx,row,asOf)))result.created++;
   }catch{result.failed++;}
  }
  if(rows.length<limit)break;
  cursor=rows[rows.length-1].id;
 }
 return result;
}
