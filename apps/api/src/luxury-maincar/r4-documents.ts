import {hasMainCarBundle,type MainCarEdition} from './document-edition';
import type {Prisma} from '@prisma/client';
import {hash} from '../common/data';
import {ensure} from '../common/errors';
import {dailyRentMainCarTemplateType,dailyRentSceneDocumentType,monthlyMainCarPolicyVersion} from './segmented-policy';
import {dailyRentSceneTemplateType} from '../luxury-scenarios/scene-template';
import {fillR4Form,signedFormFields,type MainCarForm} from './r4-form';
import type {ArchiveParty} from '../offline-documents/parties';
import {privateRelease,releaseReader} from '../common/private-release';
const original=privateRelease(['M01','M02','M03','M04','M05','M06'] as const,
 '0c8f7e440abbf7e09382212540f4a95b651ba55955ddb8ed73cc868d8a750547',releaseReader(__dirname));

const monthly=privateRelease(['M01','M02','M03','M04','M05','M06'] as const,
 '41668906864ae43dca529de65f1a89d70a5708622e643621165ab7af3e657a4a',releaseReader(__dirname,'r7-texts.json'),'R7');
const direct=privateRelease(['M01','M02','M03','M04','M05','M06'] as const,
 '469a35343c13ab3abc4ceb375ac7f747cd39b5250b0197c570e03671340b582d',releaseReader(__dirname,'r8-texts.json'),'R8');
export const r4MileageType='usage-policy-luxury-maincar-monthly-v3';
export const r4SegmentType='luxury-maincar-segment-r4';
export const r4ConfirmationType='luxury-maincar-confirmation-r4';
export type R4Code=keyof typeof original;
const types={M01:dailyRentMainCarTemplateType,M02:dailyRentSceneTemplateType,M03:r4MileageType,M04:dailyRentSceneDocumentType,M05:r4SegmentType,M06:r4ConfirmationType};
function edition(texts:typeof original){
 function document(code:R4Code,type:string,content=texts[code].content){
  const {title,docxSha256}=texts[code];
  return {code,type,title,docxSha256,content};
 }
 function documents(){return {
  M01:document('M01',dailyRentMainCarTemplateType,JSON.stringify({
   schema:dailyRentMainCarTemplateType,body:texts.M01.content,requiredSigners:['CUSTOMER','OWNER','PLATFORM']
  })),
  M02:document('M02',dailyRentSceneTemplateType,JSON.stringify({
   schema:dailyRentSceneTemplateType,body:texts.M02.content,requiredSigners:['CUSTOMER','MAIN_OWNER','SCENE_OWNER','PLATFORM']
  })),
  M03:document('M03',r4MileageType,JSON.stringify({
   schema:monthlyMainCarPolicyVersion,earlyReturnAllowance:'ACTUAL_DAYS_CEIL_KM',
   body:'本单每服务月包含 {{baseAllowanceKm}} 公里；本单超公里单价 {{excessPriceYuan}} 元/公里。\n\n'+texts.M03.content
  })),
  M04:document('M04',dailyRentSceneDocumentType),
  M05:document('M05',r4SegmentType),
  M06:document('M06',r4ConfirmationType)
 };}
 let cache:ReturnType<typeof documents>|undefined;
 const byCode=(code:R4Code)=>(cache??=documents())[code];
 return Object.freeze({
  get M01(){return byCode('M01');},get M02(){return byCode('M02');},get M03(){return byCode('M03');},
  get M04(){return byCode('M04');},get M05(){return byCode('M05');},get M06(){return byCode('M06');}
 });
}
export const mainCarR4Documents=edition(original);
export const mainCarR7Documents=edition(monthly);
export const mainCarR8Documents=edition(direct);
function sourceFor(release:MainCarEdition|undefined){
 return release==='R8'?direct:release==='R7'?monthly:original;
}
export function mainCarDocuments(release:MainCarEdition){
 ensure(hasMainCarBundle(release),409,'MAINCAR_SNAPSHOT_INVALID','主驾文书版本不正确');
 return release==='R8'?mainCarR8Documents:release==='R7'?mainCarR7Documents:mainCarR4Documents;
}
export function reviewedMainCarDocument(type:string,release:MainCarEdition='R4'){
 const key=(Object.keys(types) as R4Code[]).find(code=>types[code]===type);
 return key?mainCarDocuments(release)[key]:undefined;
}
type Template={type:string;content:string};
function documentEdition(doc:Template|undefined,code:R4Code):MainCarEdition|undefined{
 if(!doc||doc.type!==types[code])return;
 if(doc.content===mainCarR4Documents[code].content)return 'R4';
 if(doc.content===mainCarR7Documents[code].content)return 'R7';
 if(doc.content===mainCarR8Documents[code].content)return 'R8';
}
export function isR4Document(doc:Template|undefined,code:R4Code){
 return documentEdition(doc,code)==='R4';
}
// R7 and R8 intentionally share M02, M03 and M04. A new offer follows the
// published M01. Rebuilding an existing snapshot uses only its own edition.
export function reviewedPolicyRelease(mileage:Template|undefined,scene:Template|undefined,primary?:Template|MainCarEdition){
 const release=hasMainCarBundle(primary)?primary:primary?documentEdition(primary,'M01'):documentEdition(mileage,'M03');
 const expected=release&&mainCarDocuments(release);
 ensure(release&&expected&&mileage?.type===expected.M03.type&&mileage.content===expected.M03.content&&
  scene?.type===expected.M04.type&&scene.content===expected.M04.content,409,'MAINCAR_R4_CHANGED','请核对同一版本的主合同、里程与场景规则');
 return release;
}

