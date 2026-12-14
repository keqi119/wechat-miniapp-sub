const {presentationFor,featureFor}=require('./vehicle-presentation');
const drawPoster='/assets/drive/mystery.jpg';
const clean=value=>String(value||'').trim();
function showroomSlides(rows,packages){
 const groups=new Map(),seen=new Set(),editions=new Map();
 // A merged price card can use an album only when every offer represents the same model definitions and release.
 function match(slide,row){
  const models=row.models||[];
  const album=row.album;
  const scope=album&&models.length&&models.every(m=>m.id&&m.brand===slide.brand&&(presentationFor([m])?.name||clean(m.name))===slide.name)?
   JSON.stringify([models.map(m=>m.id).sort(),album.revision]):null;
  if(!editions.has(slide))editions.set(slide,scope?{scope,album}:null);
  else if(editions.get(slide)?.scope!==scope)editions.set(slide,null);
 }
 for(const row of rows){
  if(!row?.id||seen.has(row.id))continue;
  seen.add(row.id);
  const represented=new Set();
  const range=row.hasPriceRange??!!row.termMonthlyFees;
  const priceFen=row.lowestFeeFen??row.termMonthlyFees?.[12]??row.monthlyFeeAmount;
  const price=row.lowestMonthlyFeeText||row.monthlyFeeText;
  for(const model of row.models?.length?row.models:[null]){
   const brand=clean(model?.brand),name=model ? presentationFor([model])?.name || clean(model.name) : '';
   const key=brand.toLowerCase()+'|'+(name.toLowerCase()||row.id);
   let slide=groups.get(key);
   if(!slide){
    slide={key,kind:'maincar',brand,name:name||row.title,models:[],offers:[],yearMin:row.yearMin,yearMax:row.yearMax,
     priceFen,price,hasPriceRange:range};
    groups.set(key,slide);
   }
   if(model&&!slide.models.some(v=>v.modelYear===model.modelYear))slide.models.push(model);
   // A multi-model offer's cover cannot safely stand in for every model in that offer.
   if(!slide.fallback && row.coverImageUrl && row.models?.every(m=>m.brand===model.brand && m.name===model.name)){
    slide.fallback=row.coverImageUrl;
   }
   if(represented.has(key))continue;
   represented.add(key);
   match(slide,row);
   slide.offers.push({id:row.id,title:row.title,price,...(range?{starting:true}:{}),canApply:row.canApply});
   slide.yearMin=Math.min(slide.yearMin,row.yearMin);
   slide.yearMax=Math.max(slide.yearMax,row.yearMax);
   if(range||priceFen!==slide.priceFen)slide.hasPriceRange=true;
   if(priceFen<slide.priceFen){slide.priceFen=priceFen;slide.price=price;}
  }
 }
 const slides=Array.from(groups.values()).map(slide=>({...slide,feature:editions.get(slide)?.album||featureFor(slide.models),years:slide.yearMin===slide.yearMax?String(slide.yearMin):slide.yearMin+'–'+slide.yearMax}));
 slides.push({key:'draw',kind:'draw',name:'随机抽卡',packageCount:packages.length,poster:drawPoster});
 return slides.map((slide,i)=>({...slide,...(slide.feature?{art:slide.feature.cover}:{}),position:String(i+1).padStart(2,'0')}));
}
module.exports={showroomSlides,drawPoster};
