const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const {presentationFor, groupPresentation} = require('../src/services/vehicle-presentation');
const {showroomSlides} = require('../src/services/showroom');
const files = Array.from({length:26}, (_,i) => 'model-' + String(i+1).padStart(2,'0') + '.webp');

test('按品牌、型号、年款及轴距匹配；2018 Spider 不借用 2019 图片', () => {
  const pick=(brand,name,modelYear)=>presentationFor([{brand,name,modelYear}],files)?.poster;
  assert.match(pick('法拉利','Portorfino',2018),/model-01.webp$/);
  assert.match(pick('Ferrari','488 Gran Turismo Berlinetta',2018),/model-03.webp$/);
  assert.match(pick('法拉利','488 Spider',2019),/model-04.webp$/);
  assert.equal(pick('法拉利','488 Spider',2018),null);
  assert.match(presentationFor([{brand:'法拉利',name:'488 Spider',modelYear:2018}],['spider.webp',...files]).poster,/\/spider.webp$/);
  assert.match(pick('兰博基尼','Huracan EVO RWD Spyder',2020),/model-11.webp$/);
  assert.match(pick('劳斯莱斯','古斯特6.6T 标轴',2014),/model-14.webp$/);
  assert.match(pick('劳斯莱斯','古斯特6.6T 加长版',2014),/model-13.webp$/);
  assert.match(pick('宾利','欧陆GT',2020),/model-19.webp$/);
  assert.match(pick('Mercedes-Benz','G 63',2022),/model-26.webp$/);
  for (const [brand,name,year] of [['兰博基尼','Urus S',2018],['宾利','欧陆GT V8',2020],['法拉利','F8 Spider',2019],['奔驰','G63',2020]]) {
    assert.equal(pick(brand,name,year),undefined);
  }
  assert.equal(groupPresentation('488_SPIDER',[2018],files),null);
  assert.match(groupPresentation('488_SPIDER',[2019],files),/model-04.webp$/);
  assert.equal(groupPresentation('URUS',[2023],files),null);
});

test('官图仅按明确授权的文件及摘要进入生产包，验收图索引完整', () => {
  const {selectMedia} = require('../scripts/showroom-media.cjs');
  const readFixture=file=>Buffer.from(path.basename(file));
  const all = selectMedia(true,{},readFixture);
  const file = files[0];
  assert.deepEqual(files.filter(f=>!all[f]),[]);
  assert.deepEqual(selectMedia(false,{}),{});
  assert.throws(()=>selectMedia(false,{[file]:{sha256:all[file]}},readFixture));
  assert.throws(()=>selectMedia(false,{[file]:{sha256:'e'.repeat(64),evidence:'test'}},readFixture));
  assert.deepEqual(selectMedia(false,{[file]:{sha256:all[file],evidence:'test'}},readFixture),{[file]:all[file]});
});

test('展厅使用本车型服务端已核验封面兜底；换车后忽略上一条加载失败',()=>{
  const first='https://api.evsub.ndacar.com/api/public/media/first';
  const next='https://api.evsub.ndacar.com/api/public/media/next';
  const row={id:'A',models:[{brand:'兰博基尼',name:'Urus',modelYear:2018}],coverImageUrl:first};
  assert.equal(showroomSlides([row],[])[0].fallback,first);
  let component;
  vm.runInNewContext(fs.readFileSync(path.join(__dirname,'../src/components/vehicle-stage/index.js'),'utf8'),{
    Component(value){component=value;},require:()=>({presentationFor})});
  const instance={data:{...component.data},setData(values){Object.assign(this.data,values);}};
  const load=url=>component.observers['models,fallback'].call(instance,row.models,url);
  const fail=src=>component.methods.failed.call(instance,{currentTarget:{dataset:{src}}});
  load(first);assert.equal(instance.data.reference,first);
  load(next);fail(first);assert.equal(instance.data.reference,next);
  fail(next);assert.equal(instance.data.reference,'');
  load('https://example.org/api/public/media/photo');assert.equal(instance.data.reference,'');
});
