import assert from 'node:assert/strict';
import {legalContentHash} from '../src/operations/legal-template';
import {blindBoxDocumentTypes} from '../src/luxury-blindbox/package-policy';
import {command,JourneyHarness} from './seven-module-journey-fixtures';
import {blindBoxR4Texts} from '../src/luxury-blindbox/r4-documents';
import {drawFlexDocumentTypes} from '../src/luxury-blindbox/package-documents';
import {blindBoxR5Texts} from '../src/luxury-blindbox/draw-release';
import {flexRule} from '../src/luxury-blindbox/flex-policy';
import {luxuryDrawApplicationType} from '../src/luxury-maincar/application-notices';

export async function publishDrawDocuments(h:JourneyHarness,now:Date,documentIds:string[],r4:boolean,flex?:3|6|12){
 let notice=h.docs['luxury-application'];
 if(flex){
  const type=luxuryDrawApplicationType;
  const last=await h.db.legalDocument.aggregate({where:{type},_max:{version:true}});
  const {title,content}=blindBoxR5Texts.notice;
  const doc=await h.db.legalDocument.create({data:{type,title,content,version:(last._max.version??0)+1,
   status:'PUBLISHED',confirmedBy:h.reviewer.id,confirmedAt:now,publishedAt:now}});
  notice={...notice,id:doc.id,version:doc.version};
  documentIds.push(doc.id);
 }
 const texts=flex?blindBoxR5Texts:blindBoxR4Texts;
 const documents=Object.fromEntries(await Promise.all(Object.entries(flex?drawFlexDocumentTypes:blindBoxDocumentTypes).map(async([role,type])=>{
  const max=await h.db.legalDocument.aggregate({where:{type},_max:{version:true}});
  const document=await h.db.legalDocument.create({data:{
   type,version:(max._max.version??0)+1,title:r4?texts[role as keyof typeof blindBoxR4Texts].title:'合成盲盒订阅文书',
   content:r4?texts[role as keyof typeof blindBoxR4Texts].content:'仅供本地测试的盲盒文书。',
   status:'PUBLISHED',confirmedBy:h.reviewer.id,confirmedAt:now,publishedAt:now,
  }});
  documentIds.push(document.id);
  return [role,{id:document.id,type,version:document.version,contentHash:legalContentHash(document)}];
 })));
 return {notice,documents};
}

export async function publishPerformance(h:JourneyHarness,modelId:string,documents:Record<string,{id:string}>,created:(id:string)=>void,year=2024){
 const root='/admin/luxury/blind-box/packages/PERFORMANCE';
 const prior=await h.db.luxuryBlindBoxPackageVersion.findFirst({where:{packageKey:'PERFORMANCE'},orderBy:{version:'desc'}});
 assert.ok(!prior||prior.status==='RETIRED');
 const draft=await h.post(root+'/versions',{...command(prior?.revision??0),baseVersionId:prior?.id??null,ruleVersionId:flexRule});
 created(draft.id);
 const path=root+'/versions/'+draft.id;
 const configuration={...draft.configuration,name:'合成性能超跑',poolMappings:[],designatedModelIds:[],
  poolRows:[{modelId,year,random:true,designated:true}],
  documents:Object.fromEntries(Object.entries(documents).map(([role,d])=>[role,d.id]))};
 const updated=await h.post(path+'/edit',{...command(draft.revision),configuration});
 const view=await h.get(root);
 assert.deepEqual(view.pool.rows,configuration.poolRows);
 assert.deepEqual(view.publishChecks.blockers,[]);
 const release=command(updated.revision);
 await h.reject(path+'/publish',release,h.finance,'FORBIDDEN');
 const published=await h.post(path+'/publish',release);
 assert.deepEqual(await h.post(path+'/publish',release),published);
 assert.equal(published.status,'PUBLISHED');
 return h.db.luxuryBlindBoxPackageVersion.findUniqueOrThrow({where:{id:draft.id}});
}
