import type {Db} from '../common/db';
import {audit} from '../common/data';
import {classifyApplication,classifyOrder} from './policy';
import {productVersionInclude} from '../products/types';
import {classifyProduct,hasHistoricalListing,packageSources,verifiedVirtualPlan} from './product';
import {applicationSource,verifyApplicationProducts} from './repository';

type Result={id:string,resource:'application'|'order'|'productVersion',businessKind:string|null,outcome:'PENDING_REVIEW'|'ELIGIBLE'|'APPLIED'|'ALREADY_CLASSIFIED'};
export async function reviewHistoricalScope(db:Db,apply:boolean,emit:(row:Result)=>void){
 for(const resource of ['productVersion','application','order'] as const){
  let after:string|undefined;
  for(;;){
   // Bound each transaction to a single page. Every decision uses the source read in that transaction.
   const rows:Result[]=await db.serial(async tx=>{
    const query={where:after?{id:{gt:after}}:{},take:100,orderBy:{id:'asc' as const}};
    const items:any[]=resource==='productVersion'?await tx.productVersion.findMany({...query,include:{...productVersionInclude,mainCarOffers:{select:{id:true},take:1},listings:{include:{vehicle:true,subscriptionPlan:true}},plans:{where:{vehicle:{virtualAcceptanceScopeId:{not:null}}},include:{listing:true,vehicle:{select:{id:true,virtualAcceptanceScopeId:true}}}}}}):resource==='application'?await tx.application.findMany({...query,select:applicationSource}):
      await tx.order.findMany({...query,select:{id:true,customerId:true,businessKind:true,originAppId:true,finalPlanSnapshot:true,application:{select:applicationSource}}});
    const refs=resource==='productVersion'?await packageSources(tx,items.map(row=>row.id)):null;
    const confirmations=resource==='productVersion'?undefined:await verifyApplicationProducts(tx,items.map(item=>resource==='application'?item:item.application));
    const page:Result[]=[];
    for(const item of items){
     let kind;
     if(resource==='productVersion'){
      const packages=refs!.get(item.id)||[];
      if(item.plans?.length){
       const verified=item.plans.length===1&&await verifiedVirtualPlan(tx,item.plans[0]);
       kind=verified&&classifyProduct(item,packages,true)==='STANDARD_SUBSCRIPTION'?'STANDARD_SUBSCRIPTION':null;
      }else{
       kind=classifyProduct(item,packages,item.listings.some((listing:any)=>hasHistoricalListing({...listing.subscriptionPlan,listing,productVersion:item},listing.vehicle)));
      }
     }else{kind=resource==='application'?classifyApplication(item,confirmations):classifyOrder(item,confirmations);}
     let outcome:Result['outcome']=kind?(item.businessKind?'ALREADY_CLASSIFIED':'ELIGIBLE'):'PENDING_REVIEW';
     if(apply&&kind&&outcome==='ELIGIBLE'){
      const args={where:{id:item.id,businessKind:null},data:{businessKind:kind}};
      const changed=resource==='productVersion'?await tx.productVersion.updateMany(args):resource==='application'?await tx.application.updateMany(args):await tx.order.updateMany(args);
      if(changed.count!==1)throw new Error('Historical provenance changed during review');
      await audit(tx,'business-scope-backfill','CLASSIFY_BUSINESS_SCOPE',resource,item.id,{businessKind:kind},'SYSTEM');
      outcome='APPLIED';
     }
     page.push({id:item.id,resource,businessKind:kind,outcome});
    }
    return page;
   });
   for(const row of rows)emit(row);
   if(rows.length<100)break;
   after=rows.at(-1)!.id;
  }
 }
}
