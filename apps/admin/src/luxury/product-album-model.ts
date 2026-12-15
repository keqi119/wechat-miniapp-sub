export const slots=['cover','detail','away'] as const;
export type Slot=typeof slots[number];
export type Picture={fileId:string;credit:'AI'|'PHOTO'|'ILLUSTRATION'};
export const partOrder=['opening','detail','features','walk','away'] as const;
export type Part=typeof partOrder[number];
export const partTitle:Record<Part,string>={opening:'开篇',detail:'特写',features:'亮点',walk:'散步路线',away:'下一站'};
export type Album={
 layout?:Part[];
 headline:string;city:string;walk:string;walkNote:string;
 features:string[];sections:{heading:string;body:string}[];
 away:{city:string;walk:string;caption:string};photos:Record<Slot,Picture>;
};
export type DrawKey='PERFORMANCE'|'BUSINESS';
export const drawAlbumPath=(key:DrawKey)=>'/admin/luxury/blind-box/packages/'+key+'/album';
export type AlbumState={
 packageKey?:DrawKey;
 scopeKey:string;models:{id:string;brand:string;name:string;modelYear:number}[];revision:number;
 preset:{sources:Record<Slot,string>;content:Album}|null;
 draft:Album|null;published:Album|null;publishedAt:string|null;publishedRevision:number|null;
};
export const albumPath=(id:string)=>'/admin/luxury/product-versions/'+encodeURIComponent(id)+'/album';
export const slotName={cover:'首页封面',detail:'车型特写',away:'下一站'};
export const credits={AI:'AI 生成',PHOTO:'实拍',ILLUSTRATION:'效果图'};
export const isImage=(file:Pick<File,'type'|'size'>)=>['image/jpeg','image/png'].includes(file.type)&&file.size>0&&file.size<=5*1024*1024;

export function emptyAlbum():Album{
 const blank=():Picture=>({fileId:'',credit:'AI'});
 return {headline:'',city:'',walk:'',walkNote:'',features:['','',''],sections:[{heading:'',body:''},{heading:'',body:''}],
  away:{city:'',walk:'',caption:''},photos:{cover:blank(),detail:blank(),away:blank()}};
}
export function fromServer(state:AlbumState){
 return structuredClone(state.draft??state.published??state.preset?.content??emptyAlbum());
}
export const visibleParts=(value:Album):readonly Part[]=>value.layout??partOrder;
export const visiblePhotos=(value:Album)=>slots.filter(s=>s==='cover'||visibleParts(value).includes(s));
export function sameContent(a:Album|null,b:Album|null){
 if(!a||!b)return a===b;
 const values=(v:Album)=>[visibleParts(v),v.headline,v.city,v.walk,v.walkNote,v.away.caption,v.away.city,v.away.walk,...v.features,
  ...v.sections.flatMap(s=>[s.body,s.heading]),...slots.flatMap(s=>[v.photos[s].fileId,v.photos[s].credit])];
 return JSON.stringify(values(a))===JSON.stringify(values(b));
}
export function publicationBlocker(content:Album){
 const selected=visibleParts(content);
 if(new Set(selected).size!==selected.length||selected.some(p=>!partOrder.includes(p)))return '请核对栏目顺序';
 const ids=new Set();
 for(const slot of visiblePhotos(content)){
  const {fileId}=content.photos[slot];
  if(!fileId)return '请补充'+slotName[slot]+'图片';
  if(fileId==='PRESET')continue;
  if(ids.has(fileId))return '三处请使用不同的图片';
  ids.add(fileId);
 }
 const fields:[string,string][]=[['封面短句',content.headline],['所在城市',content.city]];
 for(const part of selected){
  if(part==='opening'||part==='detail'){
   const s=content.sections[part==='opening'?0:1];
   fields.push([partTitle[part]+'标题和正文',s.heading.trim()&&s.body]);
  }
  if(part==='features')fields.push(['亮点',content.features.find(f=>!f.trim())??content.features[0]]);
  if(part==='walk')fields.push(['散步路线',content.walk],['路线短文',content.walkNote]);
  if(part==='away')fields.push(['下一站城市',content.away.city],['下一站路线',content.away.walk],['下一站短文',content.away.caption]);
 }
 const empty=fields.find(([,value])=>!value.trim());
 return empty?'请补充'+empty[0]:'';
}
export function editPhoto(content:Album,slot:Slot,photo:Picture):Album{
 return {...content,photos:{...content.photos,[slot]:photo}};
}
export function photoSrc(state:AlbumState,slot:Slot,photo:Picture,sources:Record<string,string>,imageUrl:(id:string)=>string){
 if(photo.fileId==='PRESET')return state.preset?sources[state.preset.sources[slot]]||'':'';
 return /^[a-z0-9_-]{8,80}$/i.test(photo.fileId)?imageUrl(photo.fileId):'';
}
