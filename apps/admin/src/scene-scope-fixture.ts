import assert from 'node:assert/strict';
import type {Route} from '@playwright/test';

export const fleet=[
 ['宾利','欧陆 GT W12',2020],['法拉利','Portofino',2018],['兰博基尼','Urus',2018],['宾利','添越',2021],
 ['法拉利','488 Spider',2018],['兰博基尼','Urus',2021],['保时捷','911',2023],['法拉利','Roma',2019],
 ['宾利','飞驰',2021],['迈凯伦','GT',2021],['法拉利','488 Spider',2019],['路特斯','Emira',2023],
].map(([brand,name,modelYear],i)=>({id:'m'+(i+1),brand,name,modelYear}));
const label=(id:string)=>{const m=fleet.find(x=>x.id===id)!;return m.brand+' '+m.name+' '+m.modelYear+'款';};

export function scopeFixture(mode=''){
 const automatic=mode==='automatic';
 const price={id:'v1',productId:'p1',configurationVersion:3,name:'欧陆 GT 主驾订阅',version:5,status:'PUBLISHED',vehicleIds:[],
  modelDefinitionIds:['m1'],mileagePerMonthKm:2000,months:3,businessKind:'LUXURY_MAINCAR',scarceVehicle:false,luxuryPricingModelId:'m1',
  revision:3,publishedBy:'reviewer',publishedAt:'2026-11-26',monthlyFeeAmount:4200000,excessMileagePriceAmount:1500,
  termMonthlyFees:{3:4200000,6:3900000,12:3600000},termDepositAmounts:{3:8400000,6:7800000,12:7200000}};
 const live={id:'o4',offerId:'family',modelDefinitionIds:['m1'],models:[fleet[0]],title:'宾利欧陆 GT W12 2020款 主驾订阅',description:'合成商品',
  productVersionId:'v1',vehicleIds:['c1'],conditionStandard:'交付前完成核验',yearMin:2020,yearMax:2020,category:'BUSINESS',
  version:4,revision:1,status:'PUBLISHED',catalogState:mode==='hidden'?'HIDDEN':'VISIBLE',canApply:false,
  policyDraft:{...(automatic?{stockMode:'MODEL'}:{}),sceneModelDefinitionIds:['m2','m3','m4','m5'],monthlyPolicyDocumentId:'doc1',scenePolicyDocumentId:'doc2',specialRestrictions:'限约定区域使用'}};
 const draft={...live,id:'o5',version:5,status:'DRAFT',revision:0,title:'保留运营改过的商品名',
  policyDraft:{...live.policyDraft,sceneModelDefinitionIds:['m2','m4','m5','m8']}};
 const offers=mode==='draft'?[draft,live]:[live],writes:{path:string;body:any}[]=[],requests:string[]=[];
 const base='/api/admin/luxury/',path=base+'maincar-offers',release=base+'maincar-releases/v1';
 let lostRead=false;
 function handler(route:Route){
  const req=route.request(),url=new URL(req.url()),p=url.pathname,q=url.searchParams;
  const row=offers[0],json=(value:unknown)=>route.fulfill({json:value});
  const fail=(message:string)=>route.fulfill({status:409,json:{error:{code:'REVISION_CONFLICT',message},requestId:'mock-revision'}});
  const list=(items:unknown[])=>json({items,total:items.length,page:1,pageSize:Number(q.get('pageSize')||20)});
  if(req.method()==='POST'){
   const body=req.postDataJSON();writes.push({path:p,body});
   if(p===path+'/'+row.id+'/scene-scope-drafts'){
    assert.deepEqual(Object.keys(body).sort(),['idempotencyKey','mode','productVersionId','revision','sceneModelDefinitionIds']);
    assert.equal(body.revision,row.revision);assert.equal(body.productVersionId,'v1');
    if(mode==='conflict')return fail('商品草稿已被其他人修改，请重新核对');
    const next={...row,id:'o'+(row.version+1),version:row.version+1,revision:0,status:'DRAFT',
     policyDraft:{...row.policyDraft,sceneModelDefinitionIds:body.sceneModelDefinitionIds}};
    offers.unshift(next);return json(next);
   }
   if(p===release){
    assert.equal(row.status,'DRAFT');assert.equal(body.planHash,'a'.repeat(64));
    assert.equal(body.stockMode,automatic?'MODEL':'SELECTED');
    if(mode==='publish-conflict')return fail('发布前车源已变化，请重新核对');
    if(mode==='publish-unknown'&&writes.filter(w=>w.path===release).length===1)
     return route.fulfill({status:503,json:{error:{code:'SERVICE_UNAVAILABLE',message:'发布响应中断'}}});
    live.catalogState='HISTORY';row.status='PUBLISHED';row.revision++;
    return json({id:row.id,productId:'p1',version:row.version,productVersionId:'v1',stockMode:body.stockMode,stockCount:1,planHash:body.planHash});
   }
   throw Error('Unexpected write '+p);
  }
  if(p==='/api/admin/products/p1')return json({id:'p1',revision:5,luxuryPricingModelId:'m1',versions:[price]});
  if(p==='/api/admin/products')return list([{id:'p1',luxuryPricingModelId:'m1',currentPricingVersionId:'v1',versions:[price]}]);
  if(p===path)return list(offers.filter(o=>!q.get('status')||o.status===q.get('status')));
  if(p.startsWith(path+'/')){
   const item=offers.find(v=>p===path+'/'+v.id);
   if(item&&mode==='publish-readback'&&item.status==='PUBLISHED'&&item.id!==live.id&&!lostRead){
    lostRead=true;return json({...item,policyDraft:live.policyDraft});
   }
   if(item)return json(mode==='bad-read'&&item.status==='DRAFT'?{...item,policyDraft:live.policyDraft}:item);
  }
  if(p==='/api/admin/model-definitions')return list(fleet);
  if(p===base+'maincar-stock/v1')return json({page:1,pageSize:20,total:1,productVersionId:'v1',offerVersionId:q.get('offerVersionId'),offerStatus:row.status,startDate:q.get('startDate'),throughDate:q.get('startDate'),
   items:[{vehicleId:'c1',title:'欧陆 GT W12',year:2020,ownerName:'合成合作方',associated:true,link:'ACTIVE',releaseAction:'KEEP',shared:true,excluded:false,blockers:[]}]});
  if(p===base+'scene-stock'){
   requests.push(url.search);
   const ids=q.get('modelIds')!.split(',');assert.ok(ids.length<=10);
   return json({startDate:q.get('startDate'),days:Number(q.get('days')),items:ids.map(id=>({
    modelId:id,label:label(id),registered:id==='m6'?0:1,available:id==='m6'?0:1,dailyRates:id==='m6'?[]:[200000]}))});
  }
  if(p===release){
   const ids=row.policyDraft.sceneModelDefinitionIds;
   return json({productId:'p1',productVersionId:'v1',priceVersion:5,priceStatus:'PUBLISHED',revision:3,
    baseId:row.id,baseVersion:row.version,baseRevision:row.revision,baseStatus:row.status,append:false,title:row.title,visible:mode!=='hidden',
    currentId:live.id,stockMode:automatic?'MODEL':'SELECTED',skipped:[],termMonthlyFees:price.termMonthlyFees,termDepositAmounts:price.termDepositAmounts,
    sceneModelDefinitionIds:mode==='wrong-plan'?['m1']:ids,allowedModels:ids.length,sceneModels:ids.map(label),conditionStandard:row.conditionStandard,
    documents:['已启用的月度里程约定','已启用的换用约定'],specialRestrictions:row.policyDraft.specialRestrictions,planHash:'a'.repeat(64),
    blockers:[],canPublish:mode!=='blocked',vehicles:[{id:'c1',title:'欧陆 GT W12',action:mode==='blocked'?'BLOCKED':'KEEP',
     blockers:mode==='blocked'?[{code:'INSURANCE',message:'请补齐履约车辆的保险资料'}]:[]}]});
  }
 }
 return {mode,offers,live,writes,requests,handler};
}
