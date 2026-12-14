import {canonicalHash} from '../customers/types';
import {isSegmentedMainCar,type MainCarSnapshot} from './policy';
import {catalogSnapshot} from './views';

type DisplayTerm={months:number;monthlyFeeAmount:number;depositAmount:number};
const periods=[3,6,12];

function termsKey(s:MainCarSnapshot){
 // A price-only version is comparable only when all other frozen conditions match.
 const {months,version,productHash,snapshotHash,depositAmount,offerVersionId,monthlyFeeAmount,productVersionId,...terms}=s;
 return canonicalHash(terms);
}

function eligible(s:MainCarSnapshot|null):s is MainCarSnapshot{
 return !!s&&isSegmentedMainCar(s)&&!s.termMonthlyFees&&!s.billingPolicy&&periods.includes(s.months);
}

/** Display-only. No synthetic application hashes, version ids or refreshed contract snapshots. */
export async function publishedTermMap(tx:any,rows:any[]){
 const result=new Map<string,DisplayTerm[]>(),heads=new Map<string,MainCarSnapshot>();
 for(const row of rows){
  if(row.status!=='PUBLISHED')continue;
  const s=catalogSnapshot(row);
  if(eligible(s)&&(!heads.has(row.offerId)||heads.get(row.offerId)!.version<s.version))heads.set(s.offerId,s);
 }
 if(!heads.size)return result;
 const groups=new Map<string,any[]>();
 const candidates=await tx.mainCarOfferVersion.findMany({
  where:{offerId:{in:[...heads.keys()]},status:'PUBLISHED'},
  select:{id:true,offerId:true,status:true,snapshot:true,version:true,productVersionId:true,
   productVersion:{select:{id:true,productId:true,businessKind:true,configurationVersion:true,status:true,months:true,monthlyFeeAmount:true,termMonthlyFees:true}}}
 });
 for(const row of candidates){
  if(row.status!=='PUBLISHED'||!heads.has(row.offerId))continue;
  const group=groups.get(row.offerId)??[];
  group.push(row);groups.set(row.offerId,group);
 }
 for(const [id,head] of heads){
  const group=groups.get(id)?.sort((a,b)=>b.version-a.version);
  if(!group||group[0]?.id!==head.offerVersionId)continue;
  const productId=group[0].productVersion?.productId,policy=termsKey(head);
  if(!productId)continue;
  const byTerm=new Map<number,DisplayTerm>(),seen=new Set<number>();
  for(const row of group){
   const p=row.productVersion,s=catalogSnapshot(row);
   // Never reach behind an intervening replacement of the product or its terms.
   if(!eligible(s)||termsKey(s)!==policy||p?.productId!==productId||p.termMonthlyFees!=null)break;
   if(seen.has(s.months))continue;
   seen.add(s.months);
   if(p.status!=='PUBLISHED'||p.id!==s.productVersionId||p.id!==row.productVersionId||
      p.businessKind!=='LUXURY_MAINCAR'||p.configurationVersion!==3||p.months!==s.months||p.monthlyFeeAmount!==s.monthlyFeeAmount)continue;
   byTerm.set(s.months,{months:s.months,monthlyFeeAmount:s.monthlyFeeAmount,depositAmount:s.depositAmount});
  }
  if(!byTerm.has(head.months)||byTerm.size<2)continue;
  const derived=[...byTerm.values()].sort((a,b)=>a.months-b.months);
  if(derived.every((v,i)=>!i||v.monthlyFeeAmount<derived[i-1].monthlyFeeAmount))result.set(head.offerVersionId,derived);
 }
 return result;
}
