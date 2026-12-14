import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import {hash} from '../common/data';
import {ensure} from '../common/errors';

const brandNames={
 法拉利:['法拉利','Ferrari'],
 兰博基尼:['兰博基尼','Lamborghini'],
 劳斯莱斯:['劳斯莱斯','Rolls-Royce'],
 宾利:['宾利','Bentley'],
 奔驰:['奔驰','梅赛德斯-奔驰','Mercedes-Benz'],
};
export const blindBoxLaunchBrands=Object.values(brandNames).flat();
type LaunchKey='PERFORMANCE'|'BUSINESS';
type Row=readonly [number,LaunchKey,string,keyof typeof brandNames,number,string,string?];
type Plan={launchRoster:readonly Row[];packages:readonly Readonly<{key:LaunchKey;name:string;monthlyFen:number}>[]};

// Private launch data is required for new reviews only. Historical orders keep their snapshots.
export function approvedLaunch(digest:string,read:()=>string){
 let verified:Plan|undefined;
 return ()=>{
  if(verified)return verified;
  let plan:Plan|undefined;
  try{plan=JSON.parse(read());}catch{/* Never leak local paths or file contents. */}
  ensure(plan&&hash(plan)===digest&&Array.isArray(plan.launchRoster)&&plan.launchRoster.length>0&&
   Array.isArray(plan.packages)&&plan.packages.length===2&&
   ['PERFORMANCE','BUSINESS'].every(k=>plan.packages.some(p=>p.key===k&&Number.isSafeInteger(p.monthlyFen)&&p.monthlyFen>0)&&plan.launchRoster.some(r=>r[1]===k)),
   409,'BLIND_BOX_LAUNCH_UNAVAILABLE','尚未载入已核定的抽卡车型和定价，或版本不符，请核对发布资料');
  for(const group of [plan.launchRoster,plan.packages]){for(const row of group)Object.freeze(row);Object.freeze(group);}
  verified=Object.freeze(plan);
  return verified;
 };
}
const release=approvedLaunch('03e79a7ce9f5ac241e9b8f0bd544d5acbab1fef1203c2116e5bcbc43cf820236',()=>readFileSync(join(__dirname,'approved-launch.json'),'utf8'));
type CatalogModel={id:string;brand:string;name:string;modelYear:number|null};
const modelName=(name:string)=>name.normalize('NFKD').replace(/\p{Mark}/gu,'').toLowerCase().replace(/[\s_\-]/g,'');

export function buildBlindBoxLaunchReview(catalog:readonly CatalogModel[],groupAcrossYears=false){
 const indexed=catalog.map(({id,brand,name,modelYear})=>({id,modelYear,brand:modelName(brand),name:modelName(name)}));
 const {packages,launchRoster}=release();
 return packages.map(pkg=>({
  ...pkg,status:'REVIEW_REQUIRED' as const,validityMonths:12,minimumMonths:3,minimumSegmentMonths:1,
  depositFen:pkg.monthlyFen*2,minimumRentFen:pkg.monthlyFen*3,kilometersPerMonth:1500,excessMileageFen:1500,
  models:launchRoster.filter(([,key])=>key===pkg.key).map(([reference,,groupKey,brand,year,label,alias])=>{
   const labels=[label,...(alias?[alias]:[])].map(modelName);
   const variants=brandNames[brand].map(modelName);
   const candidateModelIds=indexed.filter(model=>{
    if(!variants.includes(model.brand)||(!groupAcrossYears&&model.modelYear!==year))return false;
    const name=model.name;
    return labels.some(label=>name===label||variants.some(variant=>name===variant+label));
   }).map(model=>model.id).sort();
   return {reference,groupKey,brand,year,label,scarce:groupKey==='STO',candidateModelIds};
  }),
 }));
}
