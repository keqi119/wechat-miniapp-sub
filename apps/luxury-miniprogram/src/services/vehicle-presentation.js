const includedPhotos = require('./showroom-assets');
const brands={
 法拉利:['Ferrari'], 兰博基尼:['Lamborghini'], 劳斯莱斯:['Rolls-Royce'],
 宾利:['Bentley'], 奔驰:['梅赛德斯-奔驰','Mercedes-Benz']
};
// References match the 26 rows in 车型来源清单.csv. Do not infer a model from the product title.
const rows=[
 ['01','PORTOFINO','法拉利',2018,'Portofino',['Portorfino'],'portofino'],
 ['02','PORTOFINO','法拉利',2021,'Portofino',['Portorfino']],
 ['03','488','法拉利',2018,'488 GTB',['488','488 Gran Turismo Berlinetta']],
 ['04','488_SPIDER','法拉利',2019,'488 Spider'],
 ['05','F8','法拉利',2019,'F8 3.9T V8',['F8','F8 Tributo']],
 ['06','ROMA','法拉利',2019,'Roma'],
 ['07','URUS','兰博基尼',2018,'Urus',['Urus 4.0T V8'],'urus','urus-front.jpg'],
 ['08','URUS','兰博基尼',2021,'Urus',['Urus 4.0T V8']],
 ['09','URUS','兰博基尼',2022,'Urus',['Urus 4.0T V8']],
 ['10','HURACAN_EVO_RWD','兰博基尼',2020,'Huracán EVO RWD'],
 ['11','HURACAN_EVO_RWD_SPYDER','兰博基尼',2020,'Huracán EVO RWD Spyder'],
 ['12','STO','兰博基尼',2021,'Huracán STO',['STO']],
 ['13','GHOST','劳斯莱斯',2014,'古斯特6.6T 加长版'],
 ['14','GHOST','劳斯莱斯',2014,'古斯特6.6T 标轴'],
 ['15','GHOST','劳斯莱斯',2015,'古斯特6.6T 标轴'],
 ['16','GHOST','劳斯莱斯',2016,'古斯特6.6T 标轴'],
 ['17','GHOST','劳斯莱斯',2016,'古斯特6.6T 加长版'],
 ['18','CONTINENTAL_GT','宾利',2018,'欧陆 GT W12',['Continental GT W12']],
 ['19','CONTINENTAL_GT','宾利',2020,'欧陆 GT',['欧陆GT W12','Continental GT','Continental GT W12'],'bentley','bentley-front.jpg'],
 ['20','CONTINENTAL_GT','宾利',2022,'欧陆 GT V8',['欧陆 V8','Continental GT V8']],
 ['21','FLYING_SPUR','宾利',2020,'飞驰 W12',['Flying Spur W12']],
 ['22','FLYING_SPUR','宾利',2022,'飞驰 V8',['Flying Spur V8']],
 ['23','BENTAYGA','宾利',2021,'添越 V8',['添越','Bentayga V8']],
 ['24','BENTAYGA','宾利',2022,'添越 V8',['Bentayga V8']],
 ['25','G63','奔驰',2019,'Mercedes-AMG G 63',['G63','AMG G 63']],
 ['26','G63','奔驰',2022,'Mercedes-AMG G 63',['G63','AMG G 63']],
 // Same 2015 Ferrari reference photo as row 04, with a distinct 2018 mapping and approval.
 [null,'488_SPIDER','法拉利',2018,'488 Spider',[],'spider']
];
const normalize = value => String(value||'').toLowerCase().replace(/á/g,'a').replace(/[\s_-]+/g,'');
const library=rows.map(([ref,group,brand,year,name,aliases=[],legacy,front])=>({
 ref,group,brand,year,name,legacy,front,
 brands:[brand,...brands[brand]].map(normalize),names:[name,...aliases].map(normalize),
}));

function resolve(item, photos) {
 const key=item.ref?'model-'+item.ref:item.legacy;
 const image=name=>name&&photos.includes(name)?'/assets/showroom/'+name:null;
 const poster=image(key+'.webp')||image(item.legacy&&item.legacy+'.jpg');
 return {key,name:item.name,label:item.brand+' '+item.name,
  source:item.ref?'车型来源清单.csv #'+item.ref:'https://cdn.ferrari.com/cms/network/media/pdf/2015-Annual-Report.pdf',
  poster,stagePoster:image(item.legacy&&item.legacy+'-stage.jpg')||poster,frontPoster:poster&&image(item.front)};
}

function presentationFor(models, photos=includedPhotos) {
 let match=null;
 for (const model of models||[]) {
  const brand=normalize(model?.brand),name=normalize(model?.name);
  const item=library.find(row=>row.year===model?.modelYear && row.brands.includes(brand) &&
    row.names.some(alias=>alias===name || row.brands.some(prefix=>prefix+alias===name)));
  if (!item) continue;
  const view=resolve(item,photos);
  if (view.poster) return view;
  if (!match) match=view;
 }
 return match;
}

// The public package catalogue groups trims. A thumbnail illustrates a group, never a booked VIN.
function groupPresentation(key, years, photos=includedPhotos) {
 for (const row of library) {
  if (row.group===key && years.includes(row.year)) {
   const {poster}=resolve(row, photos);
   if (poster) return poster;
  }
 }
 return null;
}
const stories=require('./drive-stories');
function featureFor(models){
 if(!models?.length)return null;
 const key=presentationFor([models[0]])?.key;
 if(!stories[key] || !models.every(model=>presentationFor([model])?.key===key))return null;
 return stories[key];
}
module.exports={presentationFor,groupPresentation,featureFor};
