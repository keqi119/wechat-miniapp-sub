import test from 'node:test';
import assert from 'node:assert/strict';
import {emptyAlbum,fromServer,publicationBlocker,albumPath,photoSrc,sameContent,isImage,editPhoto} from './product-album-model.ts';
import type {AlbumState} from './product-album-model.ts';

const local={...emptyAlbum(),headline:'城市夜游',city:'上海',walk:'田子坊',walkNote:'走进弄堂',features:['动力','车顶','座椅'],
 sections:[{heading:'早晨',body:'梧桐'},{heading:'傍晚',body:'灯光'}],away:{city:'南京',walk:'秦淮河',caption:'穿过小巷'},
 photos:{cover:{fileId:'PRESET',credit:'AI'},detail:{fileId:'PRESET',credit:'AI'},away:{fileId:'PRESET',credit:'AI'}}} as const;
const state:AlbumState={scopeKey:'x',models:[],revision:1,preset:{content:structuredClone(local) as any,sources:{cover:'/assets/drive/a.webp',detail:'/assets/drive/b.jpg',away:'/assets/drive/c.jpg'}},draft:null,published:null,publishedAt:null,publishedRevision:null};
test('编辑图册顺序和隐藏设置会标记未保存，隐藏板块不要求填满',()=>{
 const first=fromServer(state);
 const selected={...first,layout:['walk','opening'] as ('walk'|'opening')[],photos:{...first.photos,detail:{...first.photos.detail,fileId:''}}};
 assert.equal(sameContent(first,selected),false);
 assert.equal(sameContent(selected,{...selected,layout:['opening','walk']}),false);
 assert.equal(publicationBlocker(selected),'');
 assert.match(publicationBlocker({...selected,layout:['detail']}),/特写/);
 assert.ok(publicationBlocker({...selected,layout:['walk','walk']}));
});
test('album starts with editable local art and keeps drafts separate from the live edition',()=>{
 const current=fromServer(state);
 assert.equal(current.headline,local.headline);
 current.headline='改稿';
 assert.equal(state.preset!.content.headline,local.headline);
 assert.equal(fromServer({...state,draft:current,published:state.preset!.content}).headline,'改稿');
 assert.equal(fromServer({...state,preset:null}).headline,'');
 assert.ok(sameContent({...current,photos:{...current.photos}},current));
 assert.ok(!sameContent(current,state.preset!.content));
});
test('album publish guard identifies missing copy and duplicates and preserves the other two images',()=>{
 const content=fromServer(state);
 assert.ok(publicationBlocker(emptyAlbum()));
 assert.equal(publicationBlocker(content),'');
 assert.ok(publicationBlocker({...content,features:['动力',' ','车顶']}));
 const first=editPhoto(content,'detail',{fileId:'cma000001',credit:'PHOTO'});
 assert.ok(publicationBlocker(editPhoto(first,'away',first.photos.detail)));
 assert.equal(first.photos.cover.fileId,'PRESET');
 assert.equal(content.photos.detail.fileId,'PRESET');
 assert.ok(publicationBlocker(editPhoto(first,'away',{fileId:'',credit:'AI'})));
});
test('preview is scoped to a product and path. No arbitrary URL receives administrator credentials',()=>{
 assert.equal(albumPath('abc/def'),'/admin/luxury/product-versions/abc%2Fdef/album');
 const image=(id:string)=>'authenticated/'+id;
 assert.equal(photoSrc(state,'away',local.photos.away,{[state.preset!.sources.away]:'art.jpg'},image),'art.jpg');
 assert.equal(photoSrc(state,'away',{fileId:'https://outside',credit:'AI'},{},image),'');
 assert.equal(photoSrc(state,'cover',{fileId:'cma000002',credit:'PHOTO'},{},image),'authenticated/cma000002');
 assert.equal(isImage({type:'image/jpeg',size:1024}),true);
 assert.equal(isImage({type:'image/png',size:5242881}),false);
 assert.equal(isImage({type:'image/svg+xml',size:100}),false);
});
