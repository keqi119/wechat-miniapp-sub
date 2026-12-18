type Link={productVersionId:string;visible:boolean;status:string;subscriptionPlan:{active:boolean};productVersion:{version:number;status:string}};

export function supplyLink(price:{id:string;version:number},links:Link[]){
 const exact=links.find(link=>link.productVersionId===price.id);
 const current=exact??links.filter(link=>link.productVersion.version<price.version).sort((a,b)=>b.productVersion.version-a.productVersion.version)[0];
 if(!current)return 'MISSING';
 if(!current.visible||current.status==='WITHDRAWN'||current.status==='REMOVED')return 'STOPPED';
 if(current.status==='DRAFT')return 'DRAFT';
 if(current.status!=='PUBLISHED'||!current.subscriptionPlan.active||current.productVersion.status!=='PUBLISHED')return 'STOPPED';
 return exact?'ACTIVE':'PREVIOUS';
}

export function releaseStockAction(price:{id:string;version:number},links:Link[],explicit:boolean){
 const target=links.find(row=>row.productVersionId===price.id);
 const prior=links.filter(row=>row.productVersion.version<price.version).sort((a,b)=>b.productVersion.version-a.productVersion.version)[0];
 // A draft on the target IS an explicit selection. Never reactivate a listing
 // that was hidden, withdrawn or removed. Do not turn on the shared VIN switch.
 if(target){
  if(!target.visible)return 'BLOCKED';
  if(target.status==='DRAFT'&&!target.subscriptionPlan.active)return 'PUBLISH';
  if(target.status==='PUBLISHED'&&target.subscriptionPlan.active)return 'KEEP';
  return 'BLOCKED';
 }
 if(prior&&(!prior.visible||prior.status!=='PUBLISHED'))return 'BLOCKED';
 if(prior?.subscriptionPlan.active&&prior.productVersion.status==='PUBLISHED')return 'CREATE';
 // A suspended price can leave an inactive legacy plan. Only an express choice
 // on the new offer draft may authorize a new link. The old one stays untouched.
 if(explicit&&(!prior||prior.productVersion.status==='SUSPENDED'))return 'CREATE';
 return 'BLOCKED';
}
