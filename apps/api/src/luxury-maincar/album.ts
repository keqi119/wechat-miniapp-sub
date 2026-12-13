import {z} from 'zod';
import {hash} from '../common/data';
import {ensure} from '../common/errors';
import type {ModelSource} from './policy';
import {catalogName} from './catalog-name';
import presets from './album-presets.json';

export {validateImage} from './album-image';
export const slots=['cover','detail','away'] as const;
export const fileId=z.string().regex(/^[a-zA-Z0-9_-]{8,80}$/);
export function albumKey(models:ModelSource[]){
 return hash(models.map(model=>({id:model.id,brand:model.brand,name:catalogName(model),modelYear:model.modelYear}))
  .sort((a,b)=>a.id<b.id?-1:a.id===b.id?0:1));
}

const normalize=(s:string)=>s.toLowerCase().replace(/[\s_-]+/g,'');
const builtins:[keyof typeof presets,number,string[],string[]][]=[
 ['model-01',2018,['法拉利','Ferrari'],['Portofino','Portorfino']],
 ['spider',2018,['法拉利','Ferrari'],['488 Spider']],
 ['model-07',2018,['兰博基尼','Lamborghini'],['Urus','Urus 4.0T V8']],
 ['model-19',2020,['宾利','Bentley'],['欧陆GT','欧陆 GT W12','Continental GT','Continental GT W12']],
];
export function albumContent(publishing:boolean){
 const plain=(max:number)=>z.string().trim().min(publishing?1:0).max(max).regex(/^[^<>\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]*$/u);
 const picture=z.strictObject({
  fileId:z.union([fileId,z.literal('PRESET'),z.literal('')]),
  credit:z.enum(['AI','PHOTO','ILLUSTRATION']),
 }).refine(p=>(p.fileId!=='PRESET'||p.credit==='AI')&&(!publishing||p.fileId!==''));
 const section=z.strictObject({heading:plain(30),body:plain(240)});
 return z.strictObject({
  headline:plain(32),city:plain(28),walk:plain(56),walkNote:plain(160),
  sections:z.tuple([section,section]),features:z.tuple([plain(16),plain(16),plain(16)]),
  away:z.strictObject({city:plain(28),walk:plain(56),caption:plain(160)}),
  photos:z.strictObject({cover:picture,detail:picture,away:picture}),
 }).refine(value=>{
  const ids=imageIds(value);
  return !publishing||new Set(ids).size===ids.length;
 },'封面、正文和下一站请分别使用不同的图片');
}
export type AlbumContent=z.infer<ReturnType<typeof albumContent>>;
export function imageIds(value:{photos:Record<typeof slots[number],{fileId:string}>}){
 return slots.map(k=>value.photos[k].fileId).filter(id=>id&&id!=='PRESET');
}
export function albumPreset(models:ModelSource[]){
 if(!models.length)return null;
 const entry=builtins.find(([,year,brands,names])=>models.every(model=>
  model.modelYear===year&&brands.map(normalize).includes(normalize(model.brand))&&
  names.map(normalize).some(name=>name===normalize(model.name)||brands.some(b=>normalize(b)+name===normalize(model.name)))));
 if(!entry)return null;
 const {cover,detail,away:{photo,...away},...story}=presets[entry[0]];
 const ai={fileId:'PRESET',credit:'AI'};
 return {sources:{cover,detail,away:photo},content:albumContent(true).parse({...story,away,photos:{cover:ai,detail:ai,away:ai}})};
}
export function publicEdition(content:AlbumContent,models:ModelSource[],revision:number){
 const {photos,away,...story}=content;
 const preset=albumPreset(models);
 const source=(slot:typeof slots[number])=>{
  const id=photos[slot].fileId;
  if(id==='PRESET'){
   ensure(preset,400,'ALBUM_PRESET_UNAVAILABLE','当前车型和年款没有对应的本地配图');
   return preset.sources[slot];
  }
  return '/public/luxury/album-images/'+fileId.parse(id);
 };
 return {...story,cover:source('cover'),detail:source('detail'),away:{...away,photo:source('away')},
  credits:{cover:photos.cover.credit,detail:photos.detail.credit,away:photos.away.credit},revision};
}
