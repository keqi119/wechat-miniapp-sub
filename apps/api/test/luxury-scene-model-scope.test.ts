import test from 'node:test';
import assert from 'node:assert/strict';
import {canonicalHash} from '../src/customers/types';
import {assertMainCarSnapshot,buildMainCarSnapshot} from '../src/luxury-maincar/policy';
import {policyDraft} from '../src/luxury-maincar/types';
import {requireExplicitSceneModelScope} from '../src/luxury-maincar/offers';
import {luxuryCommercialRevision} from '../src/luxury-maincar/segmented-policy';
import {selectSceneOfferModels,requireSceneOfferModels} from '../src/luxury-scenarios/model-scope';
import {listSceneCatalog} from '../src/luxury-scenarios/catalog';
import {sceneBookingPricing} from '../src/luxury-scenarios/pricing';
import {mainCarDocumentTerms} from '../src/luxury-maincar/electronic-source';
import {hash} from '../src/common/data';
import {usageRules} from '../src/usage/policy';

const source=(id:string)=>({id,brand:'合成超跑',name:'GT',modelYear:2025});
const docs=['usage-policy-luxury-maincar-quarter-v1','luxury-scene-policy-v1'].map((type,index)=>({id:index?'s':'q',type,content:'规则',version:1,status:'PUBLISHED',confirmedBy:'reviewer',confirmedAt:new Date(0),publishedAt:new Date(0)}));
const product={productVersionId:'price',businessKind:'LUXURY_MAINCAR',configurationVersion:1,minimumTermMonths:3,months:3,mileagePerMonthKm:1500,monthlyFeeAmount:2000000,excessMileagePriceAmount:250};
function offer(id:string,models:string[],allowed?:string[]){
 const row={id,offerId:id,version:1,revision:1,status:'PUBLISHED',title:id,description:'合成车型',category:'PERFORMANCE',modelDefinitionIds:models,yearMin:2025,yearMax:2025,conditionStandard:'已核准',vehicleIds:['car'],productVersionId:'price',policyDraft:{quarterPolicyDocumentId:'q',scenePolicyDocumentId:'s',specialRestrictions:'无额外限制',conditionLimits:{allowFireDamage:false,allowFloodDamage:false,allowStructuralDamage:false},...(allowed===undefined?{}:{sceneModelDefinitionIds:allowed})}};
 return {...row,snapshot:buildMainCarSnapshot(row,product,docs,[...new Set([...models,...(allowed??[])])].map(source))};
}
test('发布版冻结显式换用范围，空列表仅主驾，历史省略不变',()=>{
 const historic=offer('legacy',['urus']).snapshot;
 assert.equal(Object.hasOwn(historic,'sceneModelDefinitionIds'),false);
 const scoped=offer('main',['urus'],['spider']).snapshot;
 assert.deepEqual(assertMainCarSnapshot(scoped).sceneModelDefinitionIds,['spider']);
 assert.deepEqual(assertMainCarSnapshot(scoped).sceneModels,[source('spider')]);
 assert.deepEqual(assertMainCarSnapshot(offer('main',['urus'],[]).snapshot).sceneModelDefinitionIds,[]);
 assert.throws(()=>assertMainCarSnapshot({...scoped,sceneModelDefinitionIds:['other']}));
 const {snapshotHash,...forged}= {...scoped,sceneModelDefinitionIds:['other','other']};
 assert.throws(()=>assertMainCarSnapshot({...forged,snapshotHash:canonicalHash(forged)}));
 assert.equal(policyDraft.safeParse({sceneModelDefinitionIds:['spider','spider']}).success,false);
 assert.throws(()=>requireExplicitSceneModelScope(3,luxuryCommercialRevision,undefined),(error:any)=>error.getResponse().error.code==='MAINCAR_SCENE_SCOPE_REQUIRED');
 assert.doesNotThrow(()=>requireExplicitSceneModelScope(3,luxuryCommercialRevision,[]));
 assert.doesNotThrow(()=>requireExplicitSceneModelScope(3,undefined,undefined));
});
test('混合年款商品只暴露允许的车型，空范围与非白名单拒绝办理',()=>{
 const main=offer('main',['urus'],['spider']).snapshot,mixed=offer('mixed',['portofino','spider']).snapshot;
 assert.deepEqual(selectSceneOfferModels(main.sceneModelDefinitionIds,mixed)?.modelDefinitionIds,['spider']);
 assert.deepEqual(selectSceneOfferModels(main.sceneModelDefinitionIds,mixed)?.models.map(v=>v.id),['spider']);
 assert.equal(selectSceneOfferModels(undefined,mixed),mixed);
 assert.equal(selectSceneOfferModels([],mixed),null);
 assert.throws(()=>requireSceneOfferModels(main.sceneModelDefinitionIds,mixed,'portofino'),(error:any)=>error.getResponse().error.code==='SCENE_MODEL_NOT_ALLOWED');
 assert.doesNotThrow(()=>requireSceneOfferModels(main.sceneModelDefinitionIds,mixed,'spider'));
});
test('订单车型范围在目录分页计数前生效，且提供按有效主驾月费计算的预约参考',async()=>{
 const rows=[offer('outside',['portofino']),offer('inside',['portofino','spider'])],main=offer('main',['urus'],['spider']).snapshot;
 let photoReads=0;
 const tx:any={
  mainCarOfferVersion:{groupBy:async()=>rows.map(r=>({offerId:r.id,_max:{version:1}})),findMany:async({skip}:any)=>skip?[]:rows},
  productVersion:{findUnique:async()=>null},
  vehicle:{findMany:async()=>[{id:'car',modelDefinitionId:'portofino',modelDefinition:source('portofino'),vin:'TEST0000000000001',coverFileId:'outside-cover',status:'PUBLISHED',catalogPublished:true,virtualAcceptanceScopeId:null}]},
  storedFile:{findFirst:async()=>{photoReads++;return null;}},
  legalDocument:{findMany:async()=>[],findFirst:async()=>null},
 };
 const result=await listSceneCatalog(tx,{page:1,pageSize:1},{main,monthlyFeeAmount:1800000,serviceEndAt:new Date('2099-01-01')});
 assert.equal(result.total,1);
 assert.equal(result.items[0].id,'inside');
 assert.deepEqual(result.items[0].modelDefinitionIds,['spider']);
 assert.equal(result.items[0].coverImageUrl,null);
 assert.equal(photoReads,0);
 assert.deepEqual(result.items[0].bookingPricing,{serviceFeeFen:80000,dailyUpgradeFen:10000,insideTransportFen:0,outsideTransportPerKmFen:750});
 assert.deepEqual(sceneBookingPricing(2000000,1800000),{serviceFeeFen:80000,dailyUpgradeFen:0,insideTransportFen:0,outsideTransportPerKmFen:750});
});

test('签约附件列明允许换用车型，保留存量签约正文格式',()=>{
 const content='合成里程附件';
 const plan={
  usagePolicy:{...usageRules,documentId:'synthetic-mileage',documentVersion:1,content,hash:hash(content)},
  mainCarContractSource:{vehicle:{vin:'SYN00000000000001'},sceneContent:'场景规则'},
  startDate:'2026-12-08',commercialTerms:{},productSnapshot:{benefits:[]}
 };
 const rows=(allowed?:string[])=>mainCarDocumentTerms({...plan,mainCarSnapshot:offer('main',['urus'],allowed).snapshot}).sections[1].rows;
 assert.deepEqual(rows(['spider'])[0],{label:'允许换用车型',value:'合成超跑 GT 2025款'});
 assert.deepEqual(rows([])[0],{label:'允许换用车型',value:'仅主驾'});
 assert.deepEqual(rows(),[{label:'规则正文',value:'场景规则'}]);
});
