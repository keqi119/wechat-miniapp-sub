export type ProductWarehouseBusiness='STANDARD_SUBSCRIPTION'|'LUXURY'|'UNCLASSIFIED';
type ProductWithVersions={versions?:unknown};

export function productBusiness(product:ProductWithVersions):ProductWarehouseBusiness{
 const versions=product.versions;
 if(!Array.isArray(versions)||!versions.length)return 'UNCLASSIFIED';
 const kind=versions[0]?.businessKind;
 if(!versions.every(version=>version?.businessKind===kind))return 'UNCLASSIFIED';
 if(kind==='STANDARD_SUBSCRIPTION')return kind;
 if(kind==='LUXURY_MAINCAR'||kind==='LUXURY_LEGACY')return 'LUXURY';
 return 'UNCLASSIFIED';
}

export function requireProductBusiness<T extends ProductWithVersions>(product:T,expected:ProductWarehouseBusiness):T{
 if(productBusiness(product)!==expected)throw Error('此产品不属于当前业务，请从对应的产品仓库打开。');
 return product;
}

const warehouseRoutes:Record<ProductWarehouseBusiness,string>={
 STANDARD_SUBSCRIPTION:'#product-warehouse',
 LUXURY:'#luxury-product-warehouse',
 UNCLASSIFIED:'#product-unclassified',
};
export function productWarehouseHref(business:ProductWarehouseBusiness,id?:string){
 return warehouseRoutes[business]+(id?'?'+new URLSearchParams({record:id,view:'details'}):'');
}

export function productWarehouseQuery(business:ProductWarehouseBusiness,{page,keyword,status}:{page:number;keyword:string;status:string}){
 const params=new URLSearchParams({businessKind:business,page:String(page),pageSize:'20'});
 if(keyword)params.set('keyword',keyword);
 if(status)params.set('latestStatus',status);
 return '/admin/products?'+params;
}
