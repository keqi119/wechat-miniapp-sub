import type {Prisma} from '@prisma/client';
import {customerInsuredVersions,coverageLabels} from '../insurance/delivery-coverage';
import {supplyWindow,type CoverageProof} from '../luxury-maincar/model-supply';
import {shanghaiDay} from '../usage/rules';

// Reuse evidence from this transaction's model-stock check. Individually
// linked inventory must pass the same full-window test before disclosure.
export async function checkoutCoverage(tx:Prisma.TransactionClient,carIds:string[],day:string,proof:CoverageProof,now=new Date()){
 const {startsAt,endsAt}=supplyWindow(day,now);
 const ids=new Set<string>();
 for(const id of carIds){
  const versions=proof.get(id)??await customerInsuredVersions(tx,id,startsAt,endsAt);
  if(!versions?.length)continue;
  proof.set(id,versions);
  for(const v of versions)ids.add(v);
 }
 const policies=ids.size?await tx.insurancePolicyVersion.findMany({
  where:{id:{in:[...ids]}},
  select:{id:true,insurerSnapshot:true,status:true,coverageItems:true,policyType:true,policy:{select:{insurer:true}}}
 }):[];
 const items=new Map(policies.map(p=>[p.id,{insurer:p.insurerSnapshot||p.policy.insurer,kinds:coverageLabels(p)}]));
 return (id:string)=>{
  const versions=proof.get(id);
  if(!versions?.length)return null;
  const lines=[];
  for(const version of versions){
   const item=items.get(version);
   if(!item||!item.kinds.length)return null;
   lines.push(item);
  }
  // The legacy date pair labels 30 billing days. Precise start/end instants travel
  // outside the selection fingerprint and are rechecked on every command.
  return {startDay:day,throughDay:shanghaiDay(new Date(Date.parse(day+'T00:00:00+08:00')+30*86400000-1)),lines};
 };
}
