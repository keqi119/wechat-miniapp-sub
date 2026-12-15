const {featureFor}=require('./vehicle-presentation');
const defaultChapters=['opening','detail','features','walk','away'];
const labels={AI:'AI 生成',PHOTO:'实拍',ILLUSTRATION:'效果图'};
const valid=(value,max)=>typeof value==='string'&&!!value.trim()&&value.length<=max&&!/[<>\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/.test(value);

// Project editorial fields only. A damaged story must not hide a valid offer or change its terms.
function publishedAlbum(raw,models,apiBase){
 return models?.length?readStory(raw,apiBase,featureFor(models)):null;
}
function publishedDrawAlbum(raw,apiBase){
 return readStory(raw,apiBase,null);
}
function readStory(raw,apiBase,local){
 if(!Number.isSafeInteger(raw?.revision)||raw.revision<1)return null;
 const {headline,city,walk,walkNote,sections,features,away,credits,layout=defaultChapters}=raw;
 if(!valid(headline,32)||!valid(city,28)||!Array.isArray(layout)||layout.length>defaultChapters.length||
    !layout.every(k=>defaultChapters.includes(k))||new Set(layout).size!==layout.length||
    !Array.isArray(sections)||sections.length!==2)return null;
 const show=k=>layout.includes(k);
 const chapters=[];
 for(const [n,part] of ['opening','detail'].entries()){
  const s=sections[n];
  if(show(part)&&(!valid(s?.heading,30)||!valid(s.body,240)))return null;
  chapters.push(show(part)?{heading:s.heading,body:s.body}:null);
 }
 if(show('walk')&&(!valid(walk,56)||!valid(walkNote,160))||
    show('away')&&(!valid(away?.city,28)||!valid(away.walk,56)||!valid(away.caption,160))||
    show('features')&&(!Array.isArray(features)||features.length!==3||!features.every(f=>valid(f,16))))return null;
 function resolve(slot,path,expected){
  const credit=credits?.[slot];
  if(!['PHOTO','AI','ILLUSTRATION'].includes(credit)||typeof path!=='string')return null;
  if(credit==='AI'&&expected&&path===expected)return expected;
  if(typeof apiBase!=='string'||!apiBase||!/^\/public\/luxury\/album-images\/[a-z0-9_-]{8,80}$/i.test(path)||path.trim()!==path)return null;
  return apiBase+'/api'+path;
 }
 const cover=resolve('cover',raw.cover,local?.cover);
 const detail=show('detail')?resolve('detail',raw.detail,local?.detail):'';
 const photo=show('away')?resolve('away',away.photo,local?.away?.photo):'';
 const photos=[cover,detail,photo].filter(v=>v!=='');
 if(!cover||photos.includes(null)||new Set(photos).size!==photos.length)return null;
 return {headline,city,layout,walk:show('walk')?walk:'',walkNote:show('walk')?walkNote:'',cover,detail,
  features:show('features')?features:[],revision:raw.revision,sections:chapters,
  away:photo?{city:away.city,walk:away.walk,caption:away.caption,photo}:null,
  credits:{cover:labels[credits.cover],detail:detail?labels[credits.detail]:'',away:photo?labels[credits.away]:''}};
}
module.exports={publishedAlbum,publishedDrawAlbum,defaultChapters};
