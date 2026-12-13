import assert from 'node:assert/strict';
import test from 'node:test';
import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import {albumKey, albumPreset, albumContent, validateImage, publicEdition} from '../src/luxury-maincar/album';

const mini=join(__dirname,'../../luxury-miniprogram/src');
const editions=require(join(mini,'services/drive-stories.js'));
const p={id:'f-2018',brand:'法拉利',name:'Portofino',modelYear:2018};
const newer={...p,id:'f-2021',modelYear:2021};
test('album identity is independent of sort, vehicles and pricing but never crosses model definitions or years',()=>{
 assert.equal(albumKey([p,newer]),albumKey([newer,p]));
 assert.notEqual(albumKey([p]),albumKey([newer]));
 assert.notEqual(albumKey([p]),albumKey([{...p,id:'another'}]));
 assert.notEqual(albumKey([p]),albumKey([{...p,modelYear:2019}]));
 assert.equal(albumPreset([newer]),null);
 assert.equal(albumPreset([p,newer]),null);
 assert.equal(albumPreset([{...p,name:'Portofino M'}]),null);
});
test('all four launch albums have the exact local release copy, 12 distinct pictures and AI provenance',()=>{
 const cars=[p,{...p,name:'488 Spider'},{...p,brand:'Lamborghini',name:'Urus 4.0T V8'},{...p,brand:'宾利',name:'欧陆GT',modelYear:2020}];
 const keys=['model-01','spider','model-07','model-19'];
 const pics=new Set<string>();
 for(const [i,car] of cars.entries()){
  const preset=albumPreset([car])!;
  const article=publicEdition(preset.content,[car],7);
  const {revision,credits,...story}=article;
  assert.deepEqual(story,editions[keys[i]]);
  assert.equal(revision,7);
  assert.deepEqual(credits,{cover:'AI',detail:'AI',away:'AI'});
  for(const src of [story.cover,story.detail,story.away.photo]){
   pics.add(src);
   assert.ok(readFileSync(join(mini,src)).length>2048);
  }
 }
 assert.equal(pics.size,12);
});
test('draft may be incomplete but publishing requires all three photos, text and valid provenance',()=>{
 const draft=structuredClone(albumPreset([p])!.content);
 assert.ok(albumContent(false).safeParse({...draft,headline:' '}).success);
 assert.ok(!albumContent(true).safeParse({...draft,headline:' '}).success);
 assert.ok(!albumContent(false).safeParse({...draft,monthlyFeeAmount:1}).success);
 assert.ok(!albumContent(false).safeParse({...draft,headline:'<img src=x>'}).success);
 draft.photos.cover.credit='PHOTO';
 assert.ok(!albumContent(false).safeParse(draft).success);
 draft.photos.cover.fileId='https://example.com/f.png';
 assert.ok(!albumContent(false).safeParse(draft).success);
 draft.photos.cover.fileId='';
 assert.ok(!albumContent(true).safeParse(draft).success);
 draft.photos.cover.fileId='cmasset0000000001';
 draft.photos.detail.fileId=draft.photos.cover.fileId;
 assert.ok(!albumContent(true).safeParse(draft).success);
});
test('uploads check actual format, end, image dimensions and maximum bytes',()=>{
 const jpeg=readFileSync(join(mini,'assets/drive/ridge.jpg'));
 assert.doesNotThrow(()=>validateImage(jpeg,'image/jpeg'));
 for(const invalid of [jpeg.subarray(0,-4),Buffer.concat([jpeg,Buffer.from('bad')]),Buffer.from([255,216,255,0,255,217]),Buffer.alloc(5242881),Buffer.from('<svg/>')])
  assert.throws(()=>validateImage(invalid,'image/jpeg'));
 assert.throws(()=>validateImage(jpeg,'image/png'));
 assert.throws(()=>validateImage(jpeg,'image/svg+xml'));
 assert.throws(()=>validateImage(Buffer.from([137,80,78,71,13,10,26,10]),'image/png'));
});
