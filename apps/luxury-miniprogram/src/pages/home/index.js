const service=require('../../services/index');
const {go}=require('../../utils/page');
const {showroomSlides}=require('../../services/showroom');
const drawCopy={open:'选择车池，抽取座驾',browse:'可浏览 · 暂未开放申请',loading:'正在读取车池…',
 failed:'车池暂时无法读取',empty:'暂无在售套餐',unopened:'随机抽卡暂未开放'};

function articlePlates(slide){
 return {detail:slide?.feature?.detail||'',away:slide?.feature?.away?.photo||''};
}
Page({
 data:{defaultChapters:require('../../services/product-album').defaultChapters,hasRotation:false,hasExpiry:false,items:[],blindBoxItems:[],drawState:'loading',drawCopy,slides:[],current:0,totalText:'',loading:true,error:'',choices:[],top:64,active:null,plates:articlePlates(),anchor:'',broken:{}},
 onLoad(){
  let bottom=0,status=24;
  try{bottom=wx.getMenuButtonBoundingClientRect?.()?.bottom||0;}catch(_){}
  try{status=wx.getWindowInfo?.()?.statusBarHeight||status;}catch(_){}
  this.setData({top:Math.max(bottom+8,status+44)});
 },
 onShow(){
  this.visible=true;
  const generation=this.generation=(this.generation||0)+1;
  this.peekRotation(generation);
  return Promise.all([this.loadCars(generation),this.loadPackages(generation)]);
 },
 async peekRotation(generation){
  const owner=service.blindBoxRequestOwner?.();
  this.rotationOwner=null;
  this.setData({hasRotation:false,hasExpiry:false});
  if(!owner)return;
  try{
   const {items,expiryItems}=await service.getDrawNotices();
   if((items.length||expiryItems.length)&&this.visible&&this.generation===generation&&owner===service.blindBoxRequestOwner()){
    this.rotationOwner=owner;this.setData({hasRotation:!!items.length,hasExpiry:!!expiryItems.length});
   }
  }catch(_){/* The Use tab offers a dedicated retry. Keep the showroom available. */}
 },
 openRotation(){if(this.rotationOwner&&this.rotationOwner===service.blindBoxRequestOwner())go('/pages/use/index');},
 onHide(){this.visible=false;this.rotationOwner=null;this.generation++;this.setData({choices:[],hasRotation:false,hasExpiry:false});},
 onUnload(){this.onHide();},
 refresh(){return this.onShow();},
 showSlide(index){
  const active=this.data.slides[index];
  if(active)this.setData({current:index,active,plates:articlePlates(active),choices:[],anchor:''});
 },
 jump(e){this.showSlide(Number(e.currentTarget.dataset.index));},
 readStory(){this.scrollToSection('article');},
 returnTop(){this.scrollToSection('exhibit');},
 scrollToSection(id){
  this.setData({anchor:''},()=>this.setData({anchor:id}));
 },
 restoreAlbum(slot,src){
  if(!src||!/^https?:/.test(src))return false;
  // Withdrawn media must not be shown beside a different edition's city or credits.
  let changed=false;
  const items=this.data.items.map(row=>{
   const image=slot==='away'?row.album?.away?.photo:row.album?.[slot];
   if(image!==src)return row;
   changed=true;
   return {...row,album:null};
  });
  if(changed){this.setData({items});this.rebuild();}
  return changed;
 },
 artError(e){
  const {src}=e.currentTarget.dataset;
  if(this.restoreAlbum('cover',src))return;
  if(!src||!this.data.slides.some(s=>s.art===src))return;
  const broken={...this.data.broken,[src]:true};
  const slides=this.data.slides.map(s=>s.art===src?{...s,art:broken[s.feature.detail]?'':s.feature.detail}:s);
  this.setData({slides,broken,active:slides[this.data.current]});
 },
 articleError(e){
  const {key,slot,src}=e.currentTarget.dataset;
  const {active,plates}=this.data;
  if(active?.key!==key||!['detail','away'].includes(slot)||!src||plates[slot]!==src)return;
  // A delayed error from the previous car must never clear the new spread.
  if(this.restoreAlbum(slot,src))return;
  const cover=active.feature?.cover;
  this.setData({plates:{...plates,[slot]:cover&&cover!==src&&!this.data.broken[cover]?cover:''}});
 },
 retryPlate(e){
  const {slot}=e.currentTarget.dataset;
  if(!['detail','away'].includes(slot))return;
  this.setData({plates:{...this.data.plates,[slot]:articlePlates(this.data.active)[slot]}});
 },
 rebuild(){
  const previous=this.data.slides[this.data.current]?.key;
  const slides=showroomSlides(this.data.items,this.data.blindBoxItems);
  const index=previous&&this.hasReadCars?slides.findIndex(s=>s.key===previous):-1;
  const current=Math.max(0,index);
  this.setData({slides,current,active:slides[current],plates:articlePlates(slides[current]),totalText:String(slides.length).padStart(2,'0'),
   ...(index<0 && previous && previous!==slides[current].key ? {anchor:'exhibit',choices:[]} : {})});
 },
 async loadCars(generation){
  this.setData({loading:true,error:''});
  try{
   const first=await service.getMainCarOffers(1);
   if(generation!==this.generation)return;
   const items=first.items.slice();
   for(let page=2;(page-1)*20<first.total;page++){
    const next=await service.getMainCarOffers(page);
    if(generation!==this.generation)return;
    items.push(...next.items);
   }
   this.setData({items,broken:{}});this.rebuild();this.hasReadCars=true;this.setData({loading:false});
  }catch(e){
   if(generation===this.generation){this.setData({loading:false,items:[],error:e.message});this.rebuild();}
  }
 },
 async loadPackages(generation){
  this.setData({drawState:'loading'});
  try{
   const {items}=await service.getBlindBoxPackages();
   const drawState=!items.length?'empty':items.some(item=>item.canApply)?'open':'browse';
   if(generation===this.generation){this.setData({blindBoxItems:items,drawState});this.rebuild();}
  }catch(error){
   if(generation===this.generation){this.setData({blindBoxItems:[],drawState:error.statusCode===404?'unopened':'failed'});this.rebuild();}
  }
 },
 change(event){
  const index=event.detail.current;
  if(Number.isInteger(index)&&index!==this.data.current)this.showSlide(index);
 },
 shift(event){
  const index=this.data.current+Number(event.currentTarget.dataset.step);
  this.showSlide(index);
 },
 open(e){
  const slide=this.data.slides.find(s=>s.key===e.currentTarget.dataset.key);
  if(slide?.kind!=='maincar')return;
  if(slide.offers.length===1)return go('/pages/maincar-detail/index?id='+encodeURIComponent(slide.offers[0].id));
  this.setData({choices:slide.offers});
 },
 selectOffer(event){
  const id=event.currentTarget.dataset.id;
  if(this.data.choices.some(row=>row.id===id)){this.dismiss();go('/pages/maincar-detail/index?id='+encodeURIComponent(id));}
 },
 dismiss(){this.setData({choices:[]});},
 idle(){},
 openBlindBox(){go('/pages/blind-box-showroom/index');},
 progress(){go('/pages/maincar-progress/index');}
});
