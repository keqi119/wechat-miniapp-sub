import {ensure} from '../common/errors';
import {canonicalHash} from '../customers/types';
import {monthlyMainCarDocumentType,monthlyMainCarPolicyVersion,segmentedMainCarTemplateType,currentSegmentedMainCarTemplateType,currentMonthlyMainCarDocumentType,currentSceneDocumentType} from './segmented-policy';
type ReviewDocument={title:string;sections:{heading:string;paragraphs:string[]}[]};
/** Builds import payloads only. Publication and customer signing remain separate reviewed commands. */
function buildDrafts(review:unknown,current:boolean){
 ensure(Array.isArray(review),400,'SEGMENTED_REVIEW_SOURCE','须提供完整已确认审阅稿');
 const records=review as [string,ReviewDocument][];
 const text=(prefix:string)=>{const entries=records.filter(([name])=>name.startsWith(prefix));ensure(entries.length===1,400,'SEGMENTED_REVIEW_SOURCE','审阅文书来源缺失或重复');const d=entries[0][1];ensure(d.title&&Array.isArray(d.sections)&&d.sections.length>0&&d.sections.every(s=>s.heading&&Array.isArray(s.paragraphs)&&s.paragraphs.every(p=>typeof p==='string'&&p.trim())),400,'SEGMENTED_REVIEW_SOURCE','审阅正文不完整');return[d.title,...d.sections.flatMap(s=>[s.heading,...s.paragraphs])].join('\n\n');};
 const main=text('01_'),scene=text('02_'),monthly=text('03_'),restoration=text('04_'),reservation=text('05_');
 const mainType=current?currentSegmentedMainCarTemplateType:segmentedMainCarTemplateType,monthlyType=current?currentMonthlyMainCarDocumentType:monthlyMainCarDocumentType,scenePolicyType=current?currentSceneDocumentType:'luxury-scene-policy-v1',sceneType=current?'ELECTRONIC_LUXURY_SEGMENTED_SCENE_V2':'ELECTRONIC_LUXURY_SEGMENTED_SCENE_V1';
 const sourceHash=canonicalHash(review),item=(type:string,title:string,content:string)=>({type,version:1,title,content});
 return{status:'DRAFT' as const,sourceHash,documents:[
  item(mainType,'豪车主驾分段订阅合同（三方）',JSON.stringify({schema:mainType,body:main+'\n\n'+reservation,requiredSigners:['CUSTOMER','OWNER','PLATFORM']})),
  item(monthlyType,'豪车月度里程核验与结算规则',JSON.stringify({schema:monthlyMainCarPolicyVersion,earlyReturnAllowance:'ACTUAL_DAYS_CEIL_KM',body:'本单每服务月包含 {{baseAllowanceKm}} 公里；本单超公里单价 {{excessPriceYuan}} 元/公里。\n\n'+monthly})),
  item(scenePolicyType,'豪车场景换用及主驾恢复保障规则（分段版）',scene+'\n\n'+restoration),
  item(sceneType,'豪车场景换用确认协议（分段版）',JSON.stringify({schema:sceneType,body:scene+'\n\n'+restoration,requiredSigners:['CUSTOMER','MAIN_OWNER','SCENE_OWNER','PLATFORM']}))
 ]};
}
export function segmentedTemplateDrafts(review:unknown){return buildDrafts(review,false);}
export function currentSegmentedTemplateDrafts(review:unknown){return buildDrafts(review,true);}
