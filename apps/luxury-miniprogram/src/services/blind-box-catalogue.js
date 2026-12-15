const {publishedDrawAlbum}=require('./product-album');
const term=require('./draw-term');
const {sceneTransport}=require('./maincar');
const {sha256}=require('./blind-box-requests');
const {groupPresentation}=require('./vehicle-presentation');

const keys=['PERFORMANCE','BUSINESS'];
const stories=require('./drive-stories');
// Curated images describe a model in this release only. No inventory or pricing is inferred.
const packageFeatures={
  PERFORMANCE:{group:'PORTOFINO',year:2018,feature:stories['model-01'].away},
  BUSINESS:{group:'CONTINENTAL_GT',year:2020,feature:stories['model-19'].away}
};
const text=value=>typeof value==='string'&&!!value.trim();
const positive=value=>Number.isSafeInteger(value)&&value>0;
const year=value=>Number.isInteger(value)&&value>=1900&&value<=2100;
const money=fen=>'¥'+(fen/100).toLocaleString('en-US',{minimumFractionDigits:2,maximumFractionDigits:2});

function check(value){
  if(!value)throw Object.assign(Error('盲盒订阅资料暂时无法核对，请重新读取。'),{code:'BLIND_BOX_RESPONSE_INVALID'});
}
function unavailable(){
  return Object.assign(Error('该盲盒订阅版本暂不可查看。'),{code:'BLIND_BOX_NOT_FOUND'});
}

function packageView(row,apiBase){
  check(row&&text(row.id)&&keys.includes(row.key)&&text(row.name)&&positive(row.version)&&
    [row.monthlyFen,row.depositFen,row.minimumRentFen,row.validityMonths,row.minimumMonths,
      row.minimumSegmentMonths,row.kilometersPerMonth,row.excessMileageFen].every(positive)&&
    row.depositFen===row.monthlyFen*2&&row.minimumRentFen===row.monthlyFen*row.minimumMonths&&
    row.validityMonths>=row.minimumMonths&&row.minimumMonths>=row.minimumSegmentMonths&&
    Array.isArray(row.models)&&row.models.length>0);
  const modelKeys=new Set();
  const models=row.models.map(model=>{
    check(model&&text(model.key)&&!modelKeys.has(model.key)&&text(model.label)&&typeof model.scarce==='boolean'&&
      Array.isArray(model.years)&&model.years.length>0&&model.years.every(year)&&new Set(model.years).size===model.years.length);
    modelKeys.add(model.key);
    return {key:model.key,label:model.label,scarce:model.scarce,yearsText:[...model.years].sort((a,b)=>a-b).join('、')+' 款',
      poster:groupPresentation(model.key,model.years)};
  });
  const flex=row.ruleVersionId===term.rule;
  if(flex)check(row.minimumMonths===3&&Array.isArray(row.tiers)&&row.tiers.length===3&&
    term.months.every((n,i)=>term.validTier(row.tiers[i],n)));
  const pool=flex&&row.randomYearCount!==undefined;
  if(pool)check(row.randomYearCount===row.models.reduce((n,m)=>n+m.years.length,0)&&
    Array.isArray(row.designatedModels)&&row.designatedModels.every(v=>v&&year(v.year)&&text(v.label)));
  const art=packageFeatures[row.key];
  const album=publishedDrawAlbum(row.album,apiBase);
  const editorial=album?{city:album.city,photo:album.cover,credit:album.credits.cover}:row.models.some(model=>model.key===art.group&&model.years.includes(art.year))?art.feature:null;
  return {
    ...(flex?{flex,ruleVersionId:term.rule,tiers:term.months,firstText:money(row.monthlyFen+row.depositFen)}:{}),
    ...(pool?{randomYearCount:row.randomYearCount,designatedModels:row.designatedModels.map(v=>v.label+' '+v.year+' 款')}:{}),
    ...(album?{album}:{}),editorial,id:row.id,key:row.key,name:row.name,version:row.version,
    monthlyFeeText:money(row.monthlyFen),depositText:money(row.depositFen),minimumRentText:money(row.minimumRentFen),
    validityMonths:row.validityMonths,minimumMonths:row.minimumMonths,minimumSegmentMonths:row.minimumSegmentMonths,
    kilometersPerMonth:row.kilometersPerMonth,excessText:money(row.excessMileageFen),models,
    canApply:row.canApply===true&&sha256(row.packageHash),
    hasRotationRule:flex||row.ruleVersionId==='BLIND_BOX_R4',
    packageHash:sha256(row.packageHash)?row.packageHash:null,
  };
}

function createBlindBoxCatalogueApi(config,request,platform){
  const transport=sceneTransport(config,request,platform,':blind-box-catalogue');
  async function getBlindBoxPackages(){
    const raw=await transport.call('GET','/public/luxury/blind-box/packages',undefined,false);
    check(Array.isArray(raw?.items)&&raw.items.length<=keys.length);
    const items=raw.items.map(row=>packageView(row,config.apiBase));
    check(new Set(items.map(item=>item.key)).size===items.length&&new Set(items.map(item=>item.id)).size===items.length);
    return {items};
  }
  async function getBlindBoxPackage(id){
    if(!text(id)||id.length>128)throw unavailable();
    const {items}=await getBlindBoxPackages();
    const entry=items.find(item=>item.id===id);
    if(!entry)throw unavailable();
    return entry;
  }
  return {getBlindBoxPackages,getBlindBoxPackage};
}

module.exports={createBlindBoxCatalogueApi};