type Ref={id:string;version:number;contentHash:string;docxSha256:string};
export type R4Bundle=Record<R4Code,Ref>;
export async function readR4Bundle(tx:Prisma.TransactionClient,frozen?:R4Bundle){
 return readMainCarBundle(tx,'R4',frozen);
}
export async function readMainCarBundle(tx:Prisma.TransactionClient,release:MainCarEdition,frozen?:R4Bundle){
 const sources=Object.values(mainCarDocuments(release));
 const docs=await tx.legalDocument.findMany({where:frozen
  ?{id:{in:Object.values(frozen).map(d=>d.id)}}
  :{type:{in:sources.map(s=>s.type)},status:'PUBLISHED'}});
 const refs={} as R4Bundle;
 for(const source of sources){
  const rows=docs.filter(d=>d.type===source.type),doc=rows[0];
  ensure(rows.length===1&&doc.confirmedBy?.trim()&&doc.confirmedAt&&doc.publishedAt&&doc.publishedAt>=doc.confirmedAt&&
   (doc.status==='PUBLISHED'||(!!frozen&&doc.status==='RETIRED')),409,'MAINCAR_R4_REQUIRED',source.code+' '+source.title+' 未启用或存在重复有效版本');
  const pinned=frozen?.[source.code],contentHash=hash(doc.content);
  ensure(doc.content===source.content&&doc.title===source.title&&(!frozen||pinned?.id===doc.id&&pinned.version===doc.version&&
    pinned.contentHash===contentHash&&pinned.docxSha256===source.docxSha256),409,'MAINCAR_R4_CHANGED',source.code+' 与已核定的主驾 '+release+' 版本不一致');
  refs[source.code]={id:doc.id,version:doc.version,contentHash,docxSha256:source.docxSha256};
 }
 return refs;
}

export function renderR4Terms(template:Template,body:string,number:string,depositFen:number){
 const main=documentEdition(template,'M01'),scene=documentEdition(template,'M02');
 if(!main&&!scene)return body;
 const texts=sourceFor(main??scene);
 ensure(Number.isSafeInteger(depositFen)&&depositFen>0&&number?.trim()&&!/[\r\n]/.test(number),
  409,'MAINCAR_R4_FACTS','缺少签约保证金金额或正式编号');
 const amount=(depositFen/100).toFixed(2);
 const terms=main?texts.M01.content+'\n\n'+texts.M05.content:texts.M02.content;
 return terms.replaceAll('【金额】',amount).replace('关联合同编号：________________',()=> '关联合同编号：'+number);
}

export function mainCarSigningBody(template:Template,body:string,number:string,depositFen:number,parties:ArchiveParty[],form?:MainCarForm,otherScene=false){
 const main=documentEdition(template,'M01'),scene=documentEdition(template,'M02');
 if(!main&&!scene)return body;
 const texts=sourceFor(main??scene);
 if(scene&&otherScene&&!form){
  // Replacement and amendments have their own signed facts, not a new customer-paid swap.
  return renderR4Terms(template,body,number,depositFen).split('\n附件：主驾场景换用确认单')[0];
 }
 ensure(form&&form.kind===(main?'SUBSCRIPTION':'SCENE')&&(main||form.primaryNumber&&form.scenarioId),409,'MAINCAR_R4_FACTS','缺少本次签署的交易确认单');
 const fields=signedFormFields(form,number,parties);
 const terms=renderR4Terms(template,body,form.primaryNumber??number,depositFen);
 if(main){
  const sheet=texts.M06.content.split('\n二、用车段启用及暂停确认单')[0].replaceAll('【金额】',(depositFen/100).toFixed(2));
  return terms+'\n\n'+fillR4Form(sheet,fields);
 }
 return fillR4Form(terms.replace('本次场景单编号：________________',()=> '本次场景单编号：'+form.scenarioId)
  .replace('生效条件及时间：________________','生效条件及时间：依本协议约定，以各方实际签署存证为准'),fields);
}
