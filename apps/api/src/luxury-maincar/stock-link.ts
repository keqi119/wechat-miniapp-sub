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
