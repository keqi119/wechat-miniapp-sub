import {hasMainCarBundle} from '../luxury-maincar/document-edition';
import {z} from 'zod';
import {hash} from '../common/data';
import {ensure} from '../common/errors';
import {isSegmentedMainCar,isCurrentLuxuryCommercialPolicy,mainCarScenePricingRule} from '../luxury-maincar/segmented-policy';
export const sceneTemplateType='ELECTRONIC_LUXURY_SCENE_V1';
export const segmentedSceneTemplateType='ELECTRONIC_LUXURY_SEGMENTED_SCENE_V1';
export const currentSegmentedSceneTemplateType='ELECTRONIC_LUXURY_SEGMENTED_SCENE_V2';
export const dailyRentSceneTemplateType='ELECTRONIC_LUXURY_SEGMENTED_SCENE_V3';
const templateTypes=[sceneTemplateType,segmentedSceneTemplateType,currentSegmentedSceneTemplateType,dailyRentSceneTemplateType] as const;
export const isSceneTemplateType=(type:unknown)=>templateTypes.some(value=>value===type);
export function sceneSigningKind(source?:any){
 if(mainCarScenePricingRule(source))return 'LUXURY_SEGMENTED_SCENE_V3' as const;
 if(isCurrentLuxuryCommercialPolicy(source))return 'LUXURY_SEGMENTED_SCENE_V2' as const;
 return source?.serviceScope==='SEGMENT'||isSegmentedMainCar(source)?'LUXURY_SEGMENTED_SCENE' as const:'LUXURY_SCENE' as const;
}
export const sceneTemplateFor=(source?:any)=>({LUXURY_SEGMENTED_SCENE_V3:dailyRentSceneTemplateType,LUXURY_SEGMENTED_SCENE_V2:currentSegmentedSceneTemplateType,LUXURY_SEGMENTED_SCENE:segmentedSceneTemplateType,LUXURY_SCENE:sceneTemplateType})[sceneSigningKind(source)];
export function sceneSigningScopeSupported(source:any,parties:unknown){
 return typeof source?.mainOwnerId==='string'&&!!source.mainOwnerId&&Array.isArray(source.candidates)
  &&source.candidates.some((c:any)=>c.role==='OUTBOUND')&&source.candidates.every((c:any)=>c.ownerId===source.mainOwnerId)
  &&Array.isArray(parties)&&parties.some((p:any)=>p.role==='OWNER'&&p.partyId===source.mainOwnerId);
}
const template=z.object({schema:z.enum(templateTypes),body:z.string().trim().min(1),requiredSigners:z.tuple([z.literal('CUSTOMER'),z.literal('MAIN_OWNER'),z.literal('SCENE_OWNER'),z.literal('PLATFORM')])}).strict();
export function validateSceneTemplateContent(content:string,expectedType:string=sceneTemplateType){
 let value:unknown;try{value=JSON.parse(content);}catch{}
 const parsed=template.safeParse(value);
 ensure(parsed.success&&isSceneTemplateType(expectedType)&&parsed.data.schema===expectedType,409,'SCENE_TEMPLATE_REQUIRED','场景正文须匹配已签主驾规则，并明确客户、各车出租方及平台');return parsed.data;
}
export async function readSceneTemplate(tx:any,source?:any,ref?:{id:string;version:number;contentHash:string}){
 const plan=source?.finalPlanSnapshot;
 const type=sceneTemplateFor(source),pinned=ref??plan?.mainCarContractSource?.documents?.M02;
 if(hasMainCarBundle(plan?.mainCarSnapshot?.documentRelease))ensure(pinned?.id,409,'SCENE_TEMPLATE_REQUIRED','缺少本单场景协议版本');
 const rows=await tx.legalDocument.findMany({where:pinned?{type,id:pinned.id,status:{in:['PUBLISHED','RETIRED']}}:{type,status:'PUBLISHED'},take:2}),doc=rows[0];
 if(pinned)ensure(doc?.id===pinned.id&&doc.version===pinned.version&&hash(doc.content)===pinned.contentHash,409,'SCENE_TEMPLATE_REQUIRED','场景协议与签约时冻结的版本不一致');
 ensure(rows.length===1&&doc.type===type&&doc.confirmedBy&&doc.confirmedAt&&doc.publishedAt>=doc.confirmedAt,409,'SCENE_TEMPLATE_REQUIRED','须有经核定发布的场景专用正文');
 const body=validateSceneTemplateContent(doc.content,type);
 return {documentId:doc.id,version:doc.version,contentHash:hash(doc.content),...body};
}
