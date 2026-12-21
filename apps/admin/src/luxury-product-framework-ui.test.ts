import {scopeFixture} from './scene-scope-fixture.ts';
import test,{before,after} from 'node:test';
import assert from 'node:assert/strict';
import {fileURLToPath} from 'node:url';
import {mkdir} from 'node:fs/promises';
import {build} from 'vite';
import {chromium,expect,type Browser,type Page} from '@playwright/test';
let browser:Browser,output:{fileName:string;code?:string;source?:string;isEntry?:boolean}[];
const version={id:'v1',productId:'p1',version:1,revision:1,name:'合成主驾产品',status:'PUBLISHED',businessKind:'LUXURY_MAINCAR',configurationVersion:1,publishedBy:'reviewer',publishedAt:'2026-11-26',monthlyFeeAmount:2450000,excessMileagePriceAmount:725,energyDescription:'能源费用据实自理',conditions:'合成适用条件',vehicleIds:[],modelDefinitionIds:['m1'],scarceVehicle:undefined as boolean|undefined};
const offer={id:'o1',offerId:'offer1',version:1,revision:1,title:'合成主驾商品',status:'DRAFT',description:'合成资料',category:'BUSINESS',yearMin:2026,yearMax:2026,conditionStandard:'合成车况',productVersionId:'v1',modelDefinitionIds:['m1'],vehicleIds:['c1'],policyDraft:{conditionLimits:{allowFireDamage:false,allowFloodDamage:false,allowStructuralDamage:false},specialRestrictions:'无',sceneModelDefinitionIds:[] as string[]}};
before(async()=>{
 const entry=`import React from 'react';import {createRoot} from 'react-dom/client';import {api} from '/src/core';import {LuxuryDocumentLibrary} from '/src/luxury/document-library';import {ProductCatalog} from '/src/luxury/product-catalog';import {LuxuryInventoryPage} from '/src/luxury/inventory';import {LuxuryProductWorkbench} from '/src/luxury/products';import '/src/style.css';import '/src/domain-ui.css';import '/src/ninda-brand.css';api.setSession({user:{id:'staff',username:'synthetic',role:'OPERATIONS',permissions:sessionStorage.getItem('scope-permissions')?JSON.parse(sessionStorage.getItem('scope-permissions')):sessionStorage.getItem('mock-read-only')?['luxury.read','legal-documents.read']:['*']},csrfToken:'mock'});const key=location.hash.slice(1).split('?')[0];createRoot(document.getElementById('root')).render(<main style={{padding:20}}>{key==='legal-documents'?<LuxuryDocumentLibrary productType='LUXURY_SUBSCRIPTION' writable refresh={()=>{}}/>:key==='luxury-inventory'?<LuxuryInventoryPage/>:key.endsWith('-catalog')?<ProductCatalog draw={key==='luxury-draw-catalog'}/>:<LuxuryProductWorkbench center={location.hash.includes('center=1')}/>}</main>);`;
 const result=await build({configFile:false,root:fileURLToPath(new URL('..',import.meta.url)),logLevel:'silent',define:{'import.meta.env.VITE_API_BASE_URL':JSON.stringify('/api')},plugins:[{name:'luxury-framework-test',resolveId:id=>id==='virtual:framework.tsx'?id:undefined,load:id=>id==='virtual:framework.tsx'?entry:undefined}],build:{write:false,minify:false,rolldownOptions:{input:'virtual:framework.tsx'}}});
 output=((Array.isArray(result)?result[0]:result) as {output:typeof output}).output;
 browser=await chromium.launch({headless:true}).catch((error:Error)=>{if(!error.message.includes("Executable doesn't exist"))throw error;return chromium.launch({channel:'chrome',headless:true});});
});
after(async()=>{await browser?.close();});
async function fixture(hash='#luxury-product-workbench',calendar?:{posted:Record<string,unknown>[];published?:boolean;failAfterPost?:boolean},options:{r8?:unknown;reads?:string[];intakeRights?:string[];scope?:ReturnType<typeof scopeFixture>;draftStock?:boolean;yearChoice?:'append'|'mismatch';release?:{calls:any[];reads:number;mode:string};catalogState?:any;catalogCalls?:any[];versionChanges?:any[];wrongPricingRead?:boolean;pool?:any;album?:any;documents?:any[];failOnce?:string;offers?:typeof offer[];failDocuments?:boolean;failOffers?:boolean;versions?:typeof version[];pricingProducts?:{id:string;versions:typeof version[]}[];pricePosts?:unknown[];pricingDraftPosts?:Record<string,unknown>[];failPriceReadback?:boolean;offerPosts?:unknown[];scenes?:unknown[];packageWrites?:any[];packageHistory?:any[];drawChecks?:{gates:{catalog:boolean;transactions:boolean};documentOptions?:unknown;blockers?:unknown[];publicId?:string};r4Writes?:unknown[];docPosts?:{path:string;keys:string[]}[];readiness?:unknown}={}){
 const page=await browser.newPage();page.setDefaultTimeout(5000);
 const saved:unknown[]=[],failures=new Set(options.failOnce?[options.failOnce]:[]);
 const packageBase='/api/admin/luxury/blind-box/packages';
 const packageModel={reference:7,brand:'兰博基尼',label:'Urus',year:2018,scarce:false,candidateModelIds:['m1']};
 let packageVersion:any=options.packageHistory?.[0]??null;
 if(options.intakeRights)await page.addInitScript(list=>sessionStorage.setItem('scope-permissions',JSON.stringify(list)),options.intakeRights);
 if(options.scope&&['readonly','save-only'].includes(options.scope.mode)){
  const permissions=['products.read','luxury.read','model-definitions.read','goods.read','vehicles.read','legal-documents.read'];
  if(options.scope.mode==='save-only')permissions.push('luxury.write');
  await page.addInitScript(list=>sessionStorage.setItem('scope-permissions',JSON.stringify(list)),permissions);
 }
 let newOffer:typeof offer|undefined;
 await page.route('**/*',route=>{const req=route.request(),url=new URL(req.url());assert.equal(url.origin,'https://luxury-framework.test');
  if(req.method()==='GET')options.reads?.push(url.pathname);
  if(options.scope){const handled=options.scope.handler(route);if(handled)return handled;}
  if(!options.album&&req.method()==='GET'&&/^\/api\/admin\/luxury\/product-versions\/(?:v[0-9]+|draft-gt)\/album$/.test(url.pathname))
   return route.fulfill({json:{scopeKey:'gt',models:[{id:'m1',brand:'宾利',name:'欧陆 GT',modelYear:2020}],revision:1,preset:null,published:null,draft:null}});
  if(!options.album&&url.pathname===packageBase+'/PERFORMANCE/album'&&req.method()==='GET')
   return route.fulfill({json:{scopeKey:'c'.repeat(64),packageKey:'PERFORMANCE',revision:0,models:[],draft:null,preset:null,published:null}});
  if(url.pathname.startsWith(packageBase+'/PERFORMANCE/album/images/'))
   return route.fulfill({contentType:'image/png',body:Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jZQAAAABJRU5ErkJggg==','base64')});
  if(options.album&&(url.pathname.startsWith('/api/admin/luxury/product-versions/v1/album')||
    url.pathname.startsWith(packageBase+'/PERFORMANCE/album'))){
   const state=options.album;
   if(req.method()==='POST'){
    const body=req.postDataJSON(),action=url.pathname.split('/').pop();
    assert.equal(body.scopeKey,state.scopeKey);assert.equal(body.expectedRevision,state.revision);assert.ok(body.idempotencyKey);
    state.revision++;
    if(action==='draft')state.draft=body.content;
    else if(action==='publish'){state.published=state.draft;state.publishedRevision=state.revision;state.publishedAt='2026-12-13T07:00:00Z';}
    else{assert.equal(action,'withdraw');state.published=null;state.publishedRevision=null;state.publishedAt=null;}
   }
   return route.fulfill({json:state});
  }
  if(options.packageWrites&&req.method()==='POST'&&url.pathname.startsWith(packageBase+'/PERFORMANCE/versions')){
   const input=req.postDataJSON();options.packageWrites.push(input);
   if(options.packageHistory&&/\/(?:suspend|resume)$/.test(url.pathname)){
    const target=options.packageHistory.find(v=>url.pathname.endsWith('/'+v.id+'/'+url.pathname.split('/').pop()));
    const head=options.packageHistory.find(v=>v.status!=='DRAFT');
    assert.ok(target&&head);assert.equal(input.revision,target.revision);assert.equal(input.salesVersionId,head.id);
    assert.equal(input.confirmed,true);assert.ok(input.idempotencyKey);
    assert.deepEqual(Object.keys(input).sort(),['confirmed','idempotencyKey','reason','revision','salesVersionId']);
    target.status=url.pathname.endsWith('/resume')?'PUBLISHED':'SUSPENDED';target.revision++;
    return route.fulfill({json:target});
   }
   if(!packageVersion||packageVersion.status==='RETIRED')packageVersion={id:'box1',packageKey:'PERFORMANCE',version:(packageVersion?.version??0)+1,revision:0,status:'DRAFT',name:'性能超跑',monthlyFen:3523400,depositFen:7046800,minimumRentFen:10570200,kilometersPerMonth:1500,configuration:{name:'性能超跑',monthlyFen:3523400,kilometersPerMonth:1500,poolMappings:[],designatedModelIds:[],documents:{},ruleVersionId:input.ruleVersionId}};
   else packageVersion={...packageVersion,revision:1,configuration:input.configuration};
   return route.fulfill({json:packageVersion});
  }
  if(calendar&&req.method()==='POST'&&url.pathname==='/api/admin/legal-documents'){const body=req.postDataJSON();calendar.posted.push(body);const row={...body,id:'calendar-draft',status:'DRAFT'};saved.push(row);return calendar.failAfterPost?route.abort('failed'):route.fulfill({json:row});}
  if(options.versionChanges&&req.method()==='POST'&&/^\/api\/admin\/products\/p1\/versions\/pv2\/(suspend|resume)$/.test(url.pathname)){
   const body=req.postDataJSON();options.versionChanges.push(body);
   const row=options.versions!.find(v=>v.id==='pv2')!;assert.equal(body.revision,row.revision);
   row.status=url.pathname.endsWith('/suspend')?'SUSPENDED':'PUBLISHED';row.revision++;
   return route.fulfill({json:row});
  }
  if(options.pricingDraftPosts&&req.method()==='PATCH'&&url.pathname==='/api/admin/products/p1/versions/draft-gt'){
   const body=req.postDataJSON();options.pricingDraftPosts.push(body);
   const updated={...options.versions![0],...body,revision:body.revision+1,status:'DRAFT',id:'draft-gt',productId:'p1'};
   if(!options.wrongPricingRead)options.versions![0]=updated;
   return route.fulfill({json:updated});
  }
  if(options.pricingDraftPosts&&req.method()==='POST'&&url.pathname==='/api/admin/products/p1/versions'){
   const body=req.postDataJSON();options.pricingDraftPosts.push(body);
   if(options.yearChoice){
    const updated={...body,id:'draft-gt',revision:6,productId:'p1',version:2,status:'DRAFT'};
    options.versions!.unshift(options.yearChoice==='mismatch'?{...updated,modelDefinitionIds:['m1']}:updated);
    return route.fulfill({json:updated});
   }
   return route.fulfill({json:{id:'source-price-draft',productId:'p1',status:'DRAFT',...body}});
  }
  if(options.pricePosts&&req.method()==='POST'&&url.pathname==='/api/admin/products/p1/publish'){
   const body=req.postDataJSON();options.pricePosts.push(body);
   const draft=options.versions!.find(row=>row.id===body.versionId)!;
   assert.equal(draft.revision,body.revision);Object.assign(draft,{status:'PUBLISHED',publishedBy:'staff',publishedAt:'2026-12-04',revision:draft.revision+1});
   return route.fulfill({json:draft});
  }
  if(options.offerPosts&&req.method()==='POST'&&url.pathname==='/api/admin/luxury/maincar-offers'){
   const body=req.postDataJSON();options.offerPosts.push(body);
   newOffer={...offer,...body,id:'o2',version:2,revision:1};
   return route.fulfill({json:newOffer});
  }
  if(options.docPosts&&req.method()==='POST'){
   options.docPosts.push({path:url.pathname,keys:Object.keys(req.postDataJSON())});return route.fulfill({json:{items:[]}});
  }
  if(options.r4Writes&&req.method()==='POST'&&url.pathname==='/api/admin/luxury/maincar/r7/document-drafts'){
   options.r4Writes.push(req.postDataJSON());return route.fulfill({json:{items:options.documents}});
  }
  if(url.pathname==='/api/admin/luxury/catalog-settings'&&req.method()==='POST'){
    const body=req.postDataJSON();options.catalogCalls!.push(body);
    const {idempotencyKey,...data}=body;
    options.catalogState={...data,revision:body.revision+1};return route.fulfill({json:options.catalogState});
  }
  if(options.release&&url.pathname==='/api/admin/luxury/maincar-releases/v1'){
    const data=options.release,base=options.offers![0] as any,price=options.versions![0] as any;
    if(req.method()==='POST'){
      data.calls.push(req.postDataJSON());
      return route.fulfill({json:{id:'r8-copy',version:5,productId:'p1',productVersionId:'v1',stockCount:2,visible:false,stockMode:'MODEL',documentRelease:'R8',r8FromOfferVersionId:base.id,planHash:'c'.repeat(64)}});
    }
    if(url.searchParams.get('r8FromOfferVersionId')!==base.id||data.mode==='inactive')
      return route.fulfill({status:409,json:{error:{message:'请先核对已启用的主驾合同 R8'}}});
    return route.fulfill({json:{
      productId:'p1',productVersionId:'v1',revision:1,title:base.title,priceVersion:1,priceStatus:'PUBLISHED',
      r8FromOfferVersionId:base.id,baseId:base.id,currentId:base.id,baseVersion:4,baseRevision:1,baseStatus:'PUBLISHED',visible:false,
      stockMode:'MODEL',skipped:[],append:true,vehicles:base.vehicleIds.map((id:string,i:number)=>({id,title:'合成实车 '+(i+1),action:'KEEP',blockers:[]})),
      documentRelease:'R8',allowedModels:1,sceneModelDefinitionIds:[data.mode==='tampered'?'another':'m1'],sceneModels:['测试车型 2018 款'],
      documents:['里程政策 · 第 1 版','场景政策 · 第 2 版'],conditionStandard:base.conditionStandard,specialRestrictions:base.policyDraft.specialRestrictions,
      termMonthlyFees:price.termMonthlyFees,termDepositAmounts:price.termDepositAmounts,planHash:'c'.repeat(64),canPublish:true,blockers:[],
    }});
  }
  if(options.release&&url.pathname==='/api/admin/luxury/maincar-offers/r8-copy'){
    const data=options.release,base=options.offers![0],documentRelease=++data.reads===1?null:'R8';
    return route.fulfill({json:{...base,id:'r8-copy',version:5,documentRelease}});
  }
  if(options.release&&url.pathname==='/api/admin/luxury/maincar-releases/draft-gt'){
   const data=options.release,draft=options.versions![0] as any;
   if(req.method()==='POST'){
    data.calls.push(req.postDataJSON());draft.status='PUBLISHED';draft.revision=7;draft.publishedBy='maker';draft.publishedAt='2026-12-16';
    return route.fulfill({json:{id:'o3',productId:'p1',productVersionId:'draft-gt',stockCount:1,visible:false,planHash:'a'.repeat(64)}});
   }
   const blocked=data.mode==='blocked',model=url.searchParams.get('stockMode')==='MODEL';
   const matching=data.mode==='match';
   return route.fulfill({json:{
    productId:'p1',productVersionId:'draft-gt',revision:6,title:'合成主驾商品',priceVersion:2,priceStatus:'DRAFT',baseId:'o2',currentId:'o2',baseVersion:2,baseStatus:'PUBLISHED',visible:false,
    ...(matching?{stockMode:model?'MODEL':'SELECTED',skipped:model?[{id:'c3',title:'暂不共享',blockers:[{code:'SHARED_OFF',message:'共享车源未启用'}]}]:[]}:{}),
    append:true,vehicles:[...(model?[{id:'c2',title:'符合条件的新增车',action:'CREATE',blockers:[]}]:[]),{id:'c1',title:'合成实车',action:blocked?'BLOCKED':'CREATE',blockers:blocked?[{code:'MAINCAR_STOCK_DISABLED',message:'未启用共享车源'}]:[]}],
    documentRelease:'R8',allowedModels:2,sceneModels:['测试车型 2026 款','测试车型 2025 款'],documents:['里程政策 · 第 1 版','场景政策 · 第 2 版'],conditionStandard:'合成车况',specialRestrictions:'以核定要求为准',
    termMonthlyFees:draft.termMonthlyFees,termDepositAmounts:draft.termDepositAmounts,planHash:(model?'b':'a').repeat(64),canPublish:!blocked,blockers:[],
   }});
  }
  if(options.release&&url.pathname==='/api/admin/luxury/maincar-offers/o3'){
   const first=options.release.reads++===0;
   return route.fulfill({json:{...offer,...(options.release.mode==='match'?{vehicleIds:['c1','c2'],policyDraft:{...offer.policyDraft,stockMode:'MODEL'}}:{}),id:'o3',status:'PUBLISHED',catalogState:'HIDDEN',productVersionId:first?'wrong':'draft-gt'}});
  }
  assert.equal(req.method(),'GET');
  if(failures.delete(url.pathname))return route.fulfill({status:503,json:{error:{message:'合成配置读取失败，请重试'}}});
  if(url.pathname==='/')return route.fulfill({contentType:'text/html',body:output.filter(row=>row.fileName.endsWith('.css')).map(row=>'<link rel="stylesheet" href="/'+row.fileName+'">').join('')+'<div id="root"></div><script type="module" src="/'+output.find(row=>row.isEntry)!.fileName+'"></script>'});
  const asset=output.find(row=>'/'+row.fileName===url.pathname);if(asset)return route.fulfill({contentType:asset.code?'text/javascript':asset.fileName.endsWith('.jpg')?'image/jpeg':'text/css',body:asset.code||Buffer.from(asset.source||'')});
  const list=(items:unknown[])=>route.fulfill({json:{items,total:items.length,page:1,pageSize:Number(url.searchParams.get('pageSize')||20)}});
  if(options.yearChoice&&url.pathname.startsWith('/api/admin/luxury/maincar-stock/')){
   const startDate=url.searchParams.get('startDate');
   if(options.draftStock)return route.fulfill({json:{page:1,pageSize:20,total:2,productVersionId:'v1',offerVersionId:'o1',offerStatus:'DRAFT',startDate,throughDate:startDate,
    items:[{vehicleId:'c1',title:'合成实车甲',year:2018,associated:true,link:'STOPPED',releaseAction:'CREATE',shared:true,excluded:false,blockers:[]},
     {vehicleId:'c2',title:'合成实车乙',year:2018,associated:true,link:'STOPPED',releaseAction:'BLOCKED',shared:true,excluded:false,blockers:[{code:'PLAN_STOPPED',message:'履约方案已停止或隐藏',target:'supply'}]}]}});
   return route.fulfill({json:{items:[],page:1,pageSize:20,total:0,startDate,throughDate:startDate,associated:0,eligible:0,
    productVersionId:url.pathname.split('/').pop(),offerVersionId:url.searchParams.get('offerVersionId')}});
  }
  if(url.pathname==='/api/admin/luxury/maincar/r8/documents'&&options.r8)return route.fulfill({json:options.r8});
  if(url.pathname==='/api/admin/luxury/maincar-readiness')return route.fulfill({json:options.readiness??{
   documentDraftGroups:{maincar:true,maincarR7:true,notice:true},
   scope:'GLOBAL_CONFIGURATION',orderVerificationRequired:true,existingFulfillmentAffected:false,
   catalog:{ready:false,publishedVersions:0,usableVersions:0,blockers:[{code:'MAINCAR_OFFER_REQUIRED',message:'缺少已发布商品'}],offers:[]},
   maincarTransactions:{ready:false,enabled:false,blockers:[{code:'MAINCAR_TRANSACTIONS_DISABLED',message:'主驾新交易尚未开放'}]},
   scenarioTransactions:{ready:false,enabled:false,blockers:[{code:'SCENE_TRANSACTIONS_DISABLED',message:'新场景预约尚未开放'}],offers:[]},
  }});
  if(url.pathname==='/api/admin/luxury/blind-box/requests')return list([]);
  if(url.pathname==='/api/admin/luxury/catalog-settings'){

   return list(options.catalogState?[options.catalogState]:[]);
  }
  if(url.pathname==='/api/public/luxury/blind-box/packages')return list(packageVersion?.status==='PUBLISHED'&&options.catalogState?.visible?
   [{...packageVersion,id:options.drawChecks?.publicId??packageVersion.id,key:packageVersion.packageKey,depositFen:1230000,models:[packageModel],randomYearCount:1,canApply:false}]:[]);
  if(url.pathname==='/api/public/luxury/maincar-offers'){
   assert.equal(route.request().headers()['x-miniapp-appid'],'wxc7275031f0e23983');
   const live=(options.offers||[]).filter((v:any)=>v.status==='PUBLISHED'&&options.catalogState?.visible!==false);
   return list(live.filter((item:any)=>!live.some((other:any)=>other.offerId===item.offerId&&other.version>item.version)));
  }
  if(url.pathname===packageBase&&options.packageHistory){
   const head=options.packageHistory.find(v=>['PUBLISHED','SUSPENDED'].includes(v.status));
   return route.fulfill({json:{gates:options.drawChecks?.gates,items:[{key:'PERFORMANCE',draft:options.packageHistory.find(v=>v.status==='DRAFT')??null,
    published:head?.status==='PUBLISHED'?head:null,suspended:head?.status==='SUSPENDED'?head:null}]}});
  }
  if(url.pathname===packageBase)return list([{key:'PERFORMANCE',draft:packageVersion?.status==='PUBLISHED'?null:packageVersion,published:packageVersion?.status==='PUBLISHED'?packageVersion:null}]);
  if(url.pathname===packageBase+'/PERFORMANCE')return route.fulfill({json:{
   key:'PERFORMANCE',name:'性能超跑',launch:{models:[packageModel],monthlyFen:3523400,kilometersPerMonth:1500},
   salesVersionId:options.packageHistory?.find(v=>['PUBLISHED','SUSPENDED'].includes(v.status))?.id??null,
   selectedVersion:packageVersion?.id===url.searchParams.get('versionId')?packageVersion:
    options.packageHistory?.find(v=>v.id===url.searchParams.get('versionId'))??packageVersion,
   versions:packageVersion?[packageVersion,...(options.packageHistory??[]).filter(item=>item.id!==packageVersion.id)]:[],
   pool:options.pool?{...options.pool,rows:packageVersion?.configuration.poolRows??options.pool.rows}:undefined,
   modelOptions:[{reference:7,options:[{modelId:'m1',brand:'兰博基尼',name:'Urus',year:2018}]}],designatedOptions:[],stockCoverage:[],documentOptions:options.drawChecks?.documentOptions??{},
   publishChecks:{canPublish:false,blockers:options.drawChecks?.blockers??[{code:'DOCUMENT_REQUIRED',message:'请核对盲盒订阅合同',documentRole:'subscription'}]},
  }});
  if(url.pathname==='/api/admin/luxury/blind-box/launch-review')return list([
   ...(options.packageHistory&&options.packageHistory.length>1?[{edition:packageVersion.version,editionRevision:packageVersion.revision,editionState:packageVersion.status,minimumMonths:3,
     key:'PERFORMANCE',name:'性能超跑',monthlyFen:packageVersion.monthlyFen,depositFen:packageVersion.depositFen,
     minimumRentFen:packageVersion.minimumRentFen,kilometersPerMonth:packageVersion.kilometersPerMonth,excessMileageFen:1500,models:options.drawChecks?[packageModel]:[]}]:[
   {key:'PERFORMANCE',name:'性能超跑',status:'REVIEW_REQUIRED',monthlyFen:3523400,depositFen:7046800,minimumRentFen:10570200,minimumMonths:3,minimumSegmentMonths:1,validityMonths:12,kilometersPerMonth:1500,excessMileageFen:1500,models:[
    {reference:7,brand:'兰博基尼',label:'Urus',year:2018,scarce:false,candidateModelIds:['m1']},
    {reference:4,brand:'法拉利',label:'488 Spider',year:2019,scarce:false,candidateModelIds:[]},
   ]}]),
  ]);
  if(url.pathname==='/api/admin/products/p1')return options.failPriceReadback&&options.pricePosts?.length?route.fulfill({status:503,json:{error:{message:'合成定价回读失败'}}}):route.fulfill({json:{id:'p1',revision:3,...(options.yearChoice?{luxuryPricingModelId:'m1'}:{}),versions:options.versions||[version]}});
  if(url.pathname==='/api/admin/products'){
   assert.equal(url.searchParams.get('businessKind'),'LUXURY_MAINCAR');
   if(options.pricingProducts)return list(options.pricingProducts);
   const versions=options.versions||[version],current=versions.find(row=>row.configurationVersion===3&&row.status==='PUBLISHED'&&typeof row.scarceVehicle==='boolean');
   return list([{id:'p1',versions,...(current?{currentPricingVersionId:current.id,luxuryPricingModelId:'m1'}:{})}]);
  }
  if(url.pathname==='/api/admin/model-definitions')return list(options.yearChoice?[{id:'m1',brand:'合成品牌',name:'合成车型',modelYear:2018},{id:'m2',brand:'合成品牌',name:'合成车型',modelYear:2021}]:[{id:'m1',brand:'合成品牌',name:'合成车型',modelYear:2026}]);
  if(url.pathname==='/api/admin/vehicles')return list([{id:'c1',modelDefinitionId:'m1',title:'合成实车',vin:'TESTVIN0000000001',revision:1}]);
  if(url.pathname==='/api/admin/legal-documents'){if(options.failDocuments||saved.length&&calendar?.failAfterPost)return route.fulfill({status:503,json:{error:{message:'合成保存结果暂时无法核对'}}});return list([...(options.documents||[]),...saved.map(row=>calendar?.published?{...row as Record<string,unknown>,status:'PUBLISHED',confirmedBy:'second-reviewer',confirmedAt:'2026-12-04'}:row)]);}
  if(url.pathname==='/api/admin/luxury/maincar-offers'){if(options.failOffers)return route.fulfill({status:503,json:{error:{message:'合成商品暂时无法读取'}}});const rows=[...(options.offers??[calendar?{...offer,status:'PUBLISHED'}:offer]),...(newOffer?[newOffer]:[])],status=url.searchParams.get('status');return list(status?rows.filter(row=>row.status===status):rows);}
  if(url.pathname==='/api/admin/luxury/scene-offers')return list(options.scenes||[{id:'scene-o1',sceneOfferVersionId:'scene-o1',offerId:'scene1',version:2,title:'合成已发布场景车型',description:'合成',category:'PERFORMANCE',models:[{id:'m1',brand:'合成品牌',name:'合成车型',modelYear:2026}],yearMin:2026,yearMax:2026,monthlyFeeAmount:2450000,leadTime:null,availableActions:[],blockers:[{code:'TEST_RULE_MISSING',message:'合成排期规则尚未核定'}]}]);
  if(url.pathname==='/api/admin/luxury/maincar-offers/o1')return route.fulfill({json:offer});
  if(url.pathname==='/api/admin/luxury/maincar-offers/o1/publish-checks')return route.fulfill({json:{offerVersionId:'o1',revision:1,latest:true,independentReviewer:true,sourceBlockers:[{code:'MAINCAR_MILEAGE_POLICY_UNAPPROVED',message:'季度里程政策待核定'},{code:'MAINCAR_SCENE_POLICY_UNAPPROVED',message:'场景服务政策待核定'}],vehicles:[{id:'c1',blockers:[{code:'PLAN_UNAVAILABLE',message:'此车缺少本版履约方案'}]}]}});
  if(newOffer&&url.pathname==='/api/admin/luxury/maincar-offers/o2')return route.fulfill({json:newOffer});
  if(newOffer&&url.pathname==='/api/admin/luxury/maincar-offers/o2/publish-checks')return route.fulfill({json:{offerVersionId:'o2',revision:1,latest:true,independentReviewer:false,sourceBlockers:[],vehicles:newOffer.vehicleIds.map(id=>({id,blockers:[]}))}});
  throw Error('Unexpected test request '+url.pathname);
 });await page.goto('https://luxury-framework.test/'+hash);return page;
}

test('center workbench labels a manually hidden item and keeps its published source available',async()=>{
 const candidate={...offer,catalogState:'HIDDEN',status:'PUBLISHED',models:[{brand:'合成',name:'GT',modelYear:2026}]};
 const page=await fixture('#luxury-product-workbench?center=1',undefined,{versions:[version],offers:[candidate]});
 try{
  const grid=page.getByRole('table',{name:'豪车产品发布进度'});
  await expect(grid).toContainText('人工下架');await expect(grid).not.toContainText('已上架');
  await page.getByLabel('筛选商品状态').selectOption('unlisted');await expect(grid.locator('tbody tr')).toHaveCount(1);
  await grid.getByRole('button',{name:'管理',exact:true}).click();
  await expect(page.getByRole('link',{name:'前往商品列表'})).toBeVisible();
  await page.getByRole('button',{name:'履约与换用',exact:true}).first().click();
  await expect(page.getByRole('group',{name:'已下架商品第 1 版'})).toContainText('合成主驾商品');
  await expect(page.getByRole('button',{name:'核对商品',exact:true})).toBeVisible();
 }finally{await page.close();}
});

const testGate={billingPolicy:'MAINCAR_30D_PREPAID_V1',noticeVersion:2,sourceReady:true,transactionsEnabled:false,asOfDate:'2026-12-17'};
const intakePrice={...version,configurationVersion:3,months:3,scarceVehicle:false,monthlyFeeAmount:3899900,
 termMonthlyFees:{3:3899900,6:3599900,12:3299900},termDepositAmounts:{3:7799800,6:7199800,12:6599800}};
const intakeOffer={...offer,yearMin:2018,yearMax:2018,vehicleIds:['c1','c3'],version:4,status:'PUBLISHED',catalogState:'VISIBLE',title:'合成 488 Spider',
 models:[{id:'m1',brand:'法拉利',name:'488 Spider',modelYear:2018}],snapshotHash:'c'.repeat(64),
 applicationCheck:testGate,termMonthlyFees:intakePrice.termMonthlyFees,termDepositAmounts:intakePrice.termDepositAmounts,
 applicationBillingPolicy:testGate.billingPolicy,firstUseDateCheck:true,canApply:false,availableVehicleIds:[] as string[]};
const sampleNotice={id:'notice-2',type:'luxury-application',version:2,status:'PUBLISHED',title:'合成主驾申请须知',
 content:'本地演练',confirmedAt:'2026-12-17T00:00:00.000Z'};

test('direct intake verifies live checkout documents, original figures and actual vehicle availability without reserving',async()=>{
  const current={...intakeOffer,canApply:true,checkoutMode:'MAINCAR_ORDER_V1',documentRelease:'R8',
    checkoutReadiness:{ready:true,blockers:[]}};
  const page=await fixture('#luxury-maincar-catalog',undefined,{offers:[current],versions:[intakePrice]});
  const calls:number[]=[];
  let mode='good';
  try{
    await page.setViewportSize({width:1440,height:900});
    await page.route('**/api/public/legal/luxury-application',route=>route.fulfill({json:sampleNotice}));
    await page.route('**/api/public/luxury/maincar-offers/o1',route=>route.fulfill({json:current}));
    await page.route('**/api/admin/luxury/maincar-orders/vehicle-check?**',route=>{
      const req=route.request(),p=new URL(req.url()).searchParams;
      assert.equal(req.method(),'GET');
      assert.equal(p.get('offerVersionId'),current.id);
      assert.equal(p.get('offerSnapshotHash'),current.snapshotHash);
      const months=Number(p.get('subscriptionMonths')) as 3|6|12;
      calls.push(months);
      const fee=current.termMonthlyFees[months],deposit=current.termDepositAmounts[months];
      return route.fulfill({json:{offerVersionId:current.id,offerSnapshotHash:current.snapshotHash,
        subscriptionMonths:months,requestedStartDate:p.get('requestedStartDate'),availableCount:['busy','gap'].includes(mode)?0:1,
        ...(mode==='gap'?{stockReview:{checked:1,free:1,currentValid:1,maintenance:0,occupied:0,issues:[
         {code:'INSURANCE_COMMERCIAL_GAP',message:'商业险保障缺口，2027-01-18 22:55:00 至 2027-01-18 22:55:01（北京时间，截止时刻不含）'},
         {code:'INSURANCE_COMPULSORY_TRAFFIC_DISCLOSURE',message:'交强险缺少可向客户披露的单车附件'}]},gateIssues:[],transactionsEnabled:false}:
         mode==='good'?{stockReview:{checked:1,free:1,currentValid:1,maintenance:0,occupied:0,issues:[]},gateIssues:[],transactionsEnabled:false}:{}),
        noticeVersion:2,noticeReady:true,noticeBound:mode!=='notice',creditReady:true,contractReady:true,sourceReady:true,
        fees:{monthlyFen:fee,depositFen:deposit,totalFen:fee+deposit+(mode==='stale'?1:0)},
        canSubmit:!['busy','notice','gap'].includes(mode),blockers:mode==='gap'?['保险未连续覆盖首月']:mode==='notice'?['订阅须知和预留规则正在更新']:mode==='busy'?['所选日期暂无合格车源']:[]}});
    });
    const table=page.getByRole('table',{name:'主驾商品列表'});
    await table.getByRole('button',{name:'核对下单'}).click();
    const panel=page.getByRole('region',{name:'主驾下单核对'});
    await expect(panel).toContainText('有 1 台可选');
    await expect(panel).toContainText('可提交订单');
    await expect(panel).toContainText('签约未开放');
    await expect(panel).toContainText('车辆空闲 · 当前保险有效');
    await expect(panel).not.toContainText('申请不锁车');
    await panel.getByLabel('订阅周期').selectOption('6');
    await expect(panel).toContainText('107,997.00');
    await panel.getByLabel('订阅周期').selectOption('12');
    await expect(panel).toContainText('98,997.00');
    await panel.screenshot({path:'.artifacts/center/direct-check.png',animations:'disabled'});
    assert.deepEqual(calls,[3,6,12]);
    await page.setViewportSize({width:390,height:844});
    assert.ok(await panel.evaluate(el=>el.scrollWidth<=el.clientWidth+1));
    await panel.screenshot({path:'.artifacts/center/direct-check-compact.png',animations:'disabled'});
    for(const [state,expected] of [['busy','所选日期暂无合格车源'],['gap','商业险保障缺口'],['notice','预留时限未绑定'],['stale','暂时无法核对']]){
      mode=state;
      await panel.getByRole('button',{name:'重新核对'}).click();
      await expect(panel).toContainText(expected);
      if(state==='gap'){
        for(const value of ['车辆空闲','当前保险有效','22:55:01','交强险缺少可向客户披露的单车附件','签约未开放'])await expect(panel).toContainText(value);
        await expect(panel).not.toContainText('档期冲突');
        await expect.poll(()=>panel.evaluate(p=>p.scrollWidth<=p.clientWidth+1)).toBeTruthy();
        await panel.screenshot({path:'.artifacts/center/stock-gap.png',animations:'disabled'});
      }
      await expect(panel).not.toContainText('可提交订单');
    }
  }finally{await page.close();}
});
test('direct intake never labels a V2 offer with stock ready, restricted staff cannot query order availability',async()=>{
  const legacy={...intakeOffer,canApply:true,checkoutMode:'MAINCAR_ORDER_V1',documentRelease:null,
    checkoutReadiness:{ready:false,blockers:[{code:'MAINCAR_ORDER_PRODUCT',message:'合成商品需换版'}]}};
  const page=await fixture('#luxury-maincar-catalog',undefined,{versions:[intakePrice],offers:[legacy],
    intakeRights:['luxury.read','products.read','goods.read','model-definitions.read']});
  let probes=0;
  try{
    await page.route('**/api/public/legal/luxury-application',route=>route.fulfill({json:sampleNotice}));
    await page.route('**/api/public/luxury/maincar-offers/o1',route=>route.fulfill({json:legacy}));
    await page.route('**/vehicle-check?**',route=>{probes++;return route.fulfill({status:403});});
    const table=page.getByRole('table',{name:'主驾商品列表'});
    await expect(table).toContainText('商品未匹配 R8');
    await expect(table).not.toContainText('今日可申请');
    await table.getByRole('button',{name:'核对下单'}).click();
    const panel=page.getByRole('region',{name:'主驾下单核对'});
    await expect(panel).toContainText('无主驾订单读取权限');
    await expect(panel.getByRole('link',{name:'核对商品文书'})).toHaveAttribute('href',/view=rules/);
    assert.equal(probes,0);
  }finally{await page.close();}
});
test('intake checks the customer date while preserving the sale, pricing and order switches',async()=>{
 const calls:string[]=[];
 const page=await fixture('#luxury-maincar-catalog',undefined,{versions:[intakePrice],offers:[intakeOffer]});
 try{
  const start=(offset:number)=>new Date(Date.now()+8*3600000+offset*86400000).toISOString().slice(0,10);
  const stock=new URLSearchParams();
  await page.route('**/api/public/**',async route=>{
   const req=route.request(),u=new URL(req.url());
   assert.equal(req.method(),'GET');assert.equal(req.headers()['x-miniapp-appid'],'wxc7275031f0e23983');
   if(u.pathname==='/api/public/legal/luxury-application')return route.fulfill({json:sampleNotice});
   if(u.pathname==='/api/public/luxury/maincar-offers/o1')return route.fulfill({json:intakeOffer});
   if(u.pathname.endsWith('/first-use-availability')){
    assert.equal(u.searchParams.get('offerSnapshotHash'),intakeOffer.snapshotHash);
    const date=u.searchParams.get('requestedStartDate')!;
    calls.push(date);
    if(date===start(2))return route.fulfill({status:409,json:{error:{code:'MAINCAR_SOURCE_CHANGED',message:'合成版本冲突'}}});
    return route.fulfill({json:{offerVersionId:'o1',offerSnapshotHash:intakeOffer.snapshotHash,requestedStartDate:date,available:date===start(1)}});
   }
   return route.fallback();
  });
  await page.route('**/api/admin/luxury/maincar-stock/**',async route=>{
   const req=route.request(),u=new URL(req.url());assert.equal(req.method(),'GET');
   for(const [key,value] of u.searchParams)stock.set(key,value);
   return route.fulfill({json:{productVersionId:'v1',offerVersionId:'o1',offerStatus:'PUBLISHED',page:1,pageSize:20,total:3,startDate:stock.get('startDate'),throughDate:start(29),
    items:[{vehicleId:'c1',title:'合成档案',year:2018,associated:true,shared:true,link:'ACTIVE',blockers:[{code:'OCCUPIED',target:'schedule',message:'有预约、占用或维修'}]},
     {vehicleId:'c2',title:'其他车辆',year:2018,associated:false,shared:true,link:'ACTIVE',blockers:[]},
     {vehicleId:'c3',title:'草稿车辆',year:2018,associated:true,shared:true,link:'DRAFT',blockers:[]}]}});
  });
  const table=page.getByRole('table',{name:'主驾商品列表'});
  await expect(table).toContainText('2018 款');
  await expect(table).toContainText('车源条件未核实');await expect(table).not.toContainText('今日档期');assert.equal(calls.length,0);
  await table.getByRole('button',{name:'核对申请'}).click();
  const panel=page.getByRole('region',{name:'主驾申请核对'});
  await expect(panel).toContainText('所选日期未通过车源核验');
  await expect(panel).toContainText('须知第 2 版');await expect(panel).toContainText('新交易未开放');
  await expect(panel).not.toContainText('保险');
  await panel.getByRole('button',{name:'查看车源明细'}).click();
  await expect(panel).toContainText('有预约、占用或维修');
  await expect(panel.getByRole('button',{name:'重新核对'})).toHaveCount(1);
  await expect(panel).toContainText('初筛通过 0 台');
  await expect(panel).toContainText('未纳入本版');
  await expect(panel).toContainText('关联尚未启用');
  await expect(panel).not.toContainText('符合条件');
  assert.equal(stock.get('offerVersionId'),'o1');assert.equal(stock.get('startDate'),start(0));
  await panel.getByLabel('起租日期',{exact:true}).fill(start(1));
  await expect(panel).toContainText('当日可提交申请');
  await expect(panel).not.toContainText('有预约、占用或维修');
  await expect(panel).toContainText('新交易未开放');
  await expect(table).toContainText('车源条件未核实');await expect(table).not.toContainText('今日档期');
  for(const width of [1440,1050,768,390]){
   await page.setViewportSize({width,height:850});
   assert.equal(await panel.evaluate(e=>e.scrollWidth>e.clientWidth+1),false);
  }
  await panel.getByLabel('起租日期',{exact:true}).fill(start(2));
  await expect(panel).toContainText('商品已变化');
  await expect(panel).not.toContainText('当日可提交申请');
  await panel.getByRole('button',{name:'收起核对'}).click();
  await expect(panel).toHaveCount(0);
  assert.deepEqual(calls,[start(0),start(1),start(2)]);
 }finally{await page.close();}
});


test('intake keeps an empty notice and a missing right separate from a valid delivery window',async()=>{
 const page=await fixture('#luxury-maincar-catalog',undefined,{versions:[intakePrice],offers:[intakeOffer],
  intakeRights:['luxury.read','products.read','goods.read','model-definitions.read']});
 try{
  let notice:'absent'|'different'|'verified'='absent',lookups=0;
  await page.route('**/api/public/legal/luxury-application',route=>notice==='absent'?
    route.fulfill({status:404,json:{error:{code:'NOT_FOUND',message:'未发布'}}}):
    route.fulfill({json:{...sampleNotice,version:notice==='different'?1:2}}));
  await page.route('**/api/public/luxury/maincar-offers/o1',route=>route.fulfill({json:intakeOffer}));
  await page.route('**/api/public/luxury/maincar-offers/o1/first-use-availability?**',route=>{
   const u=new URL(route.request().url());
   return route.fulfill({json:{offerVersionId:'o1',offerSnapshotHash:intakeOffer.snapshotHash,requestedStartDate:u.searchParams.get('requestedStartDate'),available:true}});
  });
  await page.route('**/api/admin/luxury/maincar-stock/**',route=>{lookups++;return route.abort();});
  await page.getByRole('button',{name:'核对申请'}).click();
  const panel=page.getByRole('region',{name:'主驾申请核对'});
  await expect(panel).toContainText('暂无有效版本');
  await expect(panel).toContainText('有合格档期，申请须知待核对');
  await expect(panel).toContainText('当前账号无法查看实车明细');
  await expect(panel.getByRole('button',{name:'查看车源明细'})).toHaveCount(0);
  await expect(panel.getByRole('link',{name:'核对申请须知'})).toHaveCount(0);
  const reload=panel.getByRole('button',{name:'重新核对'});
  notice='different';await reload.click();
  await expect(panel).toContainText('须知第 1 版 · 待核对');
  await expect(panel).not.toContainText('当日可提交申请');
  notice='verified';await reload.click();
  await expect(panel).toContainText('当日可提交申请');
  assert.equal(lookups,0);
 }finally{await page.close();}
});

test('intake rejects a missing public monthly marker even if the staff record has all three prices',async()=>{
 const live={...intakeOffer,canApply:true,applicationBillingPolicy:undefined,firstUseDateCheck:undefined};
 const page=await fixture('#luxury-maincar-catalog',undefined,{versions:[intakePrice],offers:[live]});
 try{
  const grid=page.getByRole('table',{name:'主驾商品列表'});
  await expect(grid).toContainText('小程序月付申请未开放');
  await expect(grid).not.toContainText('今日可申请');
  await expect(grid).not.toContainText('保险');
  await page.route('**/api/public/legal/luxury-application',route=>route.fulfill({json:sampleNotice}));
  await page.route('**/api/public/luxury/maincar-offers/o1',route=>route.fulfill({json:live}));
  await grid.getByRole('button',{name:'核对申请'}).click();
  const panel=page.getByRole('region',{name:'主驾申请核对'});
  await expect(panel).toContainText('月付申请未开放');await expect(panel).toContainText('须知第 2 版');
  await expect(panel).not.toContainText('当日可提交申请');
 }finally{await page.close();}
});

test('intake does not count an unconfirmed notice or a disabled pricing source as ready',async()=>{
 for(const [status,reason] of [[{noticeVersion:null},'申请须知未就绪'],[{sourceReady:false},'定价或规则版本待核对']] as const){
  const item={...intakeOffer,canApply:true,applicationCheck:{...testGate,...status}};
  const page=await fixture('#luxury-product-workbench?center=1',undefined,{versions:[intakePrice],offers:[item]});
  try{
   const grid=page.getByRole('table',{name:'豪车产品发布进度'});
   await expect(grid).toContainText(reason);
   await expect(grid.getByRole('link',{name:'核对申请'})).toHaveAttribute('href','#luxury-maincar-catalog?check=o1');
   await page.getByLabel('筛选商品状态').selectOption('review');await expect(grid).toContainText('488 Spider');
  }finally{await page.close();}
 }
});

test('center goods controls preserve product visibility and sort separately from pricing for both lines',async()=>{
 for(const draw of [false,true]){
  const catalogCalls:any[]=[],pkg={id:'box1',packageKey:'PERFORMANCE',version:2,status:'PUBLISHED',name:'性能超跑',monthlyFen:2222200};
  const line=draw?'DRAW':'MAINCAR',subjectId=draw?'PERFORMANCE':'p1',versionId=draw?'box1':'o1';
  const catalogState={line,subjectId,versionId,revision:2,visible:true,recommended:false,sortOrder:0};
  const page=await fixture(draw?'#luxury-draw-catalog':'#luxury-maincar-catalog',undefined,{
   catalogCalls,catalogState,versions:[version],offers:[{...offer,status:'PUBLISHED'}],packageHistory:[pkg],
  });
  try{
   const dialog=page.getByRole('dialog',{name:'商品展示设置'}),open=page.getByRole('button',{name:'展示设置'});
   await open.click();await expect(dialog).toBeVisible();
   await dialog.getByRole('radio',{name:'下架',exact:true}).check();
   await dialog.getByRole('button',{name:'取消'}).click();
   assert.equal(catalogCalls.length,0);
   await open.click();await expect(dialog.getByRole('radio',{name:'上架',exact:true})).toBeChecked();
   await dialog.getByRole('radio',{name:'下架',exact:true}).check();
   await dialog.getByLabel('优先推荐').check();
   await dialog.getByRole('spinbutton').fill('10000');
   const confirm=dialog.getByRole('button',{name:'确认下架'});
   await expect(confirm).toBeDisabled();
   await dialog.getByRole('spinbutton').fill('15');
   for(const width of [1440,1050,768,390]){
    await page.setViewportSize({width,height:820});
    assert.ok(await dialog.evaluate(el=>el.getBoundingClientRect().right<=window.innerWidth&&el.scrollWidth<=el.clientWidth));
    await page.screenshot({path:'.artifacts/center/settings-'+line+'-'+width+'.png'});
   }
   await confirm.click();await expect(dialog).toBeHidden();
   await expect(page.getByRole('table')).toContainText('人工下架');
   await expect(page.getByText(/上架 0 /)).toBeVisible();
   assert.equal(catalogCalls.length,1);
   const {idempotencyKey,...request}=catalogCalls[0];assert.ok(idempotencyKey);
   assert.deepEqual(request,{line,subjectId,versionId,revision:2,visible:false,recommended:true,sortOrder:15});
   await open.click();await expect(dialog.getByRole('spinbutton')).toHaveValue('15');
   await dialog.getByRole('radio',{name:'上架',exact:true}).check();
   await dialog.getByRole('button',{name:'确认上架'}).click();
   await expect(page.getByRole('table')).toContainText('已上架');
   assert.equal(catalogCalls[1].revision,3);assert.notEqual(catalogCalls[1].idempotencyKey,idempotencyKey);
   await page.setViewportSize({width:1260,height:800});
   await page.screenshot({path:'.artifacts/center/settings-'+line+'-done.png'});
  }finally{await page.close();}
 }
});

test('center version controls are explicit, retain earlier tiers and verify the selected version after suspend and resume',async()=>{
 const row=(n:number,months:number,fee:number)=>({...version,id:'pv'+n,configurationVersion:3,version:n,months,revision:n+3,monthlyFeeAmount:fee,scarceVehicle:false,mileagePerMonthKm:1800});
 const versions=[row(4,12,220000),row(2,6,260000),row(1,3,310000)];
 const live={...offer,status:'PUBLISHED',productVersionId:'pv4',publishedTerms:versions.map(v=>({months:v.months,monthlyFeeAmount:v.monthlyFeeAmount,depositAmount:v.monthlyFeeAmount*2}))};
 const changes:any[]=[];
 const page=await fixture('#luxury-product-workbench?center=1&record=p1&view=details',undefined,{versions,offers:[live],versionChanges:changes});
 try{
  const ledger=page.getByRole('table',{name:'各版本月费与线上引用'});
  await expect(ledger).toBeVisible();
  await expect(page.getByText('查看定价详情',{exact:true})).toHaveCount(0);
  await expect(page.getByRole('button',{name:'追加版本',exact:true})).toBeVisible();
  await expect(ledger.locator('tbody tr')).toHaveCount(3);
  for(const n of [1,2,4])await expect(ledger.locator('tbody tr').filter({hasText:'第 '+n+' 版'})).toContainText('线上');
  await page.getByRole('button',{name:'停用第 2 版',exact:true}).click();
  await expect(page.getByRole('button',{name:'确认停用第 2 版'})).toBeDisabled();
  await expect(page.getByText(/6 个月.*线上.*影响/)).toBeVisible();
  await page.getByRole('button',{name:'取消',exact:true}).click();
  assert.equal(changes.length,0);
  await page.getByRole('button',{name:'停用第 2 版',exact:true}).click();
  await page.getByLabel('操作原因',{exact:true}).fill('合成测试暂停定价');
  await page.getByRole('button',{name:'确认停用第 2 版'}).click();
  await expect(page.getByRole('button',{name:'恢复第 2 版',exact:true})).toBeVisible();
  assert.equal(changes.length,1);assert.equal(changes[0].revision,5);assert.ok(changes[0].idempotencyKey);
  assert.deepEqual(versions.map(v=>v.status),['PUBLISHED','SUSPENDED','PUBLISHED']);
  await page.getByRole('button',{name:'恢复第 2 版',exact:true}).click();
  await page.getByLabel('操作原因',{exact:true}).fill('测试复核完毕');
  await page.getByRole('button',{name:'确认恢复第 2 版'}).click();
  await expect(page.getByRole('button',{name:'停用第 2 版',exact:true})).toBeVisible();
  assert.equal(changes.length,2);assert.equal(changes[1].revision,6);
  assert.deepEqual(versions.map(v=>v.status),['PUBLISHED','PUBLISHED','PUBLISHED']);
  await page.getByRole('button',{name:'追加版本',exact:true}).click();
  await expect(page.getByLabel('6 个月档月费（元）',{exact:true})).toHaveValue('2600.00');
  assert.equal(changes.length,2);assert.match(page.url(),/#luxury-product-workbench/);
 }finally{await page.close();}
});
const earlierOffer={...intakeOffer,documentRelease:null as string|null|undefined,catalogState:'HIDDEN',
  policyDraft:{...intakeOffer.policyDraft,stockMode:'MODEL',sceneModelDefinitionIds:['m1']}};
const rulesHome='#luxury-product-workbench?center=1&record=p1&view=details';
const policyDocuments=['ELECTRONIC_LUXURY_MAINCAR_SEGMENTED_V3','ELECTRONIC_LUXURY_SEGMENTED_SCENE_V3','usage-policy-luxury-maincar-monthly-v3','luxury-scene-policy-v3','luxury-maincar-segment-r4','luxury-maincar-confirmation-r4','luxury-application']
 .map((type,i)=>({id:'active'+i,type,title:'合成文书'+(i+1),status:'PUBLISHED',version:1,confirmedBy:'reviewer',confirmedAt:'2026-12-18',content:'合成正文'}));
const draftDocuments={edition:'R8',contractsReady:true,noticeReady:true,noticeBound:true,
 items:policyDocuments.map(row=>({type:row.type,activeId:row.id as string|null,draftId:null}))};
const previousGoods={...intakeOffer,id:'live-source',documentRelease:null,checkoutMode:'MAINCAR_ORDER_V1',version:5,
 vehicleIds:['c1'],policyDraft:{...offer.policyDraft,monthlyPolicyDocumentId:'old-m',scenePolicyDocumentId:'old-s',sceneModelDefinitionIds:['m1','m2','m3']}};
const latestGoods={...offer,id:'pending',title:'合成商品待核稿',version:9,yearMin:2018,yearMax:2018,policyDraft:{...offer.policyDraft,
 monthlyPolicyDocumentId:'active2',scenePolicyDocumentId:'active3',sceneModelDefinitionIds:['m2','m1','m3']}};
const reviewData={versions:[intakePrice],yearChoice:'append' as const,offers:[previousGoods,latestGoods],documents:policyDocuments,r8:draftDocuments};
const compareDraft=(page:Page)=>page.getByRole('region',{name:'商品换版核对'});
const showRules=async(page:Page)=>page.getByRole('button',{name:'规则与文书',exact:true}).first().click();

test('R8 draft review distinguishes online terms from the newest draft and opens the right preview without publishing',async()=>{
 const reads:string[]=[],release={calls:[],reads:0,mode:'legacy'};
 const page=await fixture(rulesHome,undefined,{...reviewData,reads,release});
 try{
  await page.setViewportSize({width:1440,height:900});
  await expect(page.getByRole('button',{name:'规则与文书',exact:true}).first()).toBeVisible();
  assert.ok(!reads.includes('/api/admin/luxury/maincar/r8/documents'));
  await showRules(page);
  const check=compareDraft(page);
  await expect(check).toContainText('线上商品第 5 版');
  await expect(check).toContainText('尚未匹配 R8');
  await expect(check).toContainText('商品草稿第 9 版');
  await expect(check).toContainText('M03、M04 均与 R8 一致');
  await expect(check).toContainText('换用范围相同 · 3 款');
  await expect(check).toContainText('下单须知已匹配，预留时限已绑定');
  await expect(check).toContainText('发布前仍须核对');
  await expect(page.getByRole('button',{name:'核对 R8 换版'})).toHaveCount(0);
  await page.screenshot({path:'.artifacts/center/rules-pending.png'});
  await check.getByRole('button',{name:'预览第 9 版草稿'}).click();
  await expect(page.getByLabel('预览版本',{exact:true})).toHaveValue(latestGoods.id);
  await expect(page.getByRole('button',{name:/文书提示/})).toContainText('线上商品尚未匹配 R8');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  assert.deepEqual(release.calls,[]);
 }finally{await page.close();}
});

test('R8 draft review keeps a reduced scope and selected car when opening a replacement from the draft',async()=>{
 const live={...previousGoods,version:4,policyDraft:{...previousGoods.policyDraft,sceneModelDefinitionIds:['m1','m2','m3','m4','m5','m6','m7','m8']}};
 const pending={...latestGoods,version:5,policyDraft:{...previousGoods.policyDraft,sceneModelDefinitionIds:['m1','m2','m3','m4']}};
 const offerPosts:unknown[]=[];
 const page=await fixture(rulesHome,undefined,{...reviewData,offers:[pending,live],offerPosts});
 try{
  await page.route('**/api/admin/luxury/maincar-offers/pending',r=>r.fulfill({json:pending}));
  await page.route('**/api/admin/luxury/maincar-offers/pending/publish-checks',r=>r.fulfill({json:{offerVersionId:'pending',revision:1,latest:true,independentReviewer:true,sourceBlockers:[],vehicles:[{id:'c1',blockers:[]}]}}));
  await page.route('**/api/admin/model-definitions?**',r=>r.fulfill({json:{items:[1,2,3,4].map(i=>({id:'m'+i,brand:'合成品牌',name:'合成车型',modelYear:2017+i})),total:4,page:1,pageSize:100}}));
  await showRules(page);
  const check=compareDraft(page);
  await expect(check).toContainText('换用范围 8 款 → 4 款');
  await expect(check).toContainText('移除 4 款');
  await expect(check).toContainText('待更新 M03、M04');
  await expect(check.getByRole('button',{name:'从第 5 版草稿核对文书'})).toBeVisible();
  for(const width of [1440,390]){
   await page.setViewportSize({width,height:900});
   await page.screenshot({path:'.artifacts/center/rules-change-'+width+'.png'});
   assert.equal(await check.evaluate(el=>el.scrollWidth<=el.clientWidth+1),true);
  }
  await check.getByRole('button',{name:'从第 5 版草稿核对文书'}).click();
  await expect(page.getByRole('heading',{name:'追加主驾商品版本'})).toBeVisible();
  await expect(page.getByLabel('场景服务政策',{exact:true})).toHaveValue('active3');
  await expect(page.getByLabel('月度里程政策',{exact:true})).toHaveValue('active2');
  await expect(page.getByRole('button',{name:'保存商品草稿',exact:true})).toBeEnabled();
  assert.equal(offerPosts.length,0);
  await page.getByRole('button',{name:'保存商品草稿',exact:true}).click();
  await expect.poll(()=>offerPosts.length).toBe(1);
  assert.partialDeepStrictEqual(offerPosts[0],{previousVersionId:pending.id,title:pending.title,vehicleIds:['c1'],productVersionId:pending.productVersionId,
    policyDraft:{monthlyPolicyDocumentId:'active2',scenePolicyDocumentId:'active3',sceneModelDefinitionIds:pending.policyDraft.sceneModelDefinitionIds}});
 }finally{await page.close();}
});

test('R8 draft review separates missing texts, unstable reads and term changes without offering unsafe replacement',async()=>{
 for(const mode of ['missing','other','conflict','unknown','readonly','model','unbound','dirty','history','unreadable','absent']){
  const active={...previousGoods,catalogState:'HIDDEN'};
  const policy=mode==='model'||mode==='readonly'||mode==='dirty'?{...previousGoods.policyDraft,...(mode==='model'?{stockMode:'MODEL'}:{})}:
   {...latestGoods.policyDraft,sceneModelDefinitionIds:mode==='absent'?undefined:mode==='other'?[]:['m1','m2','m4']};
  const draft={...latestGoods,offerId:mode==='other'?'other':latestGoods.offerId,policyDraft:policy};
  const documents=mode==='conflict'?[...policyDocuments,{...policyDocuments[2],version:2,id:'conflict'}]:policyDocuments;
  const r8=mode==='unbound'?{...draftDocuments,noticeBound:false}:mode==='unknown'?{...draftDocuments,items:[]}:
   mode==='missing'?{...draftDocuments,contractsReady:false,items:draftDocuments.items.map((item,i)=>i?item:{...item,activeId:null})}:draftDocuments;
  const rights=mode==='readonly'?['products.read','luxury.read','model-definitions.read','goods.read','vehicles.read','legal-documents.read']:undefined;
  const page=await fixture(rulesHome,undefined,{...reviewData,documents,r8,intakeRights:rights,offers:[active,draft as typeof offer],
    versions:mode==='history'?[{...intakePrice,id:'v2',version:2},intakePrice]:[intakePrice]});
  try{
   if(mode==='history')await page.getByRole('button',{name:'第 1 版',exact:true}).first().click();
   if(mode==='unreadable')await page.route('**/api/admin/luxury/maincar/r8/documents',r=>r.fulfill({status:500,json:{error:{message:'合成错误'}}}));
   if(mode==='dirty')await page.locator('input[name=monthly3]').first().fill('39888.00');
   await showRules(page);
   const check=compareDraft(page);
   if(mode==='other')await expect(page.getByText(/不能自动对比/)).toBeVisible();
   else{
    await expect(check).toContainText('已下架商品第 5 版');
    if(mode==='unknown'||mode==='unreadable')await expect(check).toContainText('R8 文书未核实');
    else if(mode==='missing')await expect(check).toContainText('M01 未匹配');
    else if(mode==='conflict')await expect(check).toContainText('M03 有多个启用版本');
    else if(mode==='unbound')await expect(check).toContainText('预留时限未绑定');
    else if(mode==='model')await expect(check).toContainText('按车型匹配');
    else if(mode==='dirty')await expect(check).toContainText('先保存或撤销定价修改');
    else if(mode==='absent')await expect(check).toContainText('换用范围待核对');
    else if(mode==='readonly')await expect(check).toContainText('待更新 M03、M04');
    else await expect(check).toContainText('新增 1 款、移除 1 款');
   }
   await expect(page.getByRole('button',{name:/从第 .*版草稿核对文书|核对 R8 换版/})).toHaveCount(0);
  }finally{await page.close();}
 }
});

test('R8 draft review redirects to the other price without reusing the wrong source or opening a write form',async()=>{
 const next={...intakePrice,id:'v2',version:2};
 const pending={...latestGoods,productVersionId:'v2'};
 const page=await fixture(rulesHome+'&versionId=v1',undefined,{...reviewData,versions:[intakePrice,next],offers:[previousGoods,pending]});
 try{
  await showRules(page);
  await expect(page.getByRole('button',{name:'核对 R8 换版'})).toHaveCount(0);
  await expect(compareDraft(page)).toHaveCount(0);
  await page.getByRole('button',{name:'查看定价第 2 版的商品草稿'}).click();
  await expect(page.getByText(/主驾商品第 9 版 · 草稿/)).toBeVisible();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.getByRole('button',{name:'保存商品草稿'})).toHaveCount(0);
 }finally{await page.close();}
});

test('R8 draft review refuses a draft replaced by another operator between the list and editor',async()=>{
 const pending={...latestGoods,policyDraft:previousGoods.policyDraft};
 const offerPosts:unknown[]=[];
 const page=await fixture(rulesHome,undefined,{...reviewData,offers:[pending,previousGoods],offerPosts});
 try{
  await page.route('**/api/admin/luxury/maincar-offers/pending',r=>r.fulfill({json:pending}));
  await page.route('**/api/admin/luxury/maincar-offers/pending/publish-checks',r=>r.fulfill({json:{offerVersionId:'pending',revision:2,latest:false,independentReviewer:true,sourceBlockers:[],vehicles:[{id:'c1',blockers:[]}]}}));
  await showRules(page);
  await compareDraft(page).getByRole('button',{name:'从第 9 版草稿核对文书'}).click();
  await expect(page.getByText(/商品版本已变化/).first()).toBeVisible();
  await expect(page.getByRole('button',{name:'保存商品草稿'})).toHaveCount(0);
  assert.deepEqual(offerPosts,[]);
 }finally{await page.close();}
});

test('document-only release keeps the published price, two original cars and the hidden state until explicit confirmation',async()=>{
  const release={calls:[] as any[],reads:0,mode:'legacy'};
  const page=await fixture(rulesHome,undefined,{versions:[intakePrice],offers:[earlierOffer],release,yearChoice:'append'});
  try{
    await page.setViewportSize({width:1440,height:900});
    await page.getByRole('button',{name:'规则与文书',exact:true}).first().click();
    const open=page.getByRole('button',{name:'核对 R8 换版',exact:true});
    await open.click();
    const dialog=page.getByRole('dialog',{name:'核对 R8 换版'}),submit=dialog.getByRole('button',{name:'确认发布 R8 新版'});
    await expect(dialog).toContainText('保留下架状态');
    await expect(dialog).toContainText('履约车辆 · 2 台');
    await expect(dialog).toContainText('按车型自动匹配');
    await expect(dialog).toContainText('原定价');
    await expect(dialog).toContainText('2018 款');
    await expect(dialog).toContainText('场景车临租日价');
    await expect(dialog.getByLabel('履约车辆范围')).toHaveCount(0);
    await expect(dialog.getByRole('table',{name:'本次发布价格'}).locator('tbody tr')).toHaveCount(3);
    await expect(submit).toBeEnabled();
    await dialog.screenshot({path:'.artifacts/center/r8-transition.png',animations:'disabled'});
    await page.setViewportSize({width:390,height:844});
    assert.ok(await dialog.locator('.lc-release-main').evaluate(el=>el.scrollWidth<=el.clientWidth+1));
    await dialog.screenshot({path:'.artifacts/center/r8-transition-compact.png',animations:'disabled'});
    await page.setViewportSize({width:1440,height:900});
    await dialog.getByRole('button',{name:'取消'}).click();
    await expect(dialog).toHaveCount(0);
    assert.equal(release.calls.length,0);
    await open.click();
    await submit.click();
    await expect(page.getByRole('button',{name:'重新读取结果'})).toBeVisible();
    const {idempotencyKey,...body}=release.calls[0];
    assert.ok(idempotencyKey);
    assert.deepEqual(body,{revision:1,stockMode:'MODEL',planHash:'c'.repeat(64),r8FromOfferVersionId:earlierOffer.id});
    await page.getByRole('button',{name:'重新读取结果'}).click();
    await expect(page.getByText('R8 商品新版已发布并核对，沿用原定价。',{exact:true})).toBeVisible();
    assert.equal(release.calls.length,1);
  }finally{await page.close();}
});
test('document-only release rejects a different scope, inactive terms and missing write rights',async()=>{
  const release={calls:[] as any[],reads:0,mode:'tampered'};
  for(const mode of ['tampered','inactive','newer','preview','bound','unknown']){
    release.mode=mode;
    const rights=mode==='preview'?['products.read','luxury.read','model-definitions.read','goods.read','vehicles.read','legal-documents.read']:undefined;
    const live={...earlierOffer,documentRelease:mode==='bound'?'R8':mode==='unknown'?undefined:'R7'};
    const offers=mode==='newer'?[live,{...offer,id:'fresh',version:5}]:[live];
    const page=await fixture(rulesHome,undefined,{versions:[intakePrice],offers,release,intakeRights:rights,r8:mode==='newer'?draftDocuments:undefined});
    try{
      await page.getByRole('button',{name:'规则与文书',exact:true}).first().click();
      await expect(page.getByRole('table',{name:'文书引用与生效版本'})).toBeVisible();
      const open=page.getByRole('button',{name:'核对 R8 换版',exact:true});
      if(mode==='inactive'||mode==='tampered'){
        await open.click();
        const dialog=page.getByRole('dialog',{name:'核对 R8 换版'});
        await expect(dialog.getByRole('button',{name:'确认发布 R8 新版'})).toBeDisabled();
        await expect(dialog).toContainText(mode==='inactive'?'请先核对已启用的主驾合同 R8':'原商品或换用范围已变化');
      }else await expect(open).toHaveCount(0);
      assert.equal(release.calls.length,0);
    }finally{await page.close();}
  }
});
test('model release previews matched stock and excluded reasons, handles switches and checks the posted scope',async()=>{
 const live={...version,configurationVersion:3,months:3,mileagePerMonthKm:1800,scarceVehicle:false,termMonthlyFees:{3:310003,6:270002,12:230001},termDepositAmounts:{3:199900,6:188800,12:177700}};
 const draft={...live,id:'draft-gt',version:2,revision:6,status:'DRAFT',publishedBy:undefined,publishedAt:undefined,termMonthlyFees:{3:300003,6:260002,12:220001}};
 const active={...offer,id:'o2',version:2,status:'PUBLISHED',canApply:true,models:[{brand:'合成',name:'试验车型',modelYear:2026}],
  termMonthlyFees:live.termMonthlyFees,termDepositAmounts:live.termDepositAmounts,mileagePolicy:{monthlyAllowanceKm:1800},
  availableVehicleIds:['c1'],policyDraft:{...offer.policyDraft,monthlyPolicyDocumentId:'expired',sceneModelDefinitionIds:['m1']}};
 const release={calls:[] as any[],reads:0,mode:'match'};
 const page=await fixture('#luxury-product-workbench?center=1&record=p1&view=details',undefined,{versions:[draft,live] as any,offers:[active],release});
 const dialog=page.getByRole('dialog',{name:'确认发布新版'});
 const open=page.getByRole('button',{name:'发布新版',exact:true});
 const submit=dialog.getByRole('button',{name:'确认发布新版'});
 try{
  await page.getByRole('button',{name:'客户端预览',exact:true}).click();
  await open.click();
  const mode=dialog.getByLabel('履约车辆范围');
  await expect(mode).toHaveValue('SELECTED');
  await expect(dialog.getByText('主驾合同 R8 · 直订', {exact:true})).toBeVisible();
  await mode.selectOption('MODEL');
  await expect(dialog).toContainText('履约车辆 · 2 台');
  await expect(dialog).toContainText('符合条件的新增车');
  await dialog.getByText('未纳入 · 1 台').click();
  await expect(dialog.getByText('暂不共享 · 共享车源未启用')).toBeVisible();
  await mode.selectOption('SELECTED');
  await expect(dialog).toContainText('履约车辆 · 1 台');
  await expect(dialog.getByText('符合条件的新增车')).toHaveCount(0);
  await mode.selectOption('MODEL');
  await expect(dialog).toContainText('履约车辆 · 2 台');
  assert.equal(release.calls.length,0);
  await submit.click();
  await expect(page.getByRole('button',{name:'重新读取结果'})).toBeVisible();
  assert.equal(release.calls.length,1);
  assert.equal(release.calls[0].stockMode,'MODEL');
  assert.equal(release.calls[0].planHash,'b'.repeat(64));
  await page.getByRole('button',{name:'重新读取结果'}).click();
  await expect(page.getByText('定价、履约车辆和主驾商品已发布并核对。',{exact:true})).toBeVisible();
  assert.equal(release.calls.length,1);
 }finally{await page.close();}
});
test('center combined release previews side effects, blocks excluded VINs and verifies the actual published record',async()=>{
 const live={...version,configurationVersion:3,months:3,mileagePerMonthKm:1800,scarceVehicle:false,termMonthlyFees:{3:310003,6:270002,12:230001},termDepositAmounts:{3:199900,6:188800,12:177700}};
 const draft={...live,id:'draft-gt',version:2,revision:6,status:'DRAFT',publishedBy:undefined,publishedAt:undefined,termMonthlyFees:{3:300003,6:260002,12:220001}};
 const active={...offer,id:'o2',version:2,status:'PUBLISHED',canApply:true,models:[{brand:'合成',name:'试验车型',modelYear:2026}],
  termMonthlyFees:live.termMonthlyFees,termDepositAmounts:live.termDepositAmounts,mileagePolicy:{monthlyAllowanceKm:1800},
  availableVehicleIds:['c1'],policyDraft:{...offer.policyDraft,monthlyPolicyDocumentId:'expired',sceneModelDefinitionIds:['m1']}};
 const release={calls:[] as any[],reads:0,mode:'blocked'};
 const page=await fixture('#luxury-product-workbench?center=1&record=p1&view=details',undefined,{versions:[draft,live] as any,offers:[active],release});
 const dialog=page.getByRole('dialog',{name:'确认发布新版'});
 const open=page.getByRole('button',{name:'发布新版',exact:true});
 const submit=dialog.getByRole('button',{name:'确认发布新版'});
 try{
  await page.getByRole('button',{name:'客户端预览',exact:true}).click();
  await expect(open).toBeEnabled();
  await open.click();
  await expect(dialog).toContainText('未启用共享车源');
  await expect(submit).toBeDisabled();
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  release.mode='ready';
  await open.click();
  await expect(submit).toBeEnabled();
  await expect(dialog).toContainText('合成实车');
  await expect(dialog).toContainText('保留下架');
  await expect(dialog).toContainText('2,600.02');
  for(const width of [1440,1100,768,390]){
   await page.setViewportSize({width,height:840});
   assert.equal(await dialog.evaluate(el=>el.scrollWidth<=el.clientWidth&&el.getBoundingClientRect().width<=innerWidth),true);
   await page.screenshot({path:'.artifacts/center/combined-release-'+width+'.png'});
  }
  await dialog.getByRole('button',{name:'取消'}).click();
  assert.equal(release.calls.length,0);
  await open.click();
  await submit.click();
  await expect(page.getByRole('button',{name:'重新读取结果'})).toBeVisible();
  assert.equal(release.calls.length,1);
  assert.equal(release.calls[0].revision,6);assert.equal(release.calls[0].planHash,'a'.repeat(64));
  assert.ok(release.calls[0].idempotencyKey);
  assert.deepEqual(Object.keys(release.calls[0]).sort(),['idempotencyKey','planHash','revision']);
  await page.getByRole('button',{name:'重新读取结果'}).click();
  await expect(page.getByText('定价、履约车辆和主驾商品已发布并核对。',{exact:true})).toBeVisible();
  assert.equal(release.calls.length,1);
  assert.equal(release.reads,2);
 }finally{await page.close();}
});

const yearPrices={...version,configurationVersion:3,months:3,mileagePerMonthKm:1800,scarceVehicle:false,
 termMonthlyFees:{3:310003,6:270002,12:230001},termDepositAmounts:{3:199900,6:188800,12:177700}};
const pricingRoute='#luxury-product-workbench?center=1&record=p1&view=details&versionId=v1';
const sceneListPath='/api/admin/luxury/scene-offers',readinessPath='/api/admin/luxury/maincar-readiness';
const globalLookups=(paths:string[])=>paths.filter(p=>p===sceneListPath||p===readinessPath).sort();
test('workbench defers global requests until expanded and retries a failed catalog when reopened',async()=>{
 const reads:string[]=[];
 const page=await fixture('#luxury-product-workbench?center=1',undefined,{scope:scopeFixture(),reads,failOnce:sceneListPath});
 try{
  const table=page.getByRole('table',{name:'豪车产品发布进度'});
  await expect(table).toContainText('已选 4 个车型');
  assert.deepEqual(globalLookups(reads),[]);
  assert.ok(!reads.includes('/api/admin/legal-documents'));
  const settings=page.getByRole('button',{name:'全局设置',exact:true}),panel=page.locator('#lt-global');
  await settings.click();
  await expect(panel).toBeVisible();
  await expect.poll(()=>globalLookups(reads)).toEqual([readinessPath,sceneListPath]);
  await expect(panel.getByText(/合成配置读取失败/)).toBeVisible();
  const summary=panel.locator('#luxury-workbench-calendar summary');
  await summary.click();
  const date=panel.getByLabel('覆盖开始日期',{exact:true});
  await date.fill('2027-03-01');
  await panel.getByRole('button',{name:'收起设置'}).click();
  await expect(panel).toBeHidden();
  await expect(page.getByText(/合成配置读取失败/)).not.toBeVisible();
  await settings.click();
  await expect.poll(()=>globalLookups(reads)).toEqual([readinessPath,readinessPath,sceneListPath,sceneListPath]);
  await expect(panel.getByText(/合成配置读取失败/)).toHaveCount(0);
  await expect(date).toHaveValue('2027-03-01');
  await expect(date).toBeEditable();
 }finally{await page.close();}
});

test('workbench defers unrelated reads on scope save and opens the calendar explicitly',async()=>{
 const scope=scopeFixture(),reads:string[]=[];
 const page=await fixture('#luxury-product-workbench?center=1&record=p1&view=supply&versionId=v1',undefined,{scope,reads});
 try{
  const box=page.getByRole('region',{name:'换用范围与库存'});
  await expect(box).toContainText('已选 4 个车型');await expect(box).toContainText('Urus 2018款');
  await box.getByRole('button',{name:'编辑换用范围'}).click();
  await box.getByRole('checkbox',{name:/Urus 2021款/}).check();
  await box.getByRole('button',{name:'保存并发布'}).click();
  const dialog=page.getByRole('dialog',{name:'确认发布新版'});
  await expect(dialog).toContainText('Urus 2021款');
  await dialog.getByRole('button',{name:'确认发布新版'}).click();
  await expect(box).toContainText('线上商品第 5 版');await expect(box).toContainText('已选 5 个车型');
  await expect(box).toContainText('Urus 2021款');
  assert.equal(scope.writes.length,2);
  assert.deepEqual(globalLookups(reads),[]);
  assert.ok(reads.includes('/api/admin/luxury/scene-stock'));
  assert.ok(reads.includes('/api/admin/luxury/maincar-stock/v1'));
  await page.getByRole('button',{name:'核对平台排期日历',exact:true}).click();
  await expect(page.getByLabel('覆盖开始日期',{exact:true})).toBeVisible();
  await expect.poll(()=>globalLookups(reads)).toEqual([readinessPath,sceneListPath]);
  assert.equal(scope.writes.length,2);
 }finally{await page.close();}
});

test('workbench defers further directory pages after closing settings or cancelling the selection',async()=>{
 const page=await fixture('#luxury-product-workbench?center=1',undefined,{scope:scopeFixture()});
 try{
  const table=page.getByRole('table',{name:'豪车产品发布进度'});
  await expect(table).toContainText('已选 4 个车型');
  async function dismissRead(path:string,open:()=>Promise<void>,close:()=>Promise<void>){
   const filter=(url:URL)=>url.pathname===path;
   const requested=page.waitForRequest(r=>filter(new URL(r.url())));
   let release!:()=>void;
   const hold=new Promise<void>(resolve=>{release=resolve;});
   await page.route(filter,async route=>{
    await hold;
    await route.fulfill({json:{items:[],total:0,page:1,pageSize:100}}).catch(()=>{});
   });
   try{
    await open();
    const request=await requested;
    const failed=page.waitForEvent('requestfailed',r=>r===request);
    await close();
    await failed;
   }finally{release();await page.unroute(filter);}
  }
  await dismissRead(sceneListPath,
   ()=>page.getByRole('button',{name:'全局设置',exact:true}).click(),
   ()=>page.getByRole('button',{name:'收起设置',exact:true}).click());
  await table.getByRole('button',{name:'管理',exact:true}).click();
  await page.getByRole('navigation',{name:'车型详情'}).getByText('履约与换用').click();
  const box=page.getByRole('region',{name:'换用范围与库存'});
  await expect(box).toContainText('Urus 2018款');
  await dismissRead('/api/admin/model-definitions',
   ()=>box.getByRole('button',{name:'编辑换用范围'}).click(),
   ()=>box.getByRole('button',{name:'取消',exact:true}).click());
  await expect(box).toContainText('已选 4 个车型');
 }finally{await page.close();}
});

test('scene scope edits the four selected model years inline without charging or changing stock',async()=>{
 const scope=scopeFixture();
 const page=await fixture('#luxury-product-workbench?center=1&record=p1&view=supply&versionId=v1',undefined,{scope});
 try{
  const box=page.getByRole('region',{name:'换用范围与库存',exact:true});
  await expect(box).toContainText('已选 4 个车型');await expect(box).toContainText('Urus 2018款');
  await scopeShot(page,'scope-view');await box.getByRole('button',{name:'编辑换用范围'}).click();
  const chosen=box.getByRole('checkbox',{name:/Urus 2018款/}),other=box.getByRole('checkbox',{name:/Urus 2021款/});
  await expect(chosen).toBeChecked();await chosen.uncheck();
  await expect(box).toContainText('已选 3 个车型');
  await box.getByRole('searchbox').fill('Urus 2021');
  await expect(other).not.toBeChecked();await expect(box).toContainText('0 台可用');await other.check();
  await box.getByLabel('连续天数').selectOption('7');
  await expect(box.getByRole('button',{name:'刷新档期'})).toBeEnabled();
  await box.getByRole('button',{name:'刷新档期'}).click();
  await expect.poll(()=>scope.requests.filter(s=>s.includes('days=7')).length).toBeGreaterThan(1);
  await expect(other).toBeChecked();await box.getByRole('searchbox').clear();
  await expect(chosen).not.toBeChecked();await expect(other).toBeChecked();
  await expect(box).toContainText('已选 4 个车型');
  await box.getByRole('button',{name:'下一页'}).click();
  await expect(box.getByRole('checkbox',{name:/488 Spider 2019款/})).toBeVisible();
  await box.getByRole('button',{name:'上一页'}).click();await expect(other).toBeChecked();
  await box.getByRole('searchbox').fill('Urus 2021');
  await box.getByRole('button',{name:'只看已选'}).click();await expect(other).toBeChecked();
  await box.getByRole('button',{name:'取消',exact:true}).click();
  assert.equal(scope.writes.length,0);await expect(box).toContainText('Urus 2018款');await expect(box).not.toContainText('Urus 2021款');
  await box.getByRole('button',{name:'编辑换用范围'}).click();
  await expect(box.getByRole('searchbox')).toHaveValue('');
  await expect(box.getByRole('button',{name:'只看已选'})).toHaveAttribute('aria-pressed','false');
  await expect(box.getByLabel('连续天数')).toHaveValue('7');
  await chosen.uncheck();await other.check();
  await expect(box).toContainText('0 台可用');await scopeShot(page,'scope-edit');
  await box.getByRole('button',{name:'保存并发布'}).click();
  const dialog=page.getByRole('dialog',{name:'确认发布新版'});
  await expect(dialog).toContainText('新增');await expect(dialog).toContainText('Urus 2021款');
  await expect(dialog).toContainText('移除');await expect(dialog).toContainText('Urus 2018款');
  assert.equal(scope.writes.length,1);assert.equal(scope.live.status,'PUBLISHED');
  assert.deepEqual(scope.writes[0].body.sceneModelDefinitionIds,['m2','m4','m5','m6']);
  await scopeShot(page,'scope-confirm',true);
  await dialog.getByRole('button',{name:'确认发布新版'}).click();
  await expect(page.getByText(/线上商品第 5 版/).first()).toBeVisible();
  await expect(box).toContainText('已选 4 个车型');await expect(box).toContainText('Urus 2021款');
  assert.equal(scope.writes.length,2);assert.equal(scope.offers[0].status,'PUBLISHED');
 }finally{await page.close();}
});

const scopeRoute='#luxury-product-workbench?center=1&record=p1&view=supply&versionId=v1';
const scopeBox=(page:Page)=>page.getByRole('region',{name:'换用范围与库存',exact:true});
async function scopeShot(page:Page,name:string,dialog=false){
 const folder=process.env.LUXURY_SCOPE_QA_DIR;
 if(!folder)return;
 await mkdir(folder,{recursive:true});
 const original=page.viewportSize()!;
 const target=dialog?page.getByRole('dialog',{name:'确认发布新版'}):scopeBox(page);
 for(const width of [1440,1024,768,390]){
  await page.setViewportSize({width,height:width<768?844:1040});
  await expect(target).toBeVisible();
  await expect.poll(()=>page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
  await expect.poll(()=>target.evaluate(e=>e.scrollWidth<=e.clientWidth+1)).toBe(true);
  await target.screenshot({path:folder+'/'+name+'-'+width+'.png',animations:'disabled'});
 }
 await page.setViewportSize(original);
}

test('scene scope requires an explicit main-only choice and saves a new draft without touching the live vehicle',async()=>{
 const scope=scopeFixture('draft'),page=await fixture(scopeRoute,undefined,{scope});
 try{
  const box=scopeBox(page);
  await expect(box).toContainText('商品草稿第 5 版');
  await box.getByRole('button',{name:'编辑换用范围'}).click();
  await expect(box.getByRole('checkbox',{name:/Roma/})).toBeChecked();
  await expect(box.getByRole('checkbox',{name:/Urus 2018款/})).not.toBeChecked();
  const checked=box.getByRole('checkbox',{checked:true});
  await expect(checked).toHaveCount(4);
  for(let i=0;i<4;i++)await checked.first().uncheck();
  await expect(box.getByRole('button',{name:'保存草稿'})).toBeDisabled();
  await expect(box.getByRole('button',{name:'保存并发布'})).toBeDisabled();
  await expect(box).toContainText('至少勾选一个车型');
  await box.getByRole('radio',{name:'仅主驾'}).check();
  await scopeShot(page,'scope-only');
  await box.getByRole('button',{name:'保存草稿'}).click();
  await expect(box).toContainText('商品草稿第 6 版');
  await expect(box).toContainText('仅主驾');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  assert.equal(scope.writes.length,1);assert.ok(scope.writes[0].path.endsWith('/o5/scene-scope-drafts'));
  assert.equal(scope.writes[0].body.mode,'MAINCAR_ONLY');assert.deepEqual(scope.writes[0].body.sceneModelDefinitionIds,[]);
  assert.equal(scope.offers[0].title,'保留运营改过的商品名');assert.equal(scope.offers[0].status,'DRAFT');
  assert.deepEqual(scope.live.policyDraft.sceneModelDefinitionIds,['m2','m3','m4','m5']);
  await box.getByRole('button',{name:'核对并发布草稿'}).click();
  const dialog=page.getByRole('dialog');
  await expect(dialog).toContainText('保留运营改过的商品名');await expect(dialog).toContainText('仅主驾');
  await expect(dialog).toContainText('移除');await expect(dialog).toContainText('Urus 2018款');
  await dialog.getByRole('button',{name:'取消'}).click();
  await expect(dialog).toHaveCount(0);assert.equal(scope.writes.length,1);assert.equal(scope.live.status,'PUBLISHED');
 }finally{await page.close();}
});

for(const mode of ['readonly','save-only','blocked','conflict','publish-conflict','bad-read','wrong-plan','hidden','automatic'])
 test('scene scope preserves the prior version and write permissions on '+mode,async()=>{
 const scope=scopeFixture(mode),page=await fixture(scopeRoute,undefined,{scope});
 try{
  const box=scopeBox(page),edit=box.getByRole('button',{name:'编辑换用范围'});
  if(mode==='readonly'){
   await expect(edit).toBeDisabled();await expect(box).toContainText('无权编辑');assert.equal(scope.writes.length,0);return;
  }
  await edit.click();
  const save=box.getByRole('button',{name:'保存草稿'}),publish=box.getByRole('button',{name:'保存并发布'});
  await expect(save).toBeDisabled();
  const extra=box.getByRole('checkbox',{name:/Urus 2021款/});
  await extra.check();
  if(mode==='save-only'){
   await expect(publish).toHaveCount(0);await save.click();
   await expect(box).toContainText('商品草稿第 5 版');
   await expect(box.getByRole('button',{name:'核对并发布草稿'})).toHaveCount(0);
   assert.equal(scope.writes.length,1);return;
  }
  await publish.click();
  const dialog=page.getByRole('dialog',{name:'确认发布新版'});
  if(mode==='conflict'||mode==='bad-read'){
   const action=mode==='conflict'?'重新读取并核对':'重新读取结果';
   await expect(page.getByRole('button',{name:action})).toBeVisible();
   await expect(dialog).toHaveCount(0);await expect(extra).toBeChecked();
   assert.equal(scope.writes.length,1);assert.equal(scope.live.status,'PUBLISHED');
   if(mode==='conflict'){
    await page.getByRole('button',{name:action}).click();await expect(edit).toBeEnabled();
    assert.equal(scope.offers.length,1);
   }
   return;
  }
  await expect(dialog).toBeVisible();await expect(dialog).toContainText('换用范围');
  const confirm=dialog.getByRole('button',{name:'确认发布新版'});
  if(mode==='blocked'||mode==='wrong-plan'){
   await expect(dialog).toContainText(mode==='blocked'?'请补齐履约车辆的保险资料':'商品版本或换用范围已变化');
   await expect(confirm).toBeDisabled();
   if(mode==='blocked')await scopeShot(page,'scope-blocked',true);
  }else if(mode==='publish-conflict'){
   await confirm.click();
   await expect(page.getByRole('button',{name:'重新读取并核对'})).toBeVisible();
   await expect(box).toContainText('草稿已保留');
  }else{
   await expect(dialog).toContainText(mode==='automatic'?'保留按车型自动匹配':'保留下架状态');
   await expect(confirm).toBeEnabled();
   if(mode==='automatic'){
    await confirm.click();await expect(box).toContainText('线上商品第 5 版');
    assert.equal(scope.offers[0].policyDraft.stockMode,'MODEL');assert.equal(scope.writes.length,2);return;
   }
  }
  if(mode!=='publish-conflict')await dialog.getByRole('button',{name:'取消'}).click();
  await expect(box).toContainText('商品草稿第 5 版');
  assert.equal(scope.writes.length,mode==='publish-conflict'?2:1);
  assert.equal(scope.live.status,'PUBLISHED');assert.equal(scope.offers[0].status,'DRAFT');
 }finally{await page.close();}
});

for(const mode of ['publish-readback','publish-unknown'])
 test('scene scope avoids claiming the draft is still pending when release is uncertain on '+mode,async()=>{
 const scope=scopeFixture(mode),page=await fixture(scopeRoute,undefined,{scope});
 try{
  const box=scopeBox(page);
  await box.getByRole('button',{name:'编辑换用范围'}).click();
  await box.getByRole('checkbox',{name:/Urus 2021款/}).check();
  await box.getByRole('button',{name:'保存并发布'}).click();
  await page.getByRole('dialog').getByRole('button',{name:'确认发布新版'}).click();
  const readback=mode==='publish-readback';
  const recovery=page.getByRole('button',{name:readback?'重新读取结果':'按原内容重试'});
  await expect(recovery).toBeVisible();assert.equal(scope.writes.length,2);
  await expect(box).not.toContainText('草稿已保留');
  await expect(box).toContainText(readback?'已提交，等待读回核对':'发布结果待确认');
  await expect(box.getByRole('button',{name:'编辑换用范围'})).toBeDisabled();
  await recovery.click();
  await expect(box).toContainText('已发布并核对换用范围');
  await expect(box).toContainText('线上商品第 5 版');
  assert.equal(scope.writes.length,readback?2:3);
  if(!readback)assert.deepEqual(scope.writes[1],scope.writes[2]);
 }finally{await page.close();}
});

test('selected vehicle shortcut opens the scoped checklist in the workbench and retains the prior choice',async()=>{
 const offerPosts:unknown[]=[];
 const page=await fixture(pricingRoute,undefined,{yearChoice:'append',versions:[{...yearPrices}],offers:[offer],offerPosts});
 try{
  await page.getByRole('button',{name:'履约与换用',exact:true}).first().click();
  await page.getByRole('button',{name:'调整履约实车',exact:true}).click();
  const editor=page.getByRole('region',{name:'主驾商品操作区'});
  const chosen=editor.getByRole('group',{name:'实际库存车辆'}).getByRole('checkbox',{name:/合成实车/});
  await expect(chosen).toBeChecked();
  await expect(editor.getByLabel('关联定价方案',{exact:true})).toHaveValue('v1');
  await expect(editor.getByLabel('对客商品名',{exact:true})).toHaveValue(offer.title);
  await chosen.uncheck();
  await expect(editor).toContainText('已勾选 0 台');
  await expect(editor.getByRole('button',{name:'保存商品草稿'})).toBeDisabled();
  await chosen.check();
  await expect(editor).toContainText('已勾选 1 台');
  await expect(editor).toContainText('无需逐车上架');
  assert.equal(offerPosts.length,0);
  assert.match(page.url(),/#luxury-product-workbench/);
 }finally{await page.close();}
});
test('selected draft distinguishes an automatic new association from an explicit stock stop',async()=>{
 const page=await fixture(pricingRoute,undefined,{draftStock:true,yearChoice:'append',versions:[{...yearPrices}],offers:[{...offer,vehicleIds:['c1','c2']}]});
 try{
  await page.getByRole('button',{name:'履约与换用',exact:true}).first().click();
  const scope=page.getByRole('region',{name:'车型履约车源'});
  await expect(scope).toContainText('已勾选 2 台');
  const ok=scope.getByRole('row').filter({hasText:'合成实车甲'}),blocked=scope.getByRole('row').filter({hasText:'合成实车乙'});
  await expect(ok).toContainText('发布时自动关联');
  await expect(ok).not.toContainText('已停止');
  await expect(ok).toContainText('符合条件');
  await expect(blocked).toContainText('履约方案已停止或隐藏');
  await expect(blocked).not.toContainText('发布时自动关联');
  await expect(scope).toContainText('符合条件 1 台');
 }finally{await page.close();}
});
test('maincar identity separates the model, pricing name and the two goods versions',async()=>{
 const prices={...yearPrices,version:6,name:'城市出行内部方案'};
 const previous={...yearPrices,id:'v0',version:5,status:'SUSPENDED'};
 const models=[{id:'m1',brand:'合成品牌',name:'合成车型',modelYear:2018}];
 const draft={...offer,title:'周末旅行',version:4,models,yearMin:2018,yearMax:2018};
 const online={...draft,id:'o0',productVersionId:'v0',title:'城市漫游',version:3,status:'PUBLISHED',canApply:false};
 const page=await fixture(pricingRoute,undefined,{yearChoice:'append',versions:[prices,previous],offers:[draft,online]});
 try{
  const head=page.locator('.lc-desk>header');
  await expect(head.getByRole('heading',{name:'合成品牌 合成车型 · 2018 款',exact:true})).toBeVisible();
  for(const label of ['定价第 6 版','线上商品第 3 版','商品草稿第 4 版'])await expect(head).toContainText(label);
  await expect(head).not.toContainText('城市出行内部方案');
  const field=page.getByRole('textbox',{name:'内部定价方案名',exact:true});
  await expect(field).toHaveValue(prices.name);
  await field.fill('内部试算');
  await expect(head).not.toContainText('内部试算');
  await field.fill(prices.name);
  await page.getByRole('button',{name:'履约与换用',exact:true}).first().click();
  const panel=page.getByRole('group',{name:'商品草稿第 4 版',exact:true});
  await expect(panel).toContainText('对客商品名');
  await expect(panel).toContainText(draft.title);
  await expect(panel).not.toContainText(online.title);
  await expect(panel.getByRole('button',{name:'办理草稿',exact:true})).toBeVisible();
  await expect(head.getByRole('heading')).toHaveText('合成品牌 合成车型 · 2018 款');
  await page.getByLabel('定价版本',{exact:true}).selectOption('v0');
  await expect(head).toContainText('定价第 5 版');
  await expect(head).not.toContainText('商品草稿第 4 版');
  await expect(head).toContainText('线上商品第 3 版');
 }finally{await page.close();}
});
test('maincar identity never presents an unverified internal label as the vehicle or a public good',async()=>{
 const page=await fixture(pricingRoute,undefined,{versions:[{...version,name:'内部用代码'}],offers:[]});
 try{
  const heading=page.locator('.lc-desk>header h2');
  await expect(heading).not.toHaveText('内部用代码');
  await expect(page.locator('.lc-desk>header')).not.toContainText('线上商品第');
  await expect(page.locator('.lc-desk')).toContainText('内部定价方案');
 }finally{await page.close();}
});
test('year selection returns to the actual saved fields without losing unrelated edits',async()=>{
 const pricingDraftPosts:any[]=[];
 const page=await fixture(pricingRoute,undefined,{yearChoice:'append',versions:[{...yearPrices}],offers:[offer],pricingDraftPosts});
 try{
  const year=page.getByRole('checkbox',{name:'2021 款'}),publish=page.getByRole('button',{name:'发布新版',exact:true});
  const save=page.getByRole('button',{name:'保存草稿',exact:true});
  const fee=page.getByLabel('6 个月档月费（元）',{exact:true}),input=page.locator('input[name=mileage]');
  await expect(publish).toBeEnabled();await expect(save).toBeDisabled();
  await year.check();await expect(save).toBeEnabled();
  await year.uncheck();await expect(save).toBeDisabled();await expect(publish).toBeEnabled();
  await expect(page.getByText(/有未保存的定价修改/)).toHaveCount(0);
  await fee.fill('2600.2');await year.check();await year.uncheck();
  await expect(save).toBeEnabled();await expect(fee).toHaveValue('2600.2');
  await fee.fill('2700.02');await expect(save).toBeDisabled();
  await input.fill('1801');await year.check();await year.uncheck();await expect(save).toBeEnabled();
  await input.fill('1800');await expect(save).toBeDisabled();
  const mode=page.getByLabel('预约分类',{exact:true});
  await mode.selectOption('scarce');await expect(save).toBeEnabled();await mode.selectOption('normal');await expect(save).toBeDisabled();
  await fee.fill('9999');await expect(publish).toBeDisabled();
  await fee.fill('2700.02');await expect(publish).toBeEnabled();await expect(save).toBeDisabled();
  assert.equal(pricingDraftPosts.length,0);
 }finally{await page.close();}
});
test('year selection saves one price then opens review on the verified version, without publishing',async()=>{
 const pricingDraftPosts:any[]=[],release={calls:[] as any[],reads:0,mode:'match'};
 const page=await fixture(pricingRoute,undefined,{yearChoice:'append',versions:[{...yearPrices}],offers:[offer],pricingDraftPosts,release});
 try{
  const year=page.getByRole('checkbox',{name:'2021 款'});
  const publish=page.getByRole('button',{name:'发布新版',exact:true});
  await year.check();await expect(publish).toBeEnabled();
  await expect(page.locator('.lc-bar')).toContainText('先保存草稿');
  await publish.click();
  await expect(page).toHaveURL(/view=preview/);await expect(page).toHaveURL(/versionId=draft-gt/);
  await expect(page.getByRole('button',{name:'保存草稿',exact:true})).toBeDisabled();
  await expect(page.getByText('定价草稿已保存',{exact:false})).toBeVisible();
  const dialog=page.getByRole('dialog',{name:'确认发布新版'});
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole('button',{name:'确认发布新版'})).toBeEnabled();
  await dialog.getByRole('button',{name:'取消'}).click();
  assert.equal(pricingDraftPosts.length,1);
  assert.deepEqual(pricingDraftPosts[0].modelDefinitionIds,['m1','m2']);
  assert.equal(release.calls.length,0);
  await page.getByRole('navigation',{name:'车型详情'}).getByText('定价与里程').click();
  await expect(year).toBeChecked();
  await year.uncheck();await year.check();await expect(page.getByRole('button',{name:'保存草稿',exact:true})).toBeDisabled();
 }finally{await page.close();}
});
test('year selection on an existing draft keeps the draft number and requires review again',async()=>{
 const pricingDraftPosts:any[]=[],release={calls:[] as any[],reads:0,mode:'match'};
 const page=await fixture(pricingRoute.replace('versionId=v1','versionId=draft-gt'),undefined,{yearChoice:'append',versions:[{...yearPrices,version:2,id:'draft-gt',status:'DRAFT',revision:5},{...yearPrices}],offers:[{...offer,id:'o2',yearMin:2018,yearMax:2018,productVersionId:'draft-gt'}],pricingDraftPosts,release});
 try{
  const year=page.getByRole('checkbox',{name:'2021 款'});
  const publish=page.getByRole('button',{name:'发布新版',exact:true});
  await year.check();await expect(publish).toBeEnabled();
  await expect(page.locator('.lc-bar')).toContainText('先保存草稿');
  await publish.click();
  await expect(page).toHaveURL(/view=preview/);await expect(page).toHaveURL(/versionId=draft-gt/);
  await expect(page.getByRole('button',{name:'保存草稿',exact:true})).toBeDisabled();
  await expect(page.getByText('定价草稿已保存',{exact:false})).toBeVisible();
  const dialog=page.getByRole('dialog',{name:'确认发布新版'});
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole('button',{name:'确认发布新版'})).toBeEnabled();
  await expect(dialog).toContainText('定价适用年款');
  await expect(dialog).toContainText('2018、2021 款');
  await expect(dialog).toContainText('商品承诺年款');
  await expect(dialog).toContainText('新增年款未纳入本次商品');
  await dialog.getByRole('button',{name:'取消'}).click();
  assert.equal(pricingDraftPosts.length,1);
  assert.deepEqual(pricingDraftPosts[0].modelDefinitionIds,['m1','m2']);
  assert.equal(release.calls.length,0);assert.equal(pricingDraftPosts[0].revision,5);
  await page.getByRole('navigation',{name:'车型详情'}).getByText('定价与里程').click();
  await expect(year).toBeChecked();
  await year.uncheck();await year.check();await expect(page.getByRole('button',{name:'保存草稿',exact:true})).toBeDisabled();
 }finally{await page.close();}
});
test('year selection mismatch after save never reviews a different scope or reposts',async()=>{
 const pricingDraftPosts:any[]=[],release={calls:[] as any[],reads:0,mode:'match'};
 const page=await fixture(pricingRoute,undefined,{yearChoice:'mismatch',versions:[{...yearPrices}],offers:[offer],pricingDraftPosts,release});
 try{
  await page.getByRole('checkbox',{name:'2021 款'}).check();
  await page.getByRole('button',{name:'发布新版',exact:true}).click({timeout:3000});
  await expect(page.getByText(/年款与保存内容不一致/)).toBeVisible();
  await expect(page.getByRole('dialog',{name:'确认发布新版'})).toHaveCount(0);
  assert.equal(pricingDraftPosts.length,1);assert.equal(release.calls.length,0);
 }finally{await page.close();}
});

test('center detail keeps inline changes through five tabs, compares with live and saves one version without publishing',async()=>{
 const pricingDraftPosts:any[]=[];
 const live={...version,configurationVersion:3,months:3,mileagePerMonthKm:1800,scarceVehicle:false,termMonthlyFees:{3:310003,6:270002,12:230001},termDepositAmounts:{3:199900,6:188800,12:177700}};
 const draft={...live,id:'draft-gt',version:2,revision:6,status:'DRAFT',publishedBy:undefined,publishedAt:undefined,termMonthlyFees:{3:300003,6:260002,12:220001}};
 const active={...offer,id:'o2',version:2,status:'PUBLISHED',canApply:true,models:[{brand:'合成',name:'试验车型',modelYear:2026}],
  termMonthlyFees:live.termMonthlyFees,termDepositAmounts:live.termDepositAmounts,mileagePolicy:{monthlyAllowanceKm:1800},
  availableVehicleIds:['c1'],policyDraft:{...offer.policyDraft,monthlyPolicyDocumentId:'expired',sceneModelDefinitionIds:['m1']}};
 const documents=[{id:'valid',type:'usage-policy-luxury-maincar-monthly-v3',title:'合成里程',version:2,status:'PUBLISHED',confirmedAt:'2026-01-01',confirmedBy:'person',content:'核对材料'}];
 const page=await fixture('#luxury-product-workbench?center=1&record=p1&view=details',undefined,{versions:[draft,live] as any,offers:[active],pricingDraftPosts,documents});
 const nav=page.getByRole('navigation',{name:'车型详情'});
 try{
  await expect(nav.locator('button')).toHaveText(['定价与里程','履约与换用','商品图册','规则与文书','预览与发布']);
  const input=page.getByLabel('6 个月档月费（元）',{exact:true});
  await expect(input).toHaveValue('2600.02');
  await input.fill('3300.01');await expect(page.getByText(/月费须严格递减/)).toBeVisible();
  await expect(page.getByRole('button',{name:'保存草稿',exact:true})).toBeDisabled();
  await input.fill('2578.01');
  await expect(page.getByText('¥4,466.01',{exact:true})).toBeVisible();
  for(const width of [1440,1100,768,390]){
   await page.setViewportSize({width,height:890});assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
   await page.screenshot({path:'.artifacts/center/main-detail-'+width+'.png'});
  }
  await page.setViewportSize({width:1440,height:900});
  await nav.getByText('规则与文书').click();
  await expect(page.getByRole('table',{name:'文书引用与生效版本'})).toContainText('合成里程');
  await expect(page.getByRole('table',{name:'文书引用与生效版本'})).toContainText('版本有变化');
  await expect(page.getByRole('link',{name:'在合同中心核对主驾合同'})).toHaveAttribute('href',/view=maincar-drafts/);
  await expect(page.getByRole('link',{name:'在合同中心核对下单须知'})).toHaveAttribute('href',/view=notice-drafts/);
  await page.getByRole('button',{name:'客户端预览',exact:true}).click();
  await expect(page.getByRole('table',{name:'线上与本次定价'})).toContainText('2,578.01');
  await expect(page.getByRole('table',{name:'线上与本次定价'})).toContainText('2,700.02');
  await expect(page.getByRole('button',{name:'发布新版',exact:true})).toBeEnabled();
  await page.screenshot({path:'.artifacts/center/main-review.png'});
  await nav.getByText('定价与里程').click();await expect(input).toHaveValue('2578.01');
  page.once('dialog',d=>d.dismiss());await page.getByRole('button',{name:'返回车型列表'}).click();await expect(input).toHaveValue('2578.01');
  await page.getByRole('button',{name:'保存草稿',exact:true}).click();
  await expect.poll(()=>pricingDraftPosts.length).toBe(1);
  assert.equal(pricingDraftPosts[0].termMonthlyFees[6],257801);assert.equal(pricingDraftPosts[0].termDepositAmounts[6],188800);
  await expect(page.getByLabel('6 个月档月费（元）',{exact:true})).toHaveValue('2578.01');
  await expect(page.getByRole('button',{name:'保存草稿',exact:true})).toBeDisabled();
  await page.getByLabel('定价版本').selectOption('v1');await expect(input).toHaveCount(0);
  await expect(page.getByRole('table',{name:'订阅周期与首月费用'}).getByText('¥2,700.02',{exact:true})).toBeVisible();
 }finally{await page.close();}
});
test('抽卡商品图册单独保存、预览、发布和撤回，保留未保存的套餐编辑',async()=>{
 const packageWrites:any[]=[];
 const packageHistory=[{id:'box1',packageKey:'PERFORMANCE',version:1,revision:0,status:'DRAFT',name:'性能超跑',configuration:{name:'性能超跑',monthlyFen:310000,kilometersPerMonth:1500,ruleVersionId:'BLIND_BOX_FLEX_30D_V1',poolMappings:[],designatedModelIds:[],documents:{}}}];
 const photos=Object.fromEntries(['cover','detail','away'].map(slot=>[slot,{fileId:'picture-'+slot,credit:'PHOTO'}]));
 const draft={photos,headline:'沿江看夜色',city:'南京',walk:'秦淮河',walkNote:'河畔',sections:[{heading:'入夜',body:'路灯刚刚亮起。'},{heading:'拐角',body:'巷子里有家书店。'}],features:['城市','周末','长途'],away:{city:'上海',walk:'淮海路',caption:'梧桐树下。'}};
 const album={scopeKey:'d'.repeat(64),models:[],packageKey:'PERFORMANCE',revision:1,preset:null,draft,published:null,publishedAt:null,publishedRevision:null};
 const page=await fixture('#luxury-draw-workbench?center=1&package=PERFORMANCE',undefined,{packageHistory,packageWrites,album});
 try{
  page.on('dialog',dialog=>dialog.accept());
  const nav=page.getByRole('navigation',{name:'套餐详情'});
  const button=(name:string)=>page.getByRole('button',{name,exact:true});
  await page.getByLabel('月费（元）',{exact:true}).fill('2866.23');
  await nav.getByText('商品图册').click();
  await expect(page.locator('.pa-context')).toContainText('性能超跑');
  await expect(page.locator('.pa img').first()).toHaveAttribute('src',/PERFORMANCE\/album\/images\/picture-cover$/);
  await page.getByLabel('封面短句').fill('傍晚到江边');
  await button('上移散步路线').click();
  await button('隐藏下一站').click();
  await expect(button('显示下一站')).toBeVisible();
  await expect(button('发布图册')).toBeDisabled();
  await button('保存草稿').click();
  await expect(button('发布图册')).toBeEnabled();
  await button('手机预览').click();
  await expect(page.locator('dialog.pa-proof')).toContainText('傍晚到江边');
  await expect(page.locator('dialog.pa-proof img')).toHaveCount(2);
  const proof=await page.locator('dialog.pa-proof').innerText();
  assert.ok(proof.includes('秦淮河')&&proof.indexOf('秦淮河')<proof.indexOf('城市')&&!proof.includes('淮海路'));
  await button('关闭').click();await button('发布图册').click();
  await expect(button('查看线上版')).toBeVisible();
  await nav.getByText('预览与发布').click();
  await expect(page.locator('.lc-catalog-preview')).toContainText('傍晚到江边');
  await nav.getByText('商品图册').click();
  await button('撤回发布').click();
  await expect(page.getByText('已撤回发布，草稿已保留。',{exact:true})).toBeVisible();
  await nav.getByText('定价与里程').click();
  await expect(page.getByLabel('月费（元）',{exact:true})).toHaveValue('2866.23');
  assert.equal(album.revision,4);assert.equal(album.published,null);
  assert.deepEqual(packageWrites,[]);
 }finally{await page.close();}
});
test('抽卡三档费用按月预付，草稿与合同差异在定价及预览同时提示',async()=>{
 const packageHistory=[{id:'box1',packageKey:'PERFORMANCE',version:1,revision:0,status:'DRAFT',name:'性能超跑',configuration:{name:'性能超跑',monthlyFen:3523400,kilometersPerMonth:1500,ruleVersionId:'BLIND_BOX_FLEX_30D_V1',poolMappings:[],designatedModelIds:[],documents:{}}}];
 const page=await fixture('#luxury-draw-workbench?center=1&package=PERFORMANCE',undefined,{packageHistory});
 try{
  const nav=page.getByRole('navigation',{name:'套餐详情'});
  const table=page.getByRole('table',{name:'抽卡订阅周期与首期费用'});
  await expect(table).toBeVisible();
  const rows=table.locator('tbody tr');
  await expect(rows).toHaveCount(3);
  for(const [i,n] of [3,6,12].entries()){
   await expect(rows.nth(i).locator('th,td')).toHaveText([n+' 个月',n*30+' 天',(n===12?15:12)+' 个月','¥35,234.00','¥70,468.00','¥105,702.00']);
  }
  const warning=page.getByText(/与 R5 文书不一致/);
  await expect(warning).toHaveCount(0);
  await page.getByLabel('月费（元）',{exact:true}).fill('31789.09');
  await expect(warning).toContainText('¥35,234.00');
  await expect(rows.first()).toContainText('¥95,367.27');
  await page.getByLabel('每月里程（公里）',{exact:true}).fill('1600');
  await nav.getByText('预览与发布').click();
  await expect(warning).toContainText('1,500 公里');
  await expect(rows.nth(2)).toContainText('¥63,578.18');
  await expect(page.getByRole('button',{name:'发布新版',exact:true})).toBeDisabled();
  await nav.getByText('定价与里程').click();
  await page.getByLabel('月费（元）',{exact:true}).fill('');
  await expect(rows.first().locator('td').last()).toHaveText('待核对');
  await page.getByLabel('月费（元）',{exact:true}).fill('35234');
  await page.getByLabel('每月里程（公里）',{exact:true}).fill('1500');
  await expect(warning).toHaveCount(0);
  await page.screenshot({path:'.artifacts/center/draw-tiers.png'});
 }finally{await page.close();}
});
test('center package detail keeps draw rules and independent designation options when switching sections',async()=>{
 const pool={rows:[{year:2018,modelId:'m1',random:true,designated:false}],choices:[{modelId:'m1',brand:'兰博基尼',name:'Urus',year:2018,groupKey:'URUS',registered:1,available:1,designatedEligible:true}],templates:[],randomAvailable:1,checkedAt:'2026-12-15T10:00:00Z',through:'2027-01-14T10:00:00Z',otherDraft:null};
 const packageWrites:any[]=[];
 const packageHistory=[{id:'box1',packageKey:'PERFORMANCE',version:1,revision:0,status:'DRAFT',name:'性能超跑',configuration:{name:'性能超跑',monthlyFen:310000,kilometersPerMonth:1500,ruleVersionId:'BLIND_BOX_FLEX_30D_V1',poolMappings:[],designatedModelIds:[],documents:{}}}];
 const page=await fixture('#luxury-draw-workbench?center=1&package=PERFORMANCE',undefined,{packageHistory,packageWrites,pool});
 try{
  const nav=page.getByRole('navigation',{name:'套餐详情'});
  await expect(nav.locator('button')).toHaveText(['定价与里程','车池与指定换用','商品图册','规则与文书','预览与发布']);
  await expect(page.getByText(/15 个月内/).first()).toBeVisible();
  await page.getByLabel('月费（元）',{exact:true}).fill('2866.23');
  await nav.getByText('车池与指定换用').click();await expect(page.getByRole('table',{name:'车池车型及库存'})).toContainText('Urus');
  await nav.getByText('规则与文书').click();await expect(page.getByText(/签署文书 · 已选/)).toBeVisible();
  await expect(page.getByRole('link',{name:'在合同中心核对抽卡 R5'})).toHaveAttribute('href',/view=draw-drafts/);
  await nav.getByText('预览与发布').click();await expect(page.getByText('¥2,866.23',{exact:true}).first()).toBeVisible();
  await expect(page.getByRole('button',{name:'发布新版',exact:true})).toBeDisabled();
  await page.screenshot({path:'.artifacts/center/draw-review.png'});
  await nav.getByText('定价与里程').click();await expect(page.getByLabel('月费（元）',{exact:true})).toHaveValue('2866.23');
  await page.getByRole('button',{name:'保存草稿',exact:true}).click();
  await expect.poll(()=>packageWrites.length).toBe(1);assert.equal(packageWrites[0].configuration.monthlyFen,286623);
 }finally{await page.close();}
});
test('center opens the requested draw package and returns without leaving the draw product line',async()=>{
 const page=await fixture('#luxury-draw-workbench?center=1&package=PERFORMANCE');
 try{
  const back=page.getByRole('button',{name:'返回套餐列表'});
  await expect(back).toBeEnabled();await expect(page.getByRole('table',{name:'首发订阅包'})).not.toBeVisible();
  await back.click();const list=page.getByRole('table',{name:'首发订阅包'});
  await expect(list).toBeVisible();await expect(page.getByRole('navigation',{name:'豪车产品线'})).toHaveCount(0);
  await list.getByRole('button',{name:'管理',exact:true}).click();await expect(back).toBeVisible();
  await expect(page).toHaveURL(/luxury-draw-workbench.*package=PERFORMANCE/);
  await page.goBack();await expect(list).toBeVisible();
  await page.getByRole('button',{name:'全局设置'}).click();
  await expect(page.getByRole('heading',{name:'套餐规则与文书'})).toBeVisible();
 }finally{await page.close();}
});
test('center can start and abandon an empty product without opening a previous model',async()=>{
 const page=await fixture('#luxury-product-workbench?center=1');
 try{
  await page.getByRole('button',{name:'新建产品'}).click();await expect(page).toHaveURL(/view=create/);
  await expect(page.getByRole('heading',{name:'主驾定价配置'})).toBeVisible();
  await expect(page.getByRole('table',{name:'豪车产品发布进度'})).not.toBeVisible();
  await page.getByRole('button',{name:'返回车型列表'}).click();
  await expect(page.getByRole('table',{name:'豪车产品发布进度'})).toBeVisible();
 }finally{await page.close();}
});
test('center gathers five fulfilment vehicles under one model, keeps current prices distinct from draft and restores the list',async()=>{
 const live={...version,configurationVersion:3,months:3,mileagePerMonthKm:1800,scarceVehicle:false,termMonthlyFees:{3:310003,6:270002,12:230001},termDepositAmounts:{3:199900,6:188800,12:177700}};
 const draft={...live,id:'v2',version:2,status:'DRAFT',termMonthlyFees:{3:300003,6:260002,12:220001}};
 const active={...offer,...{id:'o2',version:2,status:'PUBLISHED',canApply:true},models:[{brand:'合成',name:'试验车型',modelYear:2026}],
  termMonthlyFees:live.termMonthlyFees,termDepositAmounts:live.termDepositAmounts,mileagePolicy:{monthlyAllowanceKm:1800},
  vehicleIds:['c1','c2','c3','c4','c5'],availableVehicleIds:['c1','c2','c3','c4','c5'],policyDraft:{...offer.policyDraft,sceneModelDefinitionIds:['x','y']}};
 const options={versions:[draft,live],offers:[{...active,id:'o1',version:1,vehicleIds:['retired']},active,{...offer,id:'o3',version:3,productVersionId:'v2'}]};
 const page=await fixture('#luxury-product-workbench?center=1',undefined,options);
 const table=page.getByRole('table',{name:'豪车产品发布进度'});
 try{
  await expect(table).toBeVisible();await expect(table.locator('tbody tr')).toHaveCount(1);
  await expect(table).toContainText('3,100.03');await expect(table).toContainText('1,999.00');
  await expect(table).toContainText('1,800');await expect(table).toContainText('5 / 5');
  await expect(table).toContainText('2 个车型');await expect(table.getByRole('link',{name:/5 \/ 5/})).toHaveAttribute('href',/#luxury-inventory\?modelId=m1/);
  const actions=table.locator('td:last-child button');await expect(actions).toHaveCount(1);await expect(actions).toHaveText('管理');
  await expect(page.getByRole('navigation',{name:'车型详情'})).toHaveCount(0);
  await expect(page.getByText('规则配置与当前版本')).not.toBeVisible();
  await page.getByLabel('查找车型产品').fill('试验');await page.getByLabel('筛选商品状态').selectOption('draft');
  for(const width of [1440,1100,768,390]){
   await page.setViewportSize({width,height:850});assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
   await page.screenshot({path:'.artifacts/center/main-'+width+'.png'});
  }
  await page.setViewportSize({width:1440,height:900});
  await actions.click();await expect(table).not.toBeVisible();
  const detail=page.getByRole('navigation',{name:'车型详情'});await expect(detail).toBeVisible();
  await expect(page.getByLabel('定价版本')).toHaveValue('v2');
  await page.getByRole('button',{name:'返回车型列表'}).click();
  await expect(page.getByLabel('查找车型产品')).toHaveValue('试验');await expect(page.getByLabel('筛选商品状态')).toHaveValue('draft');
  await table.getByText('合成 试验车型').click();await expect(table).not.toBeVisible();
  await page.goBack();await expect(table).toBeVisible();
  await page.reload();await expect(page.getByLabel('查找车型产品')).toHaveValue('试验');
  await page.getByRole('button',{name:'最新定价'}).click();await expect(table).toContainText('3,000.03');
  await expect(table).toContainText('未上架');await expect(table).not.toContainText('原商品仍展示原商品');
 }finally{await page.close();}
 const catalog=await fixture('#luxury-maincar-catalog',undefined,options);
 try{
  await expect(catalog.getByRole('table',{name:'主驾商品列表'}).locator('tbody tr')).toHaveCount(1);
  await expect(catalog.getByRole('table')).toContainText('3,100.03');
  await expect(catalog.getByRole('table')).not.toContainText('3,000.03');
  await expect(catalog.getByRole('table')).toContainText('5 / 5');
  await expect(catalog.getByText('上架 1 款',{exact:true})).toBeVisible();
  const search=catalog.getByLabel('搜索商品',{exact:true});
  await search.fill('合成主驾商品');await expect(catalog.getByRole('table')).toContainText('对客商品名');
  await expect(catalog.getByRole('table')).toContainText('合成主驾商品');
  await search.fill('合成主驾产品');await expect(catalog.getByRole('table').locator('tbody tr th')).toHaveCount(0);
  await search.fill('试验车型');
  await catalog.screenshot({path:'.artifacts/center/main-goods.png'});
 }finally{await catalog.close();}
});
test('center never counts a draft package as a published good and can enter a specific pool',async()=>{
 const page=await fixture('#luxury-draw-catalog',undefined,{packageHistory:[{id:'box1',packageKey:'PERFORMANCE',version:1,status:'DRAFT',name:'性能超跑',monthlyFen:300000}] as any});
 try{
  await expect(page.getByText('上架 0 个套餐',{exact:true})).toBeVisible();
  await expect(page.getByRole('table')).toContainText('未上架');
  await expect(page.getByRole('link',{name:'管理套餐'})).toHaveAttribute('href',/#luxury-draw-workbench\?package=PERFORMANCE/);
  await page.screenshot({path:'.artifacts/center/package-goods.png'});
 }finally{await page.close();}
});
test('商品图册按定价版本读取本地封面、特写和下一站，保存后可预览、发布及撤回',async()=>{
 const ai={fileId:'PRESET',credit:'AI'};
 const preset={sources:{cover:'/assets/drive/portofino.jpg',detail:'/assets/drive/openair.jpg',away:'/assets/drive/loft.jpg'},
  content:{headline:'梧桐树下的十四秒',features:['V8 动力','折叠硬顶','2+2 座椅'],city:'上海 · 淮海中路',walk:'田子坊 · 陕西南路 · 淮海中路',walkNote:'沿陕西南路向北，路灯次第亮起。',
   sections:[{heading:'从海港到淮海路',body:'打开折叠硬顶，抬头看梧桐枝叶间的晚霞。'},{heading:'带上周末的行李',body:'即使收起车顶，后备厢也能放下两只小型登机箱。'}],
   away:{city:'深圳 · 华侨城',walk:'华侨城创意文化园 · 旧厂房画廊',caption:'在旧厂房旁的榕树下坐一会儿。'},photos:{cover:ai,detail:ai,away:ai}}};
 const album={scopeKey:'test-scope',models:[{id:'m1',brand:'法拉利',name:'Portofino',modelYear:2018}],revision:0,preset,draft:null,published:null};
 const page=await fixture('#luxury-product-workbench',undefined,{album,versions:[{...version,name:'法拉利 Portofino 主驾订阅包'}]});
 page.setDefaultTimeout(12000);
 try{
  page.on('dialog',async d=>{await d.accept();});
  await page.setViewportSize({width:1440,height:1080});
  const click=(name:string)=>page.getByRole('button',{name,exact:true}).click();
  await click('商品图册');
  const images=page.locator('.pa-art img');
  await expect(images).toHaveCount(3);
  await page.waitForFunction(()=>[...document.querySelectorAll<HTMLImageElement>('.pa-art img')].every(i=>i.complete&&i.naturalWidth>0));
  await expect(page.getByLabel('封面短句')).toHaveValue(preset.content.headline);
  const folder='node_modules/.cache/luxury-workbench-screens';
  await mkdir(folder,{recursive:true});
  for(const width of [1440,390]){
   await page.setViewportSize({width,height:width===390?844:1080});
   await page.locator('.pa-grid').evaluate(el=>window.scrollTo(0,el.getBoundingClientRect().top+scrollY-175));
   await page.waitForTimeout(230);
   await page.screenshot({path:folder+'/album-'+width+'.png'});
   const fits=await page.locator('.pa-grid').evaluate(el=>el.getBoundingClientRect().right<=innerWidth+1&&el.scrollWidth<=el.clientWidth+1);
   assert.ok(fits,'album width '+width);
  }
  await page.setViewportSize({width:1440,height:1080});
  await page.getByLabel('封面短句').fill('梧桐树下的十四秒，上海');
  await expect(page.getByRole('button',{name:'发布图册'})).toBeDisabled();
  await click('保存草稿');
  await expect(page.getByText('草稿已保存，尚未改变小程序展示。',{exact:true})).toBeVisible();
  await click('手机预览');
  await expect(page.locator('dialog.pa-proof img')).toHaveCount(3);
  await expect(page.locator('dialog.pa-proof')).toContainText('梧桐树下的十四秒，上海');
  await page.screenshot({path:folder+'/album-preview.png'});
  await click('关闭');await click('发布图册');
  await expect(page.getByRole('button',{name:'查看线上版'})).toBeVisible();
  await click('撤回发布');
  await expect(page.getByText('已撤回发布，草稿已保留。',{exact:true})).toBeVisible();
  assert.equal(album.revision,3);assert.equal(album.published,null);assert.ok(album.draft);
 }finally{await page.close();}
});

test('direct admission distinguishes available slots from orders and routes operations to the unified desk',async()=>{
  for(const direct of [true,false]){
    const published={...intakeOffer,canApply:true,checkoutMode:'MAINCAR_ORDER_V1',documentRelease:direct?'R8':null,
      checkoutReadiness:{ready:direct,blockers:direct?[]:[{code:'MAINCAR_ORDER_PRODUCT',message:'文书不一致'}]}};
    const page=await fixture(undefined,undefined,{versions:[intakePrice],offers:[published],readiness:{
      scope:'GLOBAL_CONFIGURATION',orderVerificationRequired:true,
      catalog:{ready:true,publishedVersions:1,usableVersions:1,blockers:[],offers:[{id:offer.id,ready:true,blockers:[]}]},
      maincarTransactions:{ready:true,enabled:true,blockers:[]},scenarioTransactions:{ready:false,enabled:false,blockers:[]}}});
    try{
      const status=page.getByRole('region',{name:'主驾开放状态'});
      await expect(status).toContainText(direct?'直订入口就绪 1 个':'商品未匹配 R8');
      await expect(status.getByRole('link',{name:'办理申请与报价'})).toHaveCount(0);
      await expect(status.getByRole('link',{name:'查看主驾订单'})).toHaveAttribute('href',/^#orders\?line=maincar/);
      await expect(status.getByRole('link',{name:'核对下单条件'})).toHaveAttribute('href',/^#luxury-maincar-catalog/);
    }finally{await page.close();}
  }
});
test('maincar readiness separates application stock from the checkout switch and dated scene inventory',async()=>{
 const published={...offer,status:'PUBLISHED',canApply:true};
 const offers=[{id:offer.id,ready:true,blockers:[]}];
 const page=await fixture(undefined,undefined,{offers:[published],readiness:{
  scope:'GLOBAL_CONFIGURATION',orderVerificationRequired:true,existingFulfillmentAffected:false,
  catalog:{ready:true,publishedVersions:1,usableVersions:1,blockers:[],offers},
  maincarTransactions:{ready:false,enabled:false,blockers:[{code:'MAINCAR_TRANSACTIONS_DISABLED',message:'主驾新交易尚未开放'}]},
  scenarioTransactions:{ready:true,enabled:true,blockers:[],offers},
 },scenes:[{id:offer.id,availableActions:[],blockers:[{code:'SCENE_STOCK_UNAVAILABLE',message:'测试档期无车'}]}]});
 try{
  const status=page.getByRole('region',{name:'主驾开放状态'});
  await expect(status).toContainText('可申请 1 个');
  await expect(status).toContainText('主驾新交易尚未开放');
  await expect(status).toContainText('测试档期无车');
  await expect(status.getByRole('link',{name:'核对档期'})).toHaveAttribute('href',/^#luxury-inventory/);
  await expect(status.getByRole('link',{name:'查看申请'})).toHaveAttribute('href',/^#luxury-maincar-requests/);
 }finally{await page.close();}
});

test('maincar R7 registration only sends an idempotent draft command and never activates documents',async()=>{
 const r4Writes:unknown[]=[];
 const documents=['ELECTRONIC_LUXURY_MAINCAR_SEGMENTED_V3','ELECTRONIC_LUXURY_SEGMENTED_SCENE_V3','usage-policy-luxury-maincar-monthly-v3','luxury-scene-policy-v3','luxury-maincar-segment-r4','luxury-maincar-confirmation-r4'].map((type,i)=>({id:'doc'+i,type,title:'合成文书'+i,code:'M0'+(i+1),version:1,status:'DRAFT',content:'草稿'}));
 const page=await fixture(undefined,undefined,{documents,r4Writes});
 try{
  await expect(page.getByRole('button',{name:'登记主驾 R7 文书'})).toHaveCount(0);
  await expect(page.getByRole('link',{name:'在合同中心核对下单须知'})).toHaveAttribute('href',/#legal-documents\?productType=LUXURY_SUBSCRIPTION&view=notice-drafts/);
  const dest=page.getByRole('link',{name:'在合同中心核对主驾合同'});
  await expect(dest).toHaveAttribute('href',/#legal-documents\?productType=LUXURY_SUBSCRIPTION&view=maincar-drafts/);
  assert.equal(r4Writes.length,0);
  const target=await dest.getAttribute('href');
  await page.goto('https://luxury-framework.test/'+target);
  await page.reload();
  await expect(page.getByRole('dialog',{name:'豪车配套文书'})).toBeVisible();
  await expect(page.getByRole('link',{name:/M06/})).toHaveAttribute('href',/#legal-documents\?productType=LUXURY_SUBSCRIPTION&record=doc5/);
  await page.getByRole('button',{name:'登记主驾 R7 文书'}).click();
  await page.getByRole('button',{name:'登记六份文书草稿'}).click();
  await expect(page.getByRole('status').filter({hasText:'已登记主驾 R7 文书草稿'})).toBeVisible();
  assert.equal(r4Writes.length,1);
  assert.deepEqual(Object.keys(r4Writes[0] as object),['idempotencyKey']);
  await expect(page.getByRole('link',{name:/M06/})).toHaveAttribute('href',/#legal-documents\?productType=LUXURY_SUBSCRIPTION&record=doc5/);
 }finally{await page.close();}
});

test('document library registers only the maincar notice when the server advertises that single scope',async()=>{
 const docPosts:{path:string;keys:string[]}[]=[];
 const page=await fixture('#legal-documents?productType=LUXURY_SUBSCRIPTION&view=notice-drafts',undefined,{docPosts,readiness:{scope:'GLOBAL_CONFIGURATION',documentDraftGroups:{maincarNotice:true}}});
 try{
  const group=page.getByRole('dialog',{name:'豪车配套文书'});
  await expect(group.getByRole('row')).toHaveCount(2);
  await expect(group).not.toContainText('人工信用核验说明');
  await expect(group.getByRole('button',{name:'登记申请文书'})).toHaveCount(0);
  await group.getByRole('button',{name:'登记主驾申请须知',exact:true}).click();
  assert.equal(docPosts.length,0);
  await group.getByRole('button',{name:'仅登记主驾须知草稿',exact:true}).click();
  await expect(group.getByRole('status').filter({hasText:'已登记'})).toBeVisible();
  assert.deepEqual(docPosts,[{path:'/api/admin/luxury/application-notices/maincar-draft',keys:['idempotencyKey']}]);
 }finally{await page.close();}
});
test('document library on a display-only server hides absent draft routes and unsupported counts',async()=>{
 const docPosts:{path:string;keys:string[]}[]=[];
 const page=await fixture('#legal-documents?productType=LUXURY_SUBSCRIPTION&view=maincar-drafts',undefined,{docPosts,readiness:{scope:'GLOBAL_CONFIGURATION'}});
 try{
  const group=page.getByRole('dialog',{name:'豪车配套文书'});
  for(const section of ['主驾合同','申请与授权']){
   await group.getByRole('button',{name:section,exact:true}).click();
   await expect(group).toContainText('当前服务尚未接入这组文书');
   await expect(group.getByRole('button',{name:/^登记/})).toHaveCount(0);
   await expect(group).not.toContainText('未登记');
   await expect(group).not.toContainText('已启用 0');
  }
  await group.getByRole('button',{name:'抽卡 R5',exact:true}).click();
  await expect(group.getByRole('button',{name:'登记 R5 文书'})).toBeVisible();
  assert.equal(docPosts.length,0);
 }finally{await page.close();}
});

test('document library separates draft from active sources, groups, restricted access and broken reads',async()=>{
 const documents=[{id:'live-b',version:2,type:'ELECTRONIC_LUXURY_BLIND_BOX_SUBSCRIPTION_R5',
  title:'灵活订阅合同',status:'PUBLISHED',confirmedBy:'a',confirmedAt:'2026-12-16'},
  {id:'draft-b',version:5,type:'ELECTRONIC_LUXURY_BLIND_BOX_SUBSCRIPTION_R5',title:'新草稿',status:'DRAFT'},
  {id:'old-b',version:3,type:'ELECTRONIC_LUXURY_BLIND_BOX_SUBSCRIPTION_V1',title:'历史抽卡',status:'PUBLISHED',confirmedBy:'a',confirmedAt:'2026-12-10'}];
 const head='#legal-documents?productType=LUXURY_SUBSCRIPTION&view=draw-drafts';
 const origin='#luxury-draw-workbench?package=PERFORMANCE';
 const docPosts:{path:string;keys:string[]}[]=[];
 const page=await fixture(head+'&returnTo='+encodeURIComponent(origin),undefined,{documents,docPosts});
 try{
  const group=page.getByRole('dialog',{name:'豪车配套文书'});
  const ledger=group.getByRole('table',{name:'抽卡 R5文书版本'});
  await expect(ledger.getByRole('row')).toHaveCount(10);
  await expect(ledger).toContainText('N01');await expect(ledger).not.toContainText('第 3 版');
  await expect(ledger.getByRole('link',{name:'第 2 版'})).toHaveAttribute('href',/record=live-b&returnTo=/);
  await expect(ledger.getByRole('link',{name:'第 5 版'})).toHaveAttribute('href',/record=draft-b&returnTo=/);
  for(const width of [1440,768,390,320]){
   await page.setViewportSize({width,height:844});
   assert.ok(await ledger.evaluate(node=>node.scrollWidth<=node.clientWidth+1&&node.getBoundingClientRect().right<=innerWidth+1));
  }
  for(const [label,trigger,confirm,path,count] of [
    ['抽卡 R5','登记 R5 文书','登记九份文书草稿','/api/admin/luxury/blind-box/packages/r5/document-drafts',10],
    ['历史抽卡 R4','登记历史 R4 文书','登记八份文书草稿','/api/admin/luxury/blind-box/packages/r4/document-drafts',9],
    ['申请与授权','登记申请文书','登记两份草稿','/api/admin/luxury/application-notices/drafts',3],
  ] as const){
   await group.getByRole('button',{name:label,exact:true}).click();
   await expect(group.getByRole('row')).toHaveCount(count);
   const n=docPosts.length;
   await group.getByRole('button',{name:trigger,exact:true}).click();
   assert.equal(docPosts.length,n);
   await group.getByRole('button',{name:confirm,exact:true}).click();
   await expect(group.getByRole('status').filter({hasText:'已登记'})).toBeVisible();
   await expect(group.getByRole('row')).toHaveCount(count);
   assert.equal(docPosts.length,n+1);assert.deepEqual(docPosts[n],{path,keys:['idempotencyKey']});
  }
  await group.getByRole('button',{name:/返回产品工作台/}).click();
  await expect(page).toHaveURL('https://luxury-framework.test/'+origin);
  await page.evaluate(()=>sessionStorage.setItem('mock-read-only','1'));
  await page.goto('https://luxury-framework.test/'+head);await page.reload();
  await expect(ledger).toBeVisible();
  await expect(group.getByRole('button',{name:/登记/})).toHaveCount(0);
  await page.keyboard.press('Escape');await expect(group).toHaveCount(0);
  assert.equal(docPosts.length,3);
 }finally{await page.close();}
 const failed=await fixture(head,undefined,{failDocuments:true});
 try{await expect(failed.getByRole('button',{name:'登记 R5 文书'})).toBeDisabled();}
 finally{await failed.close();}
});

test('maincar daily upgrade appends a scoped draft with paired policies, preserving the original release',async()=>{
 const documents=['ELECTRONIC_LUXURY_MAINCAR_SEGMENTED_V3','ELECTRONIC_LUXURY_SEGMENTED_SCENE_V3','usage-policy-luxury-maincar-monthly-v3','luxury-scene-policy-v3','luxury-maincar-segment-r4','luxury-maincar-confirmation-r4','usage-policy-luxury-maincar-monthly-v2','luxury-scene-policy-v2']
  .map((type,i)=>({id:'rule'+i,type,title:'合成规则'+i,status:'PUBLISHED',version:1,confirmedBy:'reviewer',confirmedAt:'2026-12-12',content:'示例'}));
 const original={...offer,status:'PUBLISHED',policyDraft:{...offer.policyDraft,monthlyPolicyDocumentId:'rule6',scenePolicyDocumentId:'rule7'}};
 const offerPosts:unknown[]=[];
 const page=await fixture(undefined,undefined,{offers:[original],versions:[{...version,configurationVersion:3,scarceVehicle:false}],documents,offerPosts});
 try{
  await page.getByRole('button',{name:'履约与换用',exact:true}).click();
  await page.getByRole('button',{name:'追加临租日价新版 · 合成主驾商品'}).click();
  await expect(page.getByLabel('场景服务政策',{exact:true})).toHaveValue('rule3');
  await expect(page.getByLabel('月度里程政策',{exact:true})).toHaveValue('rule2');
  await page.getByRole('button',{name:'保存商品草稿'}).click();
  await expect(page.getByRole('heading',{name:'合成主驾商品 · 第 2 版'})).toBeVisible();
  assert.equal(offerPosts.length,1);
  assert.partialDeepStrictEqual(offerPosts[0],{
   previousVersionId:original.id,productVersionId:original.productVersionId,revision:original.revision,
   policyDraft:{scenePolicyDocumentId:'rule3',monthlyPolicyDocumentId:'rule2'},vehicleIds:original.vehicleIds,
  });
 }finally{await page.close();}
});

test('blind-box launch review is separate from main-car publishing and links the matching archive',async()=>{
 const page=await fixture();try{
  await page.getByRole('link',{name:'随机抽卡订阅',exact:true}).click();
  await expect(page.getByRole('table',{name:'首发订阅包'})).toContainText('¥35,234.00');
  await expect(page.getByRole('button',{name:'新增车型定价'})).toHaveCount(0);
  await page.getByText('性能超跑 · 2 条车型年款',{exact:true}).click();
  await expect(page.getByRole('row').filter({hasText:'488 Spider'})).toContainText('待匹配');
  const link=await page.getByRole('link',{name:'核对候选档案'}).getAttribute('href');
  assert.equal(new URLSearchParams(link?.split('?')[1]).get('returnTo'),'#luxury-product-workbench?line=blind-box');
  await page.getByRole('link',{name:'主驾订阅',exact:true}).click();
  await expect(page.getByRole('table',{name:'豪车产品发布进度'})).toBeVisible();
 }finally{await page.close();}
});

test('draw pricing labels a suspended head in goods and separates a draft pool from the displayed price',async()=>{
 const make=(version:number,status:string)=>({id:'package'+version,version,packageKey:'PERFORMANCE',status,name:'性能超跑',
  monthlyFen:250000,depositFen:500000,minimumRentFen:750000,kilometersPerMonth:1800});
 const draft=make(4,'DRAFT'),history=make(2,'PUBLISHED');
 const goods=await fixture('#luxury-draw-catalog',undefined,{packageHistory:[draft,make(3,'SUSPENDED'),history]});
 try{
  const table=goods.getByRole('table',{name:'抽卡商品列表'});
  await expect(table).toContainText('第 3 版已停用');await expect(table).toContainText('可在套餐版本中恢复');
  await expect(table.getByRole('link',{name:'管理套餐'})).toHaveAttribute('href','#luxury-draw-workbench?package=PERFORMANCE');
  await expect(table.getByText('上架',{exact:true})).toHaveCount(0);
  await expect(table).not.toContainText('暂无发布版本');
 }finally{await goods.close();}
 const desk=await fixture('#luxury-draw-workbench?center=1',undefined,{packageHistory:[draft,make(3,'PUBLISHED'),history]});
 try{
  const table=desk.getByRole('table',{name:'首发订阅包'});
  await expect(table).toContainText('草稿车池');
  await expect(table).toContainText('¥2,500.00');await expect(table).toContainText('¥5,000.00');
  await expect(table).toContainText('1800 公里');await expect(table).toContainText('第 3 版');
 }finally{await desk.close();}
});

test('draw pricing keeps previous editions enabled until explicit suspension and never switches the public edition back',async()=>{
 const packageWrites:any[]=[];
 const packageHistory=[3,2,1].map(n=>({id:'pkg'+n,version:n,revision:2,packageKey:'PERFORMANCE',name:'性能超跑',
  monthlyFen:(32-n)*10000,kilometersPerMonth:1500,snapshotHash:String(n).repeat(64),
  configuration:{name:'性能超跑',monthlyFen:(32-n)*10000,kilometersPerMonth:1500,ruleVersionId:'BLIND_BOX_FLEX_30D_V1',
   poolMappings:[],designatedModelIds:[],documents:{}},status:n===1?'RETIRED':'PUBLISHED'}));
 const page=await fixture('#luxury-draw-workbench?center=1&package=PERFORMANCE',undefined,{packageHistory,packageWrites});
 try{
  const table=page.getByRole('table',{name:'套餐版本记录'});
  await expect(table).toBeVisible({timeout:3000});
  const row=(n:number)=>table.getByRole('row').filter({hasText:'第 '+n+' 版'});
  await expect(row(3)).toContainText('当前商品引用');
  await expect(row(2)).toContainText('已启用');await expect(row(1)).toContainText('已归档');
  await expect(row(1).getByRole('button',{name:/停用|恢复/})).toHaveCount(0);
  const action=async(n:number,kind:string,send=true)=>{
   await row(n).getByRole('button',{name:kind+'第 '+n+' 版'}).click();
   const group=page.getByRole('group',{name:kind+'第 '+n+' 版'});
   const apply=group.getByRole('button',{name:'确认'+kind});
   await expect(apply).toBeDisabled();await group.getByRole('textbox').fill('核对不同版本');
   if(n===3&&kind==='停用'){
    await expect(group).toContainText('不会自动回退');
    for(const width of [1440,768,390,320]){
     await page.setViewportSize({width,height:860});
     assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
     assert.ok(await table.evaluate(t=>t.scrollWidth<=t.parentElement!.clientWidth+1),'每版的开关应直接可见');
     if(width<700)assert.equal(await page.locator('.lc-editor>.lc-bar').evaluate(el=>getComputedStyle(el).position),'static');
     await group.scrollIntoViewIfNeeded();
     await page.screenshot({path:'.artifacts/center/draw-switch-'+width+'.png',fullPage:true});
    }
    await page.setViewportSize({width:1440,height:880});
   }
   if(!send){await group.getByRole('button',{name:'取消'}).click();return;}
   await apply.click();
   await expect(row(n)).toContainText(kind==='停用'?'已停用':'已启用');
  };
  await action(2,'停用',false);assert.equal(packageWrites.length,0);
  await action(2,'停用');await expect(row(3)).toContainText('当前商品引用');
  await action(2,'恢复');await action(3,'停用');
  await expect(row(2)).toContainText('已启用');await expect(row(2)).not.toContainText('当前商品引用');
  await expect(page.getByRole('button',{name:'追加新版草稿'})).toBeEnabled();
  await action(3,'恢复');await expect(row(3)).toContainText('当前商品引用');
  assert.equal(packageWrites.length,4);assert.ok(packageWrites.every(v=>v.reason==='核对不同版本'));
 }finally{await page.close();}
});

test('archived package history never overwrites a live version or carries old terms into a new draft',async()=>{
 const previous={id:'archived',packageKey:'PERFORMANCE',version:3,revision:4,status:'RETIRED',name:'性能超跑',
  configuration:{name:'性能超跑',monthlyFen:2100000,kilometersPerMonth:1500,poolMappings:[{reference:7,modelId:'m1'}],designatedModelIds:[],documents:{subscription:'old'}}};
 const published={...previous,id:'live',status:'PUBLISHED',version:2};
 for(const packageHistory of [[previous,published],[previous]]){
  const packageWrites:any[]=[];
  const page=await fixture('#luxury-product-workbench?line=blind-box',undefined,{packageWrites,packageHistory});
  try{
   await page.getByRole('button',{name:'配置性能超跑'}).click();
   await expect(page.getByRole('heading',{name:'性能超跑 · 第 3 版'})).toBeVisible();
   const create=page.getByRole('button',{name:'新建空白草稿'});
   if(packageHistory.length>1){
    await expect(create).toHaveCount(0);
    await expect(page.getByText('当前仍有在用版本，请先核对订阅包版本。')).toBeVisible();
    assert.equal(packageWrites.length,0);
   }else{
    await create.click();
    await expect(page.getByRole('heading',{name:'性能超跑 · 第 4 版'})).toBeVisible();
    assert.equal(packageWrites.length,1);
    assert.equal(packageWrites[0].baseVersionId,'archived');
    assert.equal(packageWrites[0].revision,4);
    assert.equal(Object.hasOwn(packageWrites[0],'configuration'),false);
   }
  }finally{await page.close();}
 }
});
test('managed pool edits one archived year, adds a new model, and keeps paid-only models on reload',async()=>{
 const template={reference:4,brand:'法拉利',label:'488 Spider',year:2019,groupKey:'488_SPIDER',candidateModelIds:[]};
 const pool={rows:[{reference:4,year:2019,modelId:null,random:true,designated:false}],choices:[
  {modelId:'sp18',brand:'法拉利',name:'488 Spider',year:2018,groupKey:'488_SPIDER',registered:1,available:1,designatedEligible:true},
  {modelId:'new',brand:'合成',name:'新车型',year:2025,groupKey:'NEW',registered:2,available:0,designatedEligible:false},
 ],templates:[template],randomAvailable:0,checkedAt:'2026-12-15T10:00:00Z',through:'2027-01-14T10:00:00Z',otherDraft:null};
 const packageWrites:any[]=[];
 const packageHistory=[{id:'box1',packageKey:'PERFORMANCE',version:1,revision:0,status:'DRAFT',name:'性能超跑',configuration:{
  name:'性能超跑',monthlyFen:3523400,kilometersPerMonth:1500,ruleVersionId:'BLIND_BOX_FLEX_30D_V1',poolMappings:[],designatedModelIds:[],documents:{}}}];
 const page=await fixture('#luxury-product-workbench?line=blind-box',undefined,{packageWrites,packageHistory,pool});try{
  await page.getByRole('button',{name:'性能超跑车池管理'}).click();
  await page.getByLabel('法拉利 488 Spider 2019 款 · 选择档案').selectOption('sp18');
  const table=page.getByRole('table',{name:'车池车型及库存'});
  const row=table.getByRole('row').filter({hasText:'488 Spider'});
  await row.getByRole('checkbox',{name:'随机抽取'}).uncheck();
  await row.getByRole('checkbox',{name:'付费指定'}).check();
  let confirms=0;
  page.on('dialog',async d=>{confirms++;await d.dismiss()});
  await page.getByRole('link',{name:'主驾订阅'}).click();
  await page.getByRole('button',{name:'刷新工作台'}).click();
  assert.equal(confirms,2);
  await expect(row.getByRole('checkbox',{name:'付费指定'})).toBeChecked();
  await page.getByRole('button',{name:'从车型档案新增'}).click();
  await page.getByLabel('搜索车型档案').fill('新车型');
  await page.getByRole('checkbox',{name:'合成 新车型 2025 款'}).check();
  await page.getByRole('button',{name:'加入 1 条年款'}).click();
  await expect(table).toContainText('新车型');
  await page.getByRole('button',{name:'保存草稿',exact:true}).click();
  await expect(page.getByRole('status').filter({hasText:'操作已保存并回读'})).toBeVisible();
  assert.deepEqual(packageWrites[0].configuration.poolRows,[
   {modelId:'sp18',year:2018,random:false,designated:true},{modelId:'new',year:2025,random:true,designated:false}]);
  await expect(row.getByRole('checkbox',{name:'随机抽取'})).not.toBeChecked();
  await expect(row.getByRole('checkbox',{name:'付费指定'})).toBeChecked();
  await row.getByRole('button',{name:'移除'}).click();
  await expect(table).not.toContainText('488 Spider');
  await page.getByRole('button',{name:'撤销移除'}).click();
  await expect(table).toContainText('488 Spider');
 }finally{await page.close();}
});
test('blind-box operator saves an explicit year mapping as a versioned draft and sees publication blockers',async()=>{
 const packageWrites:any[]=[];
 const page=await fixture('#luxury-product-workbench?line=blind-box',undefined,{packageWrites});try{
  await page.getByRole('button',{name:'配置性能超跑'}).click();
  await expect(page.getByRole('link',{name:'在合同中心核对抽卡 R5'})).toHaveAttribute('href',/#legal-documents\?productType=LUXURY_SUBSCRIPTION&view=draw-drafts/);
  await expect(page.getByRole('button',{name:'登记 R5 文书'})).toHaveCount(0);
  await page.getByRole('button',{name:'新建首版草稿'}).click();
  await expect(page.getByText('R5 · 按月预付',{exact:true})).toBeVisible();
  assert.equal(packageWrites[0].ruleVersionId,'BLIND_BOX_FLEX_30D_V1');
  await expect(page.getByRole('heading',{name:'性能超跑 · 第 1 版'})).toBeVisible();
  await page.getByRole('button',{name:'核对并补齐车池档案'}).click();
  await expect(page.getByRole('button',{name:'确认新增 0 条并关联 0 条'})).toBeDisabled();
  await page.getByRole('button',{name:'只选已有匹配'}).click();
  await expect(page.getByRole('button',{name:'确认新增 0 条并关联 1 条'})).toBeEnabled();
  assert.equal(packageWrites.length,1);
  await page.getByRole('button',{name:'收起档案核对'}).click();
  await page.getByText('随机车池配置',{exact:false}).click();
  await page.getByLabel('兰博基尼 Urus 2018 款',{exact:true}).selectOption('m1');
  await page.getByRole('button',{name:'保存草稿',exact:true}).click();
  await expect(page.getByRole('status').filter({hasText:'操作已保存并回读'})).toBeVisible();
  assert.equal(packageWrites[1].configuration.ruleVersionId,'BLIND_BOX_FLEX_30D_V1');
  assert.deepEqual(packageWrites[1].configuration.poolMappings,[{reference:7,modelId:'m1'}]);
  assert.deepEqual(packageWrites[1].configuration.designatedModelIds,[]);
  assert.equal(packageWrites[1].revision,0);
  await expect(page.getByRole('button',{name:'发布订阅包'})).toBeDisabled();
  await expect(page.getByText('请核对盲盒订阅合同',{exact:true})).toBeVisible();
 }finally{await page.close();}
});
test('workbench keeps the selected product publication steps, draft and rule readiness visible together',async()=>{
 const page=await fixture();try{
  await page.setViewportSize({width:1440,height:1050});
  for(const name of ['核定车型定价','规则配置与当前版本'])await expect(page.getByRole('heading',{name,exact:true})).toBeVisible();
  await page.getByRole('button',{name:'履约与换用',exact:true}).click();
  for(const name of ['准备履约车辆','配置主驾商品','换用范围与库存'])await expect(page.getByRole('heading',{name,exact:true})).toBeVisible();
  await page.getByRole('button',{name:'预览与发布',exact:true}).click();
  await expect(page.getByRole('heading',{name:'发布主驾商品',exact:true})).toBeVisible();
  await expect(page.getByRole('tablist',{name:'豪车产品配置分区'})).toHaveCount(0);
  await expect(page.getByRole('table',{name:'豪车产品发布进度'})).toContainText('1 个待办理草稿');
  await expect(page.getByRole('button',{name:'核对履约车源'})).toHaveCount(0);
  await expect(page.getByText('尚未建立规则版本',{exact:true})).toHaveCount(3);await expect(page.locator('.luxury-workbench-stats')).toContainText('0 个已发布分段版本 · 1 个连续版本待追加');
  await page.getByRole('button',{name:'配置排期日历',exact:true}).click();await expect(page.getByLabel('覆盖开始日期',{exact:true})).toBeVisible();await page.getByRole('button',{name:'核对商品缺项 · 合成主驾商品',exact:true}).click();await expect(page.getByRole('heading',{name:'合成主驾商品 · 第 1 版',exact:true})).toBeVisible();
  const link=page.getByRole('link',{name:'核对履约方案',exact:true});
  const href=await link.getAttribute('href');
  const target=new URLSearchParams(href!.split('?')[1]).get('returnTo');
  assert.match(target!,/record=p1&view=offer&versionId=v1&offerVersionId=o1/);
  await page.reload();
  await expect(page.getByRole('heading',{name:'合成主驾商品 · 第 1 版',exact:true})).toBeVisible();
 }finally{await page.close();}
});

test('workbench counts four current published goods when their histories include seven published versions',async()=>{
 const pricingProducts=[1,2,3,4].map(number=>{
  const id='product-'+number;
  return {id,versions:[{...version,id:'price-'+number,productId:id,name:'合成定价 '+number}]};
 });
 const offers=pricingProducts.flatMap(({id,versions},index)=>Array.from({length:[1,2,3,1][index]},(_,history)=>({
  ...offer,id:id+'-version-'+(history+1),offerId:id+'-offer',productVersionId:versions[0].id,version:history+1,status:'PUBLISHED',
 })));
 const page=await fixture('#luxury-product-workbench',undefined,{pricingProducts,offers});
 try{
  const rows=page.getByRole('table',{name:'豪车产品发布进度'}).getByText('1 个已发布',{exact:true});
  await expect(rows).toHaveCount(4);
  const summary=page.locator('.luxury-workbench-stats > div').filter({has:page.getByText('主驾商品',{exact:true})});
  await expect(summary.locator('strong')).toHaveText('4');
  await expect(summary.locator('small')).toHaveText('已发布 · 0 个草稿');
 }finally{await page.close();}
});

test('scene workbench shows versioned scope and directs dated stock to luxury inventory',async()=>{
 const page=await fixture('#luxury-product-workbench',undefined,{
  offers:[{...offer,status:'PUBLISHED',policyDraft:{...offer.policyDraft,sceneModelDefinitionIds:['m2']}}],
  scenes:[{id:offer.id,availableActions:[],blockers:[{code:'SCENE_TRANSACTIONS_DISABLED',message:'场景预约尚未开放'}]}],
 });
 try{
  await page.getByRole('button',{name:'履约与换用',exact:true}).click();
  const scene=page.locator('li.luxury-publishing-step').filter({has:page.getByRole('heading',{name:'换用范围与库存',exact:true})});
  await expect(scene.getByText('已选 1 个车型',{exact:true})).toBeVisible();
  await expect(scene.getByRole('link',{name:'打开豪车库存',exact:true})).toHaveAttribute('href',/^#luxury-inventory/);
  await expect(scene.getByRole('button',{name:'核对平台排期日历',exact:true})).toBeVisible();
  await expect(scene.getByRole('table')).toHaveCount(0);
 }finally{await page.close();}
});

test('publishing the selected new pricing version stays in context and continues the existing offer as a new version',async()=>{
 const versions=[version,{...version,id:'v2',version:2,configurationVersion:3,status:'DRAFT',monthlyFeeAmount:2680000,scarceVehicle:true}];
 const pricePosts:unknown[]=[],offerPosts:unknown[]=[];
 const page=await fixture('#luxury-product-workbench?record=p1&view=details&versionId=v2',undefined,{versions,pricePosts,offerPosts});
 try{
  await expect(page.getByLabel('定价版本',{exact:true})).toHaveValue('v2');
  await page.getByRole('button',{name:'发布此定价版本',exact:true}).click();
  await page.getByRole('button',{name:'确认发布定价',exact:true}).click();
  await page.getByRole('button',{name:'履约与换用',exact:true}).click();
  await expect(page.getByRole('button',{name:'核对履约车源',exact:true})).toBeVisible();
  assert.equal(pricePosts.length,1);
  await expect(page).toHaveURL(/record=p1&view=supply&versionId=v2/);
  await expect(page.getByRole('button',{name:'新建本版商品草稿',exact:true})).toHaveCount(0);
  await page.getByRole('button',{name:'从 合成主驾商品 追加新版',exact:true}).click();
  await expect(page.getByRole('heading',{name:'追加主驾商品版本',exact:true})).toBeVisible();
  await expect(page.getByLabel('关联定价方案',{exact:true})).toHaveValue('v2');
  await expect(page.getByLabel('关联定价方案',{exact:true})).toBeDisabled();
  await page.getByRole('button',{name:'保存商品草稿',exact:true}).click();
  await expect(page).toHaveURL(/view=offer&versionId=v2&offerVersionId=o2/);
  assert.equal(offerPosts.length,1);
  await page.reload();
  await expect(page.getByRole('heading',{name:'合成主驾商品 · 第 2 版',exact:true})).toBeVisible();
 }finally{await page.close();}
});

test('a successful pricing write with failed readback keeps the selected version locked and retries only reading',async()=>{
 const versions=[version,{...version,id:'v2',version:2,configurationVersion:3,status:'DRAFT',scarceVehicle:false}];
 const options={versions,pricePosts:[] as unknown[],failPriceReadback:true};
 const page=await fixture('#luxury-product-workbench?record=p1&view=details&versionId=v2',undefined,options);
 try{
  await page.getByRole('button',{name:'发布此定价版本',exact:true}).click();
  await page.getByRole('button',{name:'确认发布定价',exact:true}).click();
  await expect(page.getByRole('button',{name:'重新读取结果',exact:true})).toBeEnabled();
  await expect(page.getByRole('combobox',{name:'定价版本',exact:true})).toBeDisabled();
  await expect(page.getByRole('button',{name:'管理',exact:true})).toBeDisabled();
  options.failPriceReadback=false;
  await page.getByRole('button',{name:'重新读取结果',exact:true}).click();
  await page.getByRole('button',{name:'履约与换用',exact:true}).click();
  await expect(page.getByRole('button',{name:'核对履约车源',exact:true})).toBeVisible();
  assert.equal(options.pricePosts.length,1);
 }finally{await page.close();}
});

test('operators configure holiday and workday dates in one platform calendar draft',async()=>{
 const calendar={posted:[] as Record<string,unknown>[],published:false},page=await fixture('#luxury-product-workbench?section=rules',calendar);
 try{
  await page.getByText('配置预约与主驾恢复日历',{exact:true}).click();
  await page.getByLabel('覆盖开始日期',{exact:true}).fill('2027-01-01');await page.getByLabel('覆盖结束日期',{exact:true}).fill('2027-12-31');
  await page.getByLabel('国务院放假通知标题',{exact:true}).fill('合成通知用于隔离测试');await page.getByLabel('通知官方链接',{exact:true}).fill('https://www.gov.cn/zhengce/content/example.htm');
  await page.getByRole('radio',{name:'法定放假日期',exact:true}).check();await page.getByRole('button',{name:/^2027-01-01，/}).click();
  await page.getByRole('radio',{name:'工作日休息日期',exact:true}).check();await page.getByRole('button',{name:/^2027-01-04，/}).click();
  await expect(page.getByRole('checkbox',{name:'合成主驾商品 · 第 1 版'})).toHaveCount(0);
  await page.getByRole('checkbox',{name:/我已按国务院通知核对/}).check();
  await page.getByRole('button',{name:'保存日历草稿',exact:true}).click();
  await expect(page.getByText(/第 1 版日历草稿已保存并核对/)).toBeVisible();
  assert.equal(calendar.posted.length,1);const body=JSON.parse(calendar.posted[0].content as string);assert.equal(body.schema,'LUXURY_SCENE_SCHEDULING_V3');assert.equal('scarcityByOfferVersion' in body,false);assert.deepEqual(body.calendar.holidayDates,['2027-01-01']);assert.deepEqual(body.calendar.closedDates,['2027-01-04']);assert.equal('confirmedBy' in calendar.posted[0],false);
  await expect(page.getByRole('link',{name:'打开草稿，核对并启用'})).toHaveAttribute('href','#legal-documents?record=calendar-draft');
  await expect(page.getByRole('button',{name:'保存日历草稿',exact:true})).toBeDisabled();
  await mkdir('node_modules/.cache/luxury-workbench-screens',{recursive:true});await page.screenshot({path:'node_modules/.cache/luxury-workbench-screens/calendar-form.png',fullPage:true});
  calendar.published=true;await page.getByRole('button',{name:'刷新规则状态',exact:true}).click();const calendarRule=page.locator('.luxury-workbench-rule-grid article').filter({has:page.getByRole('heading',{name:'预约与恢复日历',exact:true})});await expect(calendarRule.getByText('已启用',{exact:true})).toBeVisible();await expect(calendarRule.getByRole('link',{name:'查看已启用正文',exact:true})).toHaveAttribute('href',/record=calendar-draft/);
 }finally{await page.close();}
});

test('zero published offers still allows reviewed calendar dates to be saved and read back as a draft',async()=>{
 const calendar={posted:[] as Record<string,unknown>[]},page=await fixture('#luxury-product-workbench?section=rules',calendar,{offers:[]});
 try{
  await page.getByText('配置预约与主驾恢复日历',{exact:true}).click();
  await page.getByLabel('覆盖开始日期',{exact:true}).fill('2027-01-01');await page.getByLabel('覆盖结束日期',{exact:true}).fill('2027-12-31');
  await page.getByLabel('国务院放假通知标题',{exact:true}).fill('合成通知用于隔离测试');await page.getByLabel('通知官方链接',{exact:true}).fill('https://www.gov.cn/zhengce/content/example.htm');
  await page.getByRole('radio',{name:'法定放假日期',exact:true}).check();await page.getByRole('button',{name:/^2027-01-01，/}).click();
  const save=page.getByRole('button',{name:'保存日历草稿',exact:true});await expect(save).toBeDisabled();await page.getByRole('checkbox',{name:/我已按国务院通知核对/}).check();
  await expect(save).toBeEnabled();await save.click();
  await expect(page.getByRole('link',{name:'打开草稿，核对并启用'})).toBeVisible();
  assert.equal(calendar.posted.length,1);const posted=calendar.posted[0],content=JSON.parse(posted.content as string);assert.equal('scarcityByOfferVersion' in content,false);assert.deepEqual(content.calendar.holidayDates,['2027-01-01']);assert.equal('confirmedBy' in posted,false);assert.equal('status' in posted,false);
  const rule=page.locator('.luxury-workbench-rule-grid article').filter({has:page.getByRole('heading',{name:'预约与恢复日历',exact:true})});await expect(rule.getByText('待核对启用',{exact:true})).toBeVisible();await expect(rule.getByText('已启用',{exact:true})).toHaveCount(0);
  await page.getByRole('button',{name:'新建下一版本',exact:true}).click();await expect(page.getByLabel('新版本号',{exact:true})).toHaveValue('2');await expect(page.getByLabel('覆盖开始日期',{exact:true})).toHaveValue('2027-01-01');await expect(page.getByRole('button',{name:/^2027-01-01，法定假日/})).toBeVisible();await expect(page.getByRole('checkbox',{name:/我已按国务院通知核对/})).not.toBeChecked();
 }finally{await page.close();}
});

const priorCalendar={id:'calendar-source',type:'luxury-scene-scheduling-v1',version:4,title:'合成来源日历',status:'PUBLISHED',confirmedBy:'independent-reviewer',confirmedAt:'2026-12-04',content:JSON.stringify({schema:'LUXURY_SCENE_SCHEDULING_V2',scarcityByOfferVersion:{o1:true},calendar:{fromDate:'2027-01-01',throughDate:'2027-12-31',holidayDates:['2027-01-01'],workingDates:['2027-01-02'],closedDates:['2027-01-04'],holidaySource:{title:'合成日历通知',url:'https://www.gov.cn/zhengce/content/example.htm'}}})};

test('visual calendar mouse and keyboard marks preserve overlapping holidays and rest days without overwriting conflicts',async()=>{
 const calendar={posted:[] as Record<string,unknown>[]},page=await fixture('#luxury-product-workbench?section=rules',calendar,{offers:[]});
 try{
  await page.setViewportSize({width:1440,height:1050});await page.getByText('配置预约与主驾恢复日历',{exact:true}).click();
  await page.getByLabel('覆盖开始日期',{exact:true}).fill('2027-01-02');await page.getByLabel('覆盖结束日期',{exact:true}).fill('2027-03-10');
  await page.getByLabel('国务院放假通知标题',{exact:true}).fill('合成三色日历测试通知');await page.getByLabel('通知官方链接',{exact:true}).fill('https://www.gov.cn/zhengce/content/example.htm');
  await page.getByRole('radio',{name:'法定放假日期',exact:true}).check();
  const day=(date:string)=>page.getByRole('button',{name:new RegExp('^'+date+'，')});
  await expect(day('2027-01-01')).toBeDisabled();await expect(day('2027-03-11')).toBeDisabled();await day('2027-01-03').click();
  await page.getByRole('radio',{name:'工作日休息日期',exact:true}).check();await day('2027-01-03').click();await expect(day('2027-01-03')).toHaveAccessibleName(/法定假日.*工作日休息/);
  await page.getByRole('radio',{name:'周末补班日期',exact:true}).check();await day('2027-01-03').click();await expect(page.getByRole('alert')).toContainText(/清除|移除/);await expect(day('2027-01-03')).toHaveAccessibleName(/法定假日.*工作日休息/);
  await day('2027-01-02').focus();await page.keyboard.press('Space');await expect(day('2027-01-02')).toHaveAccessibleName(/补班/);
  await page.getByRole('radio',{name:'工作日休息日期',exact:true}).check();await day('2027-01-04').focus();await page.keyboard.press('Enter');await expect(day('2027-01-04')).toHaveAccessibleName(/工作日休息/);
  await day('2027-01-04').click();await expect(day('2027-01-04')).not.toHaveAccessibleName(/工作日休息/);await page.getByRole('checkbox',{name:/我已按国务院通知核对/}).check();await day('2027-01-04').click();await expect(page.getByRole('checkbox',{name:/我已按国务院通知核对/})).not.toBeChecked();
  const dir='node_modules/.cache/luxury-workbench-screens';await mkdir(dir,{recursive:true});await page.screenshot({path:dir+'/visual-calendar-1440.png',fullPage:true});
  await page.setViewportSize({width:390,height:844});assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);await page.screenshot({path:dir+'/visual-calendar-390.png',fullPage:true});
  await page.getByRole('checkbox',{name:/我已按国务院通知核对/}).check();await page.getByRole('button',{name:'保存日历草稿',exact:true}).click();await expect(page.getByRole('link',{name:'打开草稿，核对并启用'})).toBeVisible();assert.equal(calendar.posted.length,1);
  const body=JSON.parse(calendar.posted[0].content as string);assert.deepEqual(body.calendar.holidayDates,['2027-01-03']);assert.deepEqual(body.calendar.workingDates,['2027-01-02']);assert.deepEqual(body.calendar.closedDates,['2027-01-03','2027-01-04']);assert.equal('scarcityByOfferVersion' in body,false);
 }finally{await page.close();}
});

test('visual calendar ranges update atomically, survive month navigation and show three distinct date colors',async()=>{
 const calendar={posted:[] as Record<string,unknown>[]},page=await fixture('#luxury-product-workbench?section=rules',calendar,{offers:[offer],documents:[priorCalendar]});
 try{
  await page.setViewportSize({width:1440,height:1050});await page.getByText('配置预约与主驾恢复日历',{exact:true}).click();const picker=page.getByRole('region',{name:'日历日期标注',exact:true}),day=(date:string)=>picker.getByRole('button',{name:new RegExp('^'+date+'，')});
  const colors=await Promise.all(['2027-01-01','2027-01-02','2027-01-04'].map(date=>day(date).evaluate(node=>getComputedStyle(node).backgroundColor)));assert.equal(new Set(colors).size,3);
  const firstThree=await picker.getByRole('table').evaluateAll(nodes=>nodes.map(node=>({x:node.getBoundingClientRect().x,y:node.getBoundingClientRect().y})));assert.equal(firstThree.length,3);assert.ok(firstThree[0].x<firstThree[1].x&&firstThree[1].x<firstThree[2].x);assert.equal(firstThree[0].y,firstThree[2].y);
  await picker.getByRole('radio',{name:'法定放假日期',exact:true}).check();await day('2027-01-05').click();await day('2027-01-07').click({modifiers:['Shift']});for(const date of ['2027-01-05','2027-01-06','2027-01-07'])await expect(day(date)).toHaveAccessibleName(/法定假日/);
  await picker.getByRole('radio',{name:'周末补班日期',exact:true}).check();await day('2027-01-09').click();await day('2027-01-11').click({modifiers:['Shift']});
  await picker.getByRole('radio',{name:'法定放假日期',exact:true}).check();await day('2027-01-08').click();await day('2027-01-12').click({modifiers:['Shift']});await expect(picker.getByRole('alert')).toBeVisible();await expect(day('2027-01-09')).toHaveAccessibleName(/补班日/);await expect(day('2027-01-12')).toHaveAccessibleName(/未标记/);
  await picker.getByRole('radio',{name:'清除标记',exact:true}).check();await day('2027-01-09').click();await expect(day('2027-01-09')).toHaveAccessibleName(/未标记/);
  await picker.getByRole('button',{name:'下三个月',exact:true}).click();await expect(picker.getByRole('table',{name:'2027年4月',exact:true})).toBeVisible();await expect(day('2027-01-05')).toHaveCount(0);await picker.getByRole('button',{name:'上三个月',exact:true}).click();await expect(day('2027-01-05')).toHaveAccessibleName(/法定假日/);
  await picker.screenshot({path:'node_modules/.cache/luxury-workbench-screens/calendar-picker-1440.png'});
  await page.setViewportSize({width:390,height:844});const narrow=await picker.getByRole('table').evaluateAll(nodes=>nodes.map(node=>({x:node.getBoundingClientRect().x,y:node.getBoundingClientRect().y})));assert.equal(narrow[0].x,narrow[2].x);assert.ok(narrow[0].y<narrow[1].y&&narrow[1].y<narrow[2].y);await picker.screenshot({path:'node_modules/.cache/luxury-workbench-screens/calendar-picker-390.png'});
  await page.getByRole('checkbox',{name:/我已按国务院通知核对/}).check();await page.getByRole('button',{name:'保存日历草稿',exact:true}).click();await expect(page.getByText(/第 5 版日历草稿已保存并核对/)).toBeVisible();
  const body=JSON.parse(calendar.posted[0].content as string);assert.deepEqual(body.calendar.holidayDates,['2027-01-01','2027-01-05','2027-01-06','2027-01-07','2027-01-08']);assert.deepEqual(body.calendar.workingDates,['2027-01-02','2027-01-10','2027-01-11']);assert.deepEqual(body.calendar.closedDates,['2027-01-04']);
 }finally{await page.close();}
});

test('a legacy calendar copies date settings into the next global version',async()=>{
 const calendar={posted:[] as Record<string,unknown>[]},page=await fixture('#luxury-product-workbench?section=rules',calendar,{offers:[offer,{...offer,id:'published',title:'已发布合成商品',status:'PUBLISHED'},{...offer,id:'retired',title:'停用合成商品',status:'RETIRED'}],documents:[priorCalendar]});
 try{
  await page.getByText('配置预约与主驾恢复日历',{exact:true}).click();
  await expect(page.getByLabel('新版本号',{exact:true})).toHaveValue('5');await expect(page.getByLabel('日历标题',{exact:true})).toHaveValue('合成来源日历');await expect(page.getByLabel('覆盖结束日期',{exact:true})).toHaveValue('2027-12-31');
  await expect(page.getByRole('combobox',{name:'车型类别',exact:true})).toHaveCount(0);
  await expect(page.getByRole('checkbox',{name:/合成商品/})).toHaveCount(0);
  await page.getByRole('checkbox',{name:/我已按国务院通知核对/}).check();await page.getByRole('button',{name:'保存日历草稿',exact:true}).click();await expect(page.getByText(/第 5 版日历草稿已保存并核对/)).toBeVisible();
  assert.equal(calendar.posted.length,1);assert.equal(calendar.posted[0].version,5);const content=JSON.parse(calendar.posted[0].content as string);assert.equal('scarcityByOfferVersion' in content,false);assert.deepEqual(content.calendar.holidayDates,['2027-01-01']);assert.deepEqual(content.calendar.workingDates,['2027-01-02']);assert.deepEqual(content.calendar.closedDates,['2027-01-04']);assert.equal('confirmedBy' in calendar.posted[0],false);
  const rule=page.locator('.luxury-workbench-rule-grid article').filter({has:page.getByRole('heading',{name:'预约与恢复日历',exact:true})});await expect(rule).toContainText('当前第 4 版');await expect(rule).toContainText('另有第 5 版待核对');await expect(rule.getByRole('link',{name:'查看已启用正文',exact:true})).toHaveAttribute('href',/record=calendar-source/);
  await page.getByRole('button',{name:'新建下一版本',exact:true}).click();await expect(page.getByLabel('新版本号',{exact:true})).toHaveValue('6');await expect(page.getByRole('checkbox',{name:/我已按国务院通知核对/})).not.toBeChecked();
 }finally{await page.close();}
});

test('obsolete product scopes from an earlier calendar never block a new global calendar',async()=>{
 const content=JSON.parse(priorCalendar.content);content.scarcityByOfferVersion={o1:true,retired:false};
 const calendar={posted:[] as Record<string,unknown>[]},page=await fixture('#luxury-product-workbench?section=rules',calendar,{offers:[offer],documents:[{...priorCalendar,content:JSON.stringify(content)}]});
 try{
  await page.getByText('配置预约与主驾恢复日历',{exact:true}).click();await expect(page.getByRole('button',{name:'移除失效商品版本 retired',exact:true})).toHaveCount(0);
  await page.getByRole('checkbox',{name:/我已按国务院通知核对/}).check();await page.getByRole('button',{name:'保存日历草稿',exact:true}).click();await expect(page.getByText(/第 5 版日历草稿已保存并核对/)).toBeVisible();assert.equal(calendar.posted.length,1);
  assert.equal('scarcityByOfferVersion' in JSON.parse(calendar.posted[0].content as string),false);
 }finally{await page.close();}
});

test('unknown calendar save retains the original version and readback retry does not post another draft',async()=>{
 const calendar={posted:[] as Record<string,unknown>[],failAfterPost:true},page=await fixture('#luxury-product-workbench?section=rules',calendar,{offers:[offer],documents:[priorCalendar]});
 try{
  await page.getByText('配置预约与主驾恢复日历',{exact:true}).click();await page.getByRole('checkbox',{name:/我已按国务院通知核对/}).check();await page.getByRole('button',{name:'保存日历草稿',exact:true}).click();
  await expect(page.getByText(/第 5 版保存结果待核对/)).toBeVisible();await expect(page.getByLabel('覆盖开始日期',{exact:true})).toBeDisabled();assert.equal(calendar.posted.length,1);
  calendar.failAfterPost=false;await page.getByRole('button',{name:'按原版本核对并重试',exact:true}).click();await expect(page.getByText(/第 5 版日历草稿已保存并核对/)).toBeVisible();assert.equal(calendar.posted.length,1);assert.equal(calendar.posted[0].version,5);assert.equal('scarcityByOfferVersion' in JSON.parse(calendar.posted[0].content as string),false);
 }finally{await page.close();}
});

test('refreshing rule sources preserves unsaved calendar edits while failed reads block saving until retry succeeds',async()=>{
 const calendar={posted:[] as Record<string,unknown>[]},options={offers:[offer],documents:[priorCalendar],failDocuments:false},page=await fixture('#luxury-product-workbench?section=rules',calendar,options);
 try{
  await page.getByText('配置预约与主驾恢复日历',{exact:true}).click();await page.getByLabel('日历标题',{exact:true}).fill('尚未保存的日期修改');await page.getByRole('radio',{name:'法定放假日期',exact:true}).check();await page.getByRole('button',{name:/^2027-01-03，/}).click();await page.getByRole('checkbox',{name:/我已按国务院通知核对/}).check();
  options.failDocuments=true;await page.getByRole('button',{name:'刷新规则状态',exact:true}).click();await expect(page.getByText('合成保存结果暂时无法核对',{exact:true})).toBeVisible();
  await expect(page.getByLabel('日历标题',{exact:true})).toHaveValue('尚未保存的日期修改');await expect(page.getByRole('button',{name:/^2027-01-03，法定假日/})).toBeVisible();await expect(page.getByRole('button',{name:'保存日历草稿',exact:true})).toBeDisabled();await expect(page.locator('.luxury-workbench-rule-grid')).not.toContainText('已启用');
  options.failDocuments=false;await page.getByRole('button',{name:'刷新规则状态',exact:true}).click();await expect(page.getByRole('button',{name:'保存日历草稿',exact:true})).toBeEnabled();await expect(page.getByLabel('日历标题',{exact:true})).toHaveValue('尚未保存的日期修改');await page.getByRole('button',{name:'保存日历草稿',exact:true}).click();await expect(page.getByText(/第 5 版日历草稿已保存并核对/)).toBeVisible();assert.equal(calendar.posted.length,1);assert.equal(calendar.posted[0].title,'尚未保存的日期修改');assert.deepEqual(JSON.parse(calendar.posted[0].content as string).calendar.holidayDates,['2027-01-01','2027-01-03']);
 }finally{await page.close();}
});

test('failed product reads do not block the calendar or discard dates already filled',async()=>{
 const source=JSON.parse(priorCalendar.content);source.scarcityByOfferVersion={};const calendar={posted:[] as Record<string,unknown>[]},options={offers:[] as typeof offer[],documents:[{...priorCalendar,status:'DRAFT',confirmedBy:null,confirmedAt:null,content:JSON.stringify(source)}],failOffers:false},page=await fixture('#luxury-product-workbench?section=rules',calendar,options);
 try{
  await page.getByText('配置预约与主驾恢复日历',{exact:true}).click();await page.getByLabel('日历标题',{exact:true}).fill('修改全局日期');await page.getByRole('radio',{name:'法定放假日期',exact:true}).check();await page.getByRole('button',{name:/^2027-01-03，/}).click();
  await page.getByRole('checkbox',{name:/我已按国务院通知核对/}).check();options.failOffers=true;await page.getByRole('button',{name:'刷新工作台',exact:true}).click();await expect(page.getByText('合成商品暂时无法读取',{exact:true})).toBeVisible();
  await expect(page.getByLabel('日历标题',{exact:true})).toHaveValue('修改全局日期');await expect(page.getByRole('button',{name:/^2027-01-03，法定假日/})).toBeVisible();assert.equal(calendar.posted.length,0);
  await page.getByRole('button',{name:'保存日历草稿',exact:true}).click();await expect(page.getByText(/第 5 版日历草稿已保存并核对/)).toBeVisible();const body=JSON.parse(calendar.posted[0].content as string);assert.equal('scarcityByOfferVersion' in body,false);assert.deepEqual(body.calendar.holidayDates,['2027-01-01','2027-01-03']);
 }finally{await page.close();}
});
test('source record link retains version values and groups auxiliary terms away from main pricing',async()=>{
 const page=await fixture('#luxury-product-workbench?record=p1');try{
  await expect(page.getByRole('heading',{name:'新建三档定价版本',exact:true})).toBeVisible();
  await expect(page.getByLabel('3 个月档月费（元）',{exact:true})).toHaveValue('24500.00');
  const rules=page.getByRole('group',{name:'里程与使用条件',exact:true});
  await expect(rules.getByLabel('核定超里程单价（元/公里）',{exact:true})).toHaveValue('15.00');
  await expect(rules.getByLabel('能源费用说明',{exact:true})).toHaveValue('能源费用据实自理');
  await page.getByRole('button',{name:'返回车型详情',exact:true}).click();await page.getByRole('button',{name:'追加分段定价',exact:true}).click();await expect(page).toHaveURL(/record=p1/);await expect(page.getByLabel('每服务月包含里程（公里）',{exact:true})).toHaveValue('');
  await expect(page.getByLabel('3 个月档月费（元）',{exact:true})).toHaveValue('24500.00');
 }finally{await page.close();}
});

test('versioned rates remain visible on the workbench, scene daily rent uses three months and append pre-fills all prices',async()=>{
 const current={...version,configurationVersion:3,months:3,mileagePerMonthKm:1200,scarceVehicle:false,termMonthlyFees:{3:2450000,6:2100003,12:1800099}};
 const page=await fixture('#luxury-product-workbench',undefined,{versions:[current]});
 try{
  const table=page.getByRole('table',{name:'豪车产品发布进度'});
  await expect(table).toContainText(/3 个月.*6 个月.*12 个月.*24,500.00.*21,000.03.*18,000.99/);
  await expect(page.locator('.luxury-publishing-detail')).toContainText('1,300.00／日');
  await page.getByRole('button',{name:'修改三档定价',exact:true}).click();
  for(const [n,rate] of [[3,'24500.00'],[6,'21000.03'],[12,'18000.99']] as const)
   await expect(page.getByLabel(n+' 个月档月费（元）',{exact:true})).toHaveValue(rate);
 }finally{await page.close();}
});
test('a saved price draft remains editable in place and different guarantee readback cannot close the editor',async()=>{
 for(const mismatch of [true,false]){
  const pricingDraftPosts:any[]=[];
  const published={...version,configurationVersion:3,months:3,scarceVehicle:false,mileagePerMonthKm:2000};
  const draft={...published,id:'draft-gt',version:2,revision:6,status:'DRAFT',monthlyFeeAmount:4512300,
   termMonthlyFees:{3:4512300,6:4112300,12:3712300},termDepositAmounts:{3:7000000,6:6000000,12:5000000}};
  const page=await fixture('#luxury-product-workbench',undefined,{versions:[draft,published],pricingDraftPosts,wrongPricingRead:mismatch});
  try{
   const table=page.getByRole('table',{name:'豪车产品发布进度'});
   await table.getByRole('button',{name:'定价',exact:true}).click();
   const input=page.getByLabel('6 个月档履约保证金（元）',{exact:true});
   await expect(input).toHaveValue('60000.00');
   await input.fill('58999.98');
   await page.getByRole('button',{name:'保存定价草稿',exact:true}).click();
   await expect.poll(()=>pricingDraftPosts.length).toBe(1);
   assert.equal(pricingDraftPosts[0].revision,6);
   assert.deepEqual(pricingDraftPosts[0].termDepositAmounts,{3:7000000,6:5899998,12:5000000});
   if(mismatch){
    await expect(page.getByText(/当前定价草稿与保存内容不一致/).first()).toBeVisible();
   }else{
    await expect(table).toContainText('58,999.98');
    await table.getByRole('button',{name:'定价',exact:true}).click();
    await expect(input).toHaveValue('58999.98');
   }
  }finally{await page.close();}
 }
});
test('workbench matches published prices and preview until the new draft is published',async()=>{
 const live={...version,configurationVersion:3,scarceVehicle:false,months:3,mileagePerMonthKm:2000,
  monthlyFeeAmount:4512300,termMonthlyFees:{3:4512300,6:4112300,12:3712300},termDepositAmounts:{3:9024600,6:8224600,12:7424600}};
 const later={...live,id:'v2',version:2,revision:3,status:'DRAFT',monthlyFeeAmount:4650000,
   termMonthlyFees:{3:4650000,6:4180000,12:3810000},termDepositAmounts:{3:8100000,6:6100000,12:5000000}};
 const item={...offer,version:5,title:'主驾 · 欧陆 GT',models:[{brand:'宾利',name:'欧陆 GT',modelYear:2020}],
  termMonthlyFees:live.termMonthlyFees,termDepositAmounts:live.termDepositAmounts,status:'PUBLISHED',canApply:true,applicationCheck:testGate,availableVehicleIds:['c1']};
 const page=await fixture(undefined,undefined,{versions:[later,live],offers:[item]});
 try{
  await page.setViewportSize({width:1060,height:735});
  const table=page.getByRole('table',{name:'豪车产品发布进度'});
  const details=page.getByRole('region',{name:'小程序商品预览'});
  await expect(table).toContainText('37,123.00');
  await expect(table).not.toContainText('38,100.00');
  await expect(table).toContainText('可申请');
  await expect(table).toContainText('定价草稿');
  await expect(table).toContainText('1 个已发布');
  await table.getByRole('button',{name:'预览',exact:true}).click();
  await expect(details).toContainText(/37,123.*起/);
  await expect(details).toContainText('商品第 5 版');
  await expect(page.getByLabel('定价版本',{exact:true})).toHaveValue('v1');
  await page.getByRole('button',{name:'返回车型列表',exact:true}).click();
  await page.getByRole('button',{name:'最新定价',exact:true}).click();
  await expect(table).toContainText('38,100.00');
  await expect(table).toContainText('61,000.00');
  await expect(table).not.toContainText('37,123.00');
  await expect(table).toContainText('未上架');
  await table.getByRole('button',{name:'预览',exact:true}).click();
  await expect(details).toContainText('草稿预览');
  await expect(details).toContainText(/38,100.*起/);
  await expect(details).not.toContainText('可提交主驾申请');
  const select=page.getByLabel('筛选商品状态');
  await select.selectOption('draft');
  await expect(table).toContainText('宾利');
  await page.getByRole('button',{name:'线上价优先',exact:true}).click();
  await expect(table).toContainText('37,123.00');
  await page.getByRole('searchbox',{name:'查找车型产品'}).fill('GT 2020');
  await expect(table).toContainText('宾利');
  await page.getByRole('searchbox',{name:'查找车型产品'}).fill('不存在的名称');
  await page.getByRole('button',{name:'清空筛选'}).click();
  await expect(select).toHaveValue('all');
  await expect(table).toContainText('宾利');
  assert.ok(await table.evaluate(el=>el.scrollWidth<=el.parentElement!.clientWidth+2));
 }finally{await page.close();}
});

test('workbench keeps the selected showroom offer in a shared pricing row, including an older live version',async()=>{
 const current={...version,configurationVersion:3,scarceVehicle:false,months:3,monthlyFeeAmount:4512300,
  termMonthlyFees:{3:4512300,6:4112300,12:3712300}};
 const v2={...current,id:'v2',version:2,monthlyFeeAmount:4856700,termMonthlyFees:{3:4856700,6:4512300,12:3972300}};
 const items=[current,v2].map((v,i)=>({...offer,id:'product'+i,offerId:'family'+i,productVersionId:v.id,
  termMonthlyFees:v.termMonthlyFees,title:'商品 '+(i+1),status:'PUBLISHED',canApply:i===1,applicationCheck:testGate,availableVehicleIds:i?['c1']:[]}));
 const page=await fixture(undefined,undefined,{versions:[v2,current],offers:items});
 try{
  const table=page.getByRole('table',{name:'豪车产品发布进度'});
  const offerPicker=table.getByRole('combobox',{name:/选择展示商品/});
  await offerPicker.selectOption('product1');
  await expect(table).toContainText('39,723.00');
  await expect(table).toContainText('可申请');
  await offerPicker.selectOption('product0');
  await expect(table).toContainText('37,123.00');
  await expect(table).toContainText('暂不可申请');
  await table.getByRole('button',{name:'预览',exact:true}).click();
  const detail=page.getByRole('region',{name:'小程序商品预览'});
  await expect(detail).toContainText(/37,123.*起/);
  await expect(page.getByLabel('定价版本',{exact:true})).toHaveValue('v1');
  await expect(page.getByLabel('预览版本',{exact:true})).toHaveValue('product0');
  await page.reload();
  const compare=page.getByLabel('预览版本',{exact:true});
  await expect(compare).toHaveValue('product0');
  await expect(offerPicker).toHaveValue('product0');
  await compare.selectOption('product1');
  await expect(detail).toContainText(/39,723.*起/);
  await expect(page.getByLabel('定价版本',{exact:true})).toHaveValue('v1');
  await page.reload();
  await expect(compare).toHaveValue('product1');
  await expect(offerPicker).toHaveValue('product0');
  await expect(page.getByLabel('定价版本',{exact:true})).toHaveValue('v1');
 }finally{await page.close();}
});

test('workbench protects unsaved pricing and restores the draft after cancelling navigation',async()=>{
 const published={...version,configurationVersion:3,scarceVehicle:false,months:3,monthlyFeeAmount:4512300,
  termMonthlyFees:{3:4512300,6:4112300,12:3712300}};
 const page=await fixture(undefined,undefined,{versions:[published],offers:[]});
 try{
  await page.getByRole('button',{name:'定价',exact:true}).click();
  const field=page.getByLabel('6 个月档履约保证金（元）',{exact:true});
  await field.fill('50000.01');
  await expect(page.getByText('定价有未保存的修改',{exact:true})).toBeVisible();
  let messages=0,leave=false;page.on('dialog',async d=>{messages++;if(leave)await d.accept();else await d.dismiss();});
  await page.getByRole('button',{name:'定价',exact:true}).click();
  await expect(field).toHaveValue('50000.01');
  assert.equal(messages,0);
  for(const action of [
   page.getByRole('button',{name:'刷新工作台'}),
   page.getByRole('link',{name:'随机抽卡订阅'}),
   page.getByRole('button',{name:'预览',exact:true}),
   page.getByRole('button',{name:'返回车型详情'}),
  ]){
   await action.click();
   await expect(field).toHaveValue('50000.01');
  }
  assert.equal(messages,4);
  leave=true;await page.getByRole('button',{name:'返回车型详情'}).click();
  await expect(field).toHaveCount(0);
  await page.getByRole('link',{name:'随机抽卡订阅'}).click();
  await expect(page.getByRole('table',{name:'首发订阅包'})).toBeVisible();
  assert.equal(messages,5);
 }finally{await page.close();}
});

test('workbench shows current pool and prices first, keeps historical document setup separate',async()=>{
 const page=await fixture('#luxury-product-workbench?line=blind-box');
 try{
  await page.setViewportSize({width:1040,height:690});
  const table=page.getByRole('table',{name:'首发订阅包'});
  await expect(table).toContainText('初始模板');
  await expect(table).toContainText('2 条年款');
  await expect(table).toContainText('1 条待匹配');
  await expect(page.getByText('车池范围与实际可交付库存分开核对',{exact:true})).toBeVisible();
  await expect(page.getByRole('region',{name:'套餐规则与文书'})).toContainText('新版套餐按月预付');
  await expect(table.getByRole('button',{name:'性能超跑车池管理'})).toBeVisible();
  await expect(page.getByRole('button',{name:'登记 R4 文书'})).not.toBeVisible();
  await table.getByRole('button',{name:'配置性能超跑'}).click();
  await expect(page.getByRole('button',{name:'新建首版草稿'})).toBeVisible();
  await expect(page.getByRole('link',{name:'在合同中心核对抽卡 R5'})).toHaveAttribute('href',/#legal-documents\?productType=LUXURY_SUBSCRIPTION&view=draw-drafts/);
  await expect(page.getByRole('button',{name:'登记 R5 文书'})).toHaveCount(0);
  await expect(page.getByRole('button',{name:'登记 R4 文书'})).toHaveCount(0);
  await expect(page.getByRole('button',{name:'返回套餐列表',exact:true})).toBeVisible();
  assert.ok(await table.evaluate(el=>el.scrollWidth<=el.parentElement!.clientWidth+2));
 }finally{await page.close();}
});

test('legacy price summaries do not imply an application is available with the selected tier',async()=>{
 const legacy={...offer,status:'PUBLISHED',canApply:true,months:12,monthlyFeeAmount:3712300,depositAmount:7424600,
 publishedTerms:[{months:3,monthlyFeeAmount:4512300,depositAmount:9024600},{months:6,monthlyFeeAmount:4112300,depositAmount:8224600},{months:12,monthlyFeeAmount:3712300,depositAmount:7424600}]};
 const page=await fixture('#luxury-product-workbench',undefined,{versions:[{...version,configurationVersion:3,scarceVehicle:false,monthlyFeeAmount:3712300}],offers:[legacy],
  readiness:{scope:'GLOBAL_CONFIGURATION',orderVerificationRequired:true,
   catalog:{ready:true,usableVersions:1,publishedVersions:1,blockers:[],offers:[{id:legacy.id,ready:true,blockers:[]}]},
   maincarTransactions:{ready:false,enabled:false,blockers:[]},scenarioTransactions:{ready:false,enabled:false,blockers:[]}}});
 try{
  const table=page.getByRole('table',{name:'豪车产品发布进度'});
  await expect(table).toContainText('仅供预览');
  const status=page.getByRole('region',{name:'主驾开放状态'});
  await expect(status).toContainText('可申请 0 个');
  await expect(status).toContainText('1 个分档商品仅供预览');
  await expect(status.getByRole('link',{name:'查看申请'})).toHaveCount(0);
  await expect(table).toContainText('分档发布');
  await expect(table).not.toContainText('待统一定价');
  await page.getByLabel('筛选商品状态').selectOption('review');
  await expect(table).toContainText('仅供预览');
  await table.getByRole('button',{name:'预览',exact:true}).click();
  const details=page.getByRole('region',{name:'选中产品的办理步骤'});
  await expect(details).toContainText('37,123.00 起');
  await expect(details).not.toContainText('主驾可申请');
 }finally{await page.close();}
});
test('one editor consolidates active GT tariffs, stores three deposits and previews each price without submitting',async()=>{
 const row=(n:number,months:number,monthlyFeeAmount:number,status='PUBLISHED')=>({...version,id:'v'+n,version:n,configurationVersion:3,scarceVehicle:false,months,mileagePerMonthKm:2000,monthlyFeeAmount,status});
 const versions=[row(4,12,3712300),row(3,12,4112300,'SUSPENDED'),row(2,6,4112300),row(1,3,4512300)];
 const pricingDraftPosts:Record<string,unknown>[]=[];
 const page=await fixture('#luxury-product-workbench',undefined,{versions,pricingDraftPosts,offers:[]});
 try{
  const table=page.getByRole('table',{name:'豪车产品发布进度'});
  for(const v of ['45,123','41,123','37,123'])await expect(table).toContainText(v);
  await table.getByRole('button',{name:'预览',exact:true}).click();
  const preview=page.getByRole('region',{name:'小程序商品预览'});
  await expect(preview).toContainText(/37,123.*起/);
  await preview.getByRole('button',{name:'订阅详情',exact:true}).click();
  await preview.getByRole('button',{name:/6 个月/}).click();
  await expect(preview).toContainText('82,246.00');
  await expect(preview).toContainText('123,369.00');
  assert.equal(pricingDraftPosts.length,0);
  await table.getByRole('button',{name:'定价',exact:true}).click();
  for(const [n,rate,deposit] of [[3,'45123.00','90246.00'],[6,'41123.00','82246.00'],[12,'37123.00','74246.00']] as const){
   await expect(page.getByLabel(n+' 个月档月费（元）',{exact:true})).toHaveValue(rate);
   await expect(page.getByLabel(n+' 个月档履约保证金（元）',{exact:true})).toHaveValue(deposit);
  }
  const six=page.getByLabel('6 个月档履约保证金（元）',{exact:true});
  await six.fill('50000.01');
  await expect(page.getByText(/91,123.01/).first()).toBeVisible();
  const twelve=page.getByLabel('12 个月档月费（元）',{exact:true});
  await twelve.fill('36000');
  await expect(page.getByLabel('12 个月档履约保证金（元）',{exact:true})).toHaveValue('72000.00');
  await expect(six).toHaveValue('50000.01');
  await page.getByRole('button',{name:'保存定价草稿',exact:true}).click();
  await expect.poll(()=>pricingDraftPosts.length).toBe(1);
  assert.deepEqual(pricingDraftPosts[0].termDepositAmounts,{3:9024600,6:5000001,12:7200000});
  assert.deepEqual(pricingDraftPosts[0].termMonthlyFees,{3:4512300,6:4112300,12:3600000});
 }finally{await page.close();}
});

test('pricing sets the scarcity for one model without selecting individual vehicles',async()=>{
 const pricingDraftPosts:Record<string,unknown>[]=[];
 const legacy={...offer,status:'PUBLISHED',policyDraft:{...offer.policyDraft,scarce:true}};
 const page=await fixture('#luxury-product-workbench?record=p1',undefined,{offers:[legacy],pricingDraftPosts});
 try{
  await expect(page.getByLabel('适用车型与年款',{exact:true})).toHaveValue('m1');
  const scarcity=page.getByRole('combobox',{name:'预约分类',exact:true});
  await expect(scarcity).toHaveValue('');
  await expect(page.getByText('历史商品标记为稀缺车型，请核对本版分类。',{exact:true})).toBeVisible();
  await expect(page.getByRole('group',{name:'实际库存车辆',exact:true})).toHaveCount(0);
  await page.getByLabel('每服务月包含里程（公里）',{exact:true}).fill('1500');
  await scarcity.selectOption('scarce');
  await expect(page.getByLabel('可用整月数')).toHaveCount(0);
  const six=page.getByLabel('6 个月档月费（元）',{exact:true}),twelve=page.getByLabel('12 个月档月费（元）',{exact:true});
  await expect(six).toHaveValue('');await expect(twelve).toHaveValue('');
  const save=page.getByRole('button',{name:'保存定价草稿',exact:true});
  await expect(save).toBeDisabled();
  await six.fill('24500.00');await twelve.fill('18000.99');await expect(save).toBeDisabled();
  await expect(page.getByText(/月费须严格递减/)).toBeVisible();
  await six.fill('21000.03');await expect(save).toBeEnabled();
  await expect(page.getByText(/保证金.*42,000.06/)).toBeVisible();
  await page.setViewportSize({width:390,height:850});assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
  await page.setViewportSize({width:1440,height:900});
  await save.click();
  await expect.poll(()=>pricingDraftPosts.length).toBe(1);
  assert.equal(pricingDraftPosts[0].monthlyFeeAmount,2450000);
  assert.equal(pricingDraftPosts[0].months,3);
  assert.deepEqual(pricingDraftPosts[0].termMonthlyFees,{3:2450000,6:2100003,12:1800099});
  assert.equal(pricingDraftPosts[0].scarceVehicle,true);
  assert.deepEqual(pricingDraftPosts[0].modelDefinitionIds,['m1']);
  assert.deepEqual(pricingDraftPosts[0].vehicleIds,[]);
 }finally{await page.close();}
});
test('offer review identifies each missing policy and keeps publish disabled',async()=>{
 const page=await fixture('#luxury-product-workbench?section=offers');try{
  await page.getByRole('button',{name:'核对版本',exact:true}).click();
  await expect(page.getByText('季度里程政策尚未关联已批准并启用的版本',{exact:true})).toBeVisible();
  await expect(page.getByText('场景服务政策尚未关联已批准并启用的版本',{exact:true})).toBeVisible();
  await expect(page.getByRole('checkbox',{name:'本人为独立复核人，已核对上述来源'})).toHaveCount(0);
  await expect(page.getByRole('button',{name:'发布主驾商品'})).toBeDisabled();
  await expect(page.getByRole('button',{name:'基于此版追加草稿'})).toBeEnabled();
 }finally{await page.close();}
});

test('overview shows saved rule values and precise destinations on desktop and narrow screens; failed reads stay unknown',async()=>{
 const published={status:'PUBLISHED',confirmedBy:'reviewer',confirmedAt:'2026-12-01',version:2};
 const documents=[
  {...published,id:'monthly-current',type:'usage-policy-luxury-maincar-monthly-v2',title:'本月里程规则',content:JSON.stringify({body:'每月按本产品包含里程核验，未用额度不结转。'})},
  {...published,id:'scene-current',type:'luxury-scene-policy-v2',title:'现行场景服务规则',content:'当前规则：本次换用按已确认报价收费。\n发生恢复延期时按责任和实际时间核算。'},
  {...published,id:'calendar-current',type:'luxury-scene-scheduling-v1',title:'2027年场景工作日历',content:JSON.stringify({schema:'LUXURY_SCENE_SCHEDULING_V2',calendar:{fromDate:'2027-01-01',throughDate:'2027-12-31',holidayDates:['2027-01-01'],workingDates:[],closedDates:[]},scarcityByOfferVersion:{o1:false}})},
  {...published,id:'main-template',type:'ELECTRONIC_LUXURY_MAINCAR_SEGMENTED_V2',title:'正式主驾合同',content:JSON.stringify({body:'已确认的主驾合同正文。'})},
  {...published,id:'scene-draft',status:'DRAFT',confirmedBy:null,confirmedAt:null,type:'ELECTRONIC_LUXURY_SEGMENTED_SCENE_V2',title:'场景确认书草稿',content:JSON.stringify({body:'此草稿尚未启用。'})},
 ];
 const dir='node_modules/.cache/luxury-workbench-screens';await mkdir(dir,{recursive:true});
 const page=await fixture('#luxury-product-workbench',undefined,{documents});
 try{
  await page.setViewportSize({width:1440,height:1080});await expect(page.getByText('当前规则：本次换用按已确认报价收费。',{exact:true})).toBeVisible();await expect(page.getByText('覆盖 2027-01-01 至 2027-12-31',{exact:true})).toBeVisible();
  const scene=page.locator('.luxury-workbench-rule-grid article').filter({has:page.getByRole('heading',{name:'场景服务',exact:true})});await expect(scene.getByRole('link',{name:'查看已启用正文'})).toHaveAttribute('href',/#legal-documents\?productType=LUXURY_SUBSCRIPTION&record=scene-current/);
  await expect(page.getByRole('link',{name:'查看对应正文'}).filter({hasText:'查看对应正文'})).toHaveCount(2);await expect(page.locator('.luxury-workbench-templates')).toContainText('待核对启用');
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);await page.screenshot({path:dir+'/desktop-1440.png',fullPage:true});
  await page.setViewportSize({width:390,height:844});await expect(scene.getByRole('link',{name:'查看已启用正文'})).toBeVisible();assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);await page.screenshot({path:dir+'/narrow-390.png',fullPage:true});
  await page.getByRole('button',{name:'配置覆盖日期'}).click();await expect(page.getByLabel('覆盖开始日期',{exact:true})).toHaveValue('2027-01-01');
 }finally{await page.close();}
 const failed=await fixture('#luxury-product-workbench',undefined,{failOnce:'/api/admin/legal-documents'});
 try{await failed.setViewportSize({width:1440,height:1000});await expect(failed.getByText('合成配置读取失败，请重试',{exact:false})).toBeVisible();await expect(failed.locator('.luxury-workbench-stats')).toContainText('配置状态待读取');await expect(failed.locator('.luxury-workbench-rule-grid')).not.toContainText('已启用');await expect(failed.getByRole('button',{name:'配置排期日历',exact:true})).toBeDisabled();await failed.screenshot({path:dir+'/error-1440.png',fullPage:true});await failed.getByRole('button',{name:'刷新规则状态',exact:true}).click();await expect(failed.getByText('尚未建立规则版本',{exact:true})).toHaveCount(3);}finally{await failed.close();}
});

test('R8 主驾直订 • 旧版仍启用时分别核对六份及单份下单须知，登记不夹带启用',async()=>{
 const docPosts:{path:string;keys:string[]}[]=[];
 const types=['ELECTRONIC_LUXURY_MAINCAR_SEGMENTED_V3','ELECTRONIC_LUXURY_SEGMENTED_SCENE_V3','usage-policy-luxury-maincar-monthly-v3','luxury-scene-policy-v3','luxury-maincar-segment-r4','luxury-maincar-confirmation-r4','luxury-application','luxury-credit-verification'];
 const documents=types.map((type,i)=>({type,id:'d'+i,version:1,title:'合成资料',status:'PUBLISHED',confirmedBy:'review',confirmedAt:'2026-12-17'}));
 const readiness={scope:'GLOBAL_CONFIGURATION',documentDraftGroups:{maincar:true,maincarR7:true,notice:true,maincarNotice:true,maincarR8:true,orderNotice:true}};
 const items=documents.slice(0,-1).map((d,i)=>({type:d.type,activeId:[1,2,3].includes(i)?d.id:null,draftId:null}));
 const r8={items,edition:'R8',contractsReady:false,noticeBound:false,noticeReady:false};
 const page=await fixture('#legal-documents?productType=LUXURY_SUBSCRIPTION&view=maincar-drafts',undefined,{docPosts,readiness,documents,r8});
 try{
  const group=page.getByRole('dialog',{name:'豪车配套文书'});
  await expect(group).toContainText('R8 匹配 3 / 6 份');
  await expect(group.getByRole('button',{name:'登记主驾 R8 文书'})).toBeInViewport();
  await expect(group.getByRole('row').filter({hasText:'M01'})).toContainText('其他版本');
  await expect(group.getByRole('row').filter({hasText:'M02'})).toContainText('已匹配');
  await expect(group.getByRole('button',{name:'登记主驾 R7 文书'})).toHaveCount(0);
  await group.screenshot({path:'.artifacts/center/r8-contracts.png',animations:'disabled'});
  await group.getByRole('button',{name:'登记主驾 R8 文书'}).click();
  await page.getByRole('button',{name:'登记六份文书草稿'}).click();
  await expect(group).toContainText('已登记主驾 R8 文书草稿');
  await group.getByRole('button',{name:/须知与授权/}).click();
  await expect(group).toContainText('人工信用核验说明');
  await expect(group.locator('.ld-heading strong')).toHaveText('须知与授权');
  await expect(group).toContainText('当前下单须知未匹配');
  await expect(group.getByRole('button',{name:/批量登记|登记主驾申请须知/})).toHaveCount(0);
  await group.screenshot({path:'.artifacts/center/r8-notice.png',animations:'disabled'});
  await group.getByRole('button',{name:'登记主驾下单须知',exact:true}).click();
  await page.getByRole('button',{name:'仅登记下单须知草稿'}).click();
  await expect(group).toContainText('已登记主驾下单须知');
  assert.deepEqual(docPosts,['/api/admin/luxury/maincar/r8/document-drafts','/api/admin/luxury/application-notices/maincar-order-draft'].map(path=>({path,keys:['idempotencyKey']})));
 }finally{await page.close();}
});
test('inventory day checks its own first month and drops stale or failed results without granting more access',async()=>{
 const day=new Date(Date.now()+8*3600000).toISOString().slice(0,10);
 const startsAt=day+'T22:55:00+08:00',endsAt=new Date(Date.parse(startsAt)+30*86400000).toISOString();
 const car={vehicleId:'gt',title:'合成欧陆 GT',plateNumber:null,modelDefinitionId:'m1',intervals:[]};
 const gap={code:'COMMERCIAL_GAP',target:'insurance',message:'商业险保障缺口，明日 22:55:00 至 22:55:01（北京时间）'};
 const page=await fixture('#luxury-product-workbench?center=1');
 let mode='gap',calls=0;
 try{
  await page.route('**/api/admin/luxury/blind-box/rotation-tasks',r=>r.fulfill({json:{items:[]}}));
  await page.route('**/api/admin/luxury/inventory?**',r=>r.fulfill({json:{year:Number(day.slice(0,4)),asOf:startsAt,vehicles:[car],pendingBookings:[],bookingEnabled:false}}));
  await page.route('**/api/admin/luxury/inventory/vehicles/gt/first-month?**',r=>{
   calls++;
   assert.equal(new URL(r.request().url()).searchParams.get('startDate'),day);
   assert.equal(r.request().method(),'GET');
   if(mode==='error')return r.fulfill({status:503,json:{error:{message:'synthetic failure'}}});
   return r.fulfill({json:{...car,startDate:mode==='stale'?'2000-01-01':day,startsAt,endsAt,currentValid:true,
    occupancy:mode==='repair'?'MAINTENANCE':'FREE',blockers:mode==='repair'?[{code:'MAINTENANCE',message:'车辆检修'}]:[gap]}});
  });
  await page.goto('https://luxury-framework.test/#luxury-inventory?startDate='+day);
  await page.reload();
  const open=page.getByRole('button',{name:/合成欧陆 GT.*空闲/});
  await open.click();
  const panel=page.getByRole('region',{name:'主驾首月核验'});
  for(const term of ['车辆空闲','当前保险有效','商业险保障缺口','22:55:01','截止时刻不含'])await expect(panel).toContainText(term);
  await expect(panel.getByRole('link',{name:'核对保险与披露附件'})).toHaveAttribute('href',/record=gt.*insurance/);
  assert.ok(await panel.evaluate(p=>p.scrollWidth<=p.clientWidth+1));
  await panel.screenshot({path:'.artifacts/center/inventory-month.png',animations:'disabled'});
  for(const value of ['error','repair','stale']){
   mode=value;
   await panel.getByRole('button',{name:'重新核对'}).click();
   await expect(panel).toContainText(mode==='repair'?'维修或保养':'未核实');
   await expect(panel).not.toContainText('商业险保障缺口');
   await expect(panel).not.toContainText('车辆空闲');
  }
  assert.equal(calls,4);
  await page.evaluate(()=>sessionStorage.setItem('scope-permissions',JSON.stringify(['luxury.read','vehicles.read','goods.read'])));
  await page.reload();await open.click();
  await expect(page.getByRole('link',{name:'查看车辆档案'})).toBeVisible();
  await expect(panel).toHaveCount(0);assert.equal(calls,4);
 }finally{await page.close();}
});
test('direct intake still diagnoses a free vehicle and all independent stops when its price is suspended',async()=>{
 const source={code:'MAINCAR_ORDER_SOURCE',message:'车型方案已变化，请稍后重新选择。'};
 const offer={...intakeOffer,canApply:false,checkoutMode:'MAINCAR_ORDER_V1',documentRelease:'R8',
  applicationCheck:{...testGate,sourceReady:false},firstUseDateCheck:undefined,
  checkoutReadiness:{ready:false,blockers:[source]}};
 const page=await fixture('#luxury-maincar-catalog',undefined,{offers:[offer],versions:[{...intakePrice,status:'SUSPENDED'}]});
 try{
  await page.route('**/api/public/legal/luxury-application',r=>r.fulfill({json:sampleNotice}));
  await page.route('**/api/public/luxury/maincar-offers/o1',r=>r.fulfill({json:offer}));
  await page.route('**/api/admin/luxury/maincar-orders/vehicle-check?**',r=>{
   const p=new URL(r.request().url()).searchParams;
   assert.equal(r.request().method(),'GET');
   return r.fulfill({json:{offerVersionId:offer.id,offerSnapshotHash:offer.snapshotHash,requestedStartDate:p.get('requestedStartDate'),
    subscriptionMonths:3,fees:{monthlyFen:3899900,depositFen:7799800,totalFen:11699700},
    stockReview:{checked:1,free:1,currentValid:1,maintenance:0,occupied:0,issues:[
      {code:'INSURANCE_COMMERCIAL_DISCLOSURE',message:'商业险缺少可向客户披露的单车附件'}]},
    gateIssues:[source],sourceReady:false,noticeReady:true,noticeBound:true,creditReady:true,contractReady:true,
    transactionsEnabled:false,noticeVersion:2,canSubmit:false,blockers:[source.message],availableCount:0}});
  });
  await page.getByRole('table',{name:'主驾商品列表'}).getByRole('button',{name:'核对下单'}).click();
  const panel=page.getByRole('region',{name:'主驾下单核对'});
  await expect(panel).toContainText('商业险缺少可向客户披露的单车附件');
  for(const term of ['车辆空闲','当前保险有效','定价已停用','签约未开放'])await expect(panel).toContainText(term);
  await expect(panel.getByRole('link',{name:'核对产品版本'})).toBeVisible();
  await expect(panel).not.toContainText(/无合格车源|档期冲突|可提交订单/);
  await panel.screenshot({path:'.artifacts/center/independent-stops.png',animations:'disabled'});
 }finally{await page.close();}
});
test('future inventory allows checking a known local handover second without changing a reservation',async()=>{
 const day=new Date(Date.now()+32*3600000).toISOString().slice(0,10);
 const page=await fixture('#luxury-product-workbench?center=1');
 const calls:string[]=[];
 try{
  await page.route('**/api/admin/luxury/blind-box/rotation-tasks',r=>r.fulfill({json:{items:[]}}));
  await page.route('**/api/admin/luxury/inventory?**',r=>r.fulfill({json:{year:Number(day.slice(0,4)),asOf:new Date().toISOString(),vehicles:[
   {vehicleId:'gt',title:'合成欧陆 GT',plateNumber:null,modelDefinitionId:'m1',intervals:[]}],pendingBookings:[],bookingEnabled:false}}));
  await page.route('**/api/admin/luxury/inventory/vehicles/gt/first-month?**',r=>{
   const p=new URL(r.request().url()).searchParams;
   assert.equal(p.get('startDate'),day);assert.equal(r.request().method(),'GET');
   const time=p.get('deliveryTime')||'00:00:00';
   const startsAt=day+'T'+time+'+08:00',endsAt=new Date(Date.parse(startsAt)+30*86400000).toISOString();
   calls.push(time);
   return r.fulfill({json:{vehicleId:'gt',startDate:day,startsAt,endsAt,currentValid:true,occupancy:'FREE',blockers:[]}});
  });
  await page.goto('https://luxury-framework.test/#luxury-inventory?startDate='+day);await page.reload();
  await page.getByRole('button',{name:/合成欧陆 GT.*空闲/}).click();
  const panel=page.getByRole('region',{name:'主驾首月核验'});
  await expect(panel).toContainText(day+' 00:00:00');
  await panel.getByLabel('约定交付时间').fill('13:05:26');
  await panel.getByRole('button',{name:'按约定时间核对'}).click();
  await expect(panel).toContainText(day+' 13:05:26');
  await panel.screenshot({path:'.artifacts/center/inventory-time.png',animations:'disabled'});
  await panel.getByRole('button',{name:'按日期核对'}).click();
  await expect(panel).toContainText(day+' 00:00:00');
  assert.deepEqual(calls,['00:00:00','13:05:26','00:00:00']);
 }finally{await page.close();}
});

test('抽卡发布核对按入口区分档案、库存、文书和须知，填入匹配项只修改当前表单',async()=>{
 const rows=[{year:2018,modelId:'m1',random:true,designated:false}];
 const pool={rows,choices:[{modelId:'m1',brand:'兰博基尼',name:'Urus',year:2018,groupKey:'URUS',registered:2,available:0,designatedEligible:true}],templates:[],randomAvailable:0,checkedAt:'2026-12-15T10:00:00Z',through:'2027-01-14T10:00:00Z',otherDraft:null};
 const packageWrites:any[]=[];
 const draft={id:'pkg4',packageKey:'PERFORMANCE',version:4,status:'DRAFT',name:'性能超跑',revision:2,
  monthlyFen:250000,depositFen:500000,minimumRentFen:750000,kilometersPerMonth:1500,
  selection:{selectedYears:1,totalYears:1,selectedDocuments:0,requiredDocuments:8},
  configuration:{name:'性能超跑',monthlyFen:250000,kilometersPerMonth:1500,ruleVersionId:'BLIND_BOX_FLEX_30D_V1',poolRows:rows,poolMappings:[],designatedModelIds:[],documents:{}}};
 const packageHistory=[draft,{...draft,version:3,id:'pkg3',status:'RETIRED'}];
 const drawChecks={gates:{catalog:false,transactions:false},
  documentOptions:{subscription:[{id:'s',type:'ELECTRONIC_LUXURY_BLIND_BOX_SUBSCRIPTION_R5',version:2,title:'合成 R5 合同'}]},
  blockers:[{code:'DOCUMENT_APPROVAL_REQUIRED',documentRole:'subscription',message:'请选择主合同'},{code:'DRAW_NOTICE_REQUIRED',message:'请核对正式抽卡须知'}]};
 const page=await fixture('#luxury-draw-workbench?center=1',undefined,{packageHistory,packageWrites,pool,drawChecks});
 try{
  const desk=page.getByRole('table',{name:'首发订阅包'});
  await expect(desk).toContainText('年款 1/1 · 文书 0/8');
  await page.getByRole('button',{name:'全局设置'}).click();
  await expect(page.getByRole('region',{name:'套餐规则与文书'})).toContainText('抽卡目录未开放');
  await desk.getByRole('button',{name:'管理'}).click();
  const summary=page.getByRole('region',{name:'套餐发布核对'});
  await expect(summary).toContainText('核对时无可抽车辆');
  await expect(summary).toContainText('1 份可直接填入');
  await expect(summary.getByRole('link',{name:'核对抽卡须知'})).toHaveAttribute('href',/luxury-draw-application/);
  await page.screenshot({path:'.artifacts/center/draw-draft-checks.png'});
  await summary.getByRole('button',{name:'去关联文书'}).click();
  await page.getByRole('button',{name:'填入唯一匹配的 1 份文书'}).click();
  await expect(summary).toContainText('已选 1/8');
  await expect(summary).not.toContainText('1 份可直接填入');
  await expect(summary).toContainText('保存后重新核对');
  await expect(summary.getByRole('link',{name:'核对抽卡须知'})).toHaveCount(0);
  await summary.getByRole('button',{name:'核对车池'}).click();
  await expect(page.getByRole('table',{name:'车池车型及库存'})).toBeVisible();
  await expect(page.getByRole('button',{name:'发布新版',exact:true})).toBeDisabled();
  assert.deepEqual(packageWrites,[]);
 }finally{await page.close();}
 const goods=await fixture('#luxury-draw-catalog',undefined,{packageHistory,drawChecks});
 try{
  const table=goods.getByRole('table',{name:'抽卡商品列表'});
  await expect(table).toContainText('年款 1/1 · 文书 0/8');
  await expect(table).toContainText('暂无发布版本');
 }finally{await goods.close();}
 const readonly=await fixture('#luxury-draw-workbench?center=1&package=PERFORMANCE',undefined,{packageHistory,packageWrites,pool,drawChecks,intakeRights:['luxury.read']});
 try{
  const summary=readonly.getByRole('region',{name:'套餐发布核对'});
  await expect(summary).toContainText('已选 0/8');
  await summary.getByRole('button',{name:'核对文书'}).click();
  await expect(readonly.getByRole('button',{name:/填入唯一/})).toHaveCount(0);
  assert.deepEqual(packageWrites,[]);
 }finally{await readonly.close();}
});

test('抽卡商品在交易关闭时仍可展示，目录版本不符不计入下架',async()=>{
 const published={id:'pkg3',version:3,status:'PUBLISHED',packageKey:'PERFORMANCE',name:'性能超跑',monthlyFen:3700000};
 const options={packageHistory:[published],catalogState:{visible:true,versionId:'pkg3',line:'DRAW',subjectId:'PERFORMANCE',revision:1,recommended:false,sortOrder:3},drawChecks:{gates:{catalog:true,transactions:false}}};
 const page=await fixture('#luxury-draw-catalog',undefined,options);
 try{
  const table=page.getByRole('table',{name:'抽卡商品列表'});
  await expect(table).toContainText('已上架');
  await expect(table).toContainText('抽卡交易未开放');
  await page.getByLabel('商品状态').selectOption('review');
  await expect(table).toContainText('性能超跑');
 }finally{await page.close();}
 const stale=await fixture('#luxury-draw-catalog',undefined,{...options,drawChecks:{...options.drawChecks,publicId:'wrong'}});
 try{
  const table=stale.getByRole('table',{name:'抽卡商品列表'});
  await expect(table).toContainText('待核实');
  await stale.getByLabel('商品状态').selectOption('offline');
  await expect(table).not.toContainText('性能超跑');
 }finally{await stale.close();}
});
