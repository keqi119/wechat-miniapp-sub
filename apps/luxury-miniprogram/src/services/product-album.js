const {featureFor}=require('./vehicle-presentation');
const labels={AI:'AI 生成',PHOTO:'实拍',ILLUSTRATION:'效果图'};
const valid=(value,max)=>typeof value==='string'&&!!value.trim()&&value.length<=max&&!/[<>\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/.test(value);

// Project editorial fields only. A damaged story must not hide a valid offer or change its terms.
function publishedAlbum(raw,models,apiBase){
 if(!Number.isSafeInteger(raw?.revision)||raw.revision<1||!models?.length)return null;
 const {headline,city,walk,walkNote,sections,features,away,credits}=raw;
 if(!valid(headline,32)||!valid(city,28)||!valid(walk,56)||!valid(walkNote,160)||
    !valid(away?.city,28)||!valid(away.walk,56)||!valid(away.caption,160)||
    !Array.isArray(sections)||sections.length!==2||!sections.every(s=>valid(s?.heading,30)&&valid(s.body,240))||
    !Array.isArray(features)||features.length!==3||!features.every(f=>valid(f,16)))return null;
 const local=featureFor(models);
 function resolve(slot,path,expected){
  const credit=credits?.[slot];
  if(!['PHOTO','AI','ILLUSTRATION'].includes(credit)||typeof path!=='string')return null;
  if(credit==='AI'&&expected&&path===expected)return expected;
  if(typeof apiBase!=='string'||!apiBase||!/^\/public\/luxury\/album-images\/[a-z0-9_-]{8,80}$/i.test(path)||path.trim()!==path)return null;
  return apiBase+'/api'+path;
 }
 const cover=resolve('cover',raw.cover,local?.cover),detail=resolve('detail',raw.detail,local?.detail);
 const photo=resolve('away',away.photo,local?.away?.photo);
 if(!cover||!detail||!photo||new Set([cover,detail,photo]).size!==3)return null;
 return {headline,city,walk,walkNote,cover,detail,features,revision:raw.revision,
  sections:sections.map(({heading,body})=>({heading,body})),away:{city:away.city,walk:away.walk,caption:away.caption,photo},
  credits:{cover:labels[credits.cover],detail:labels[credits.detail],away:labels[credits.away]}};
}
module.exports={publishedAlbum};
