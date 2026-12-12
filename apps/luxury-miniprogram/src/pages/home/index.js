const service=require('../../services/index');
const {go}=require('../../utils/page');
const {navigation}=require('../../utils/tab-navigation');
const {showroomSlides}=require('../../services/showroom');
const drawCopy={open:'选择车池，抽取座驾',browse:'可浏览 · 暂未开放申请',loading:'正在读取车池…',
 failed:'车池暂时无法读取',empty:'暂无在售套餐',unopened:'随机抽卡暂未开放'};

Page({
 data:{items:[],blindBoxItems:[],drawState:'loading',drawCopy,slides:[],current:0,totalText:'',loading:true,error:'',choices:[],top:54},
 onLoad(){
  const capsule=wx.getMenuButtonBoundingClientRect?.();
  const inset=wx.getWindowInfo?.().statusBarHeight||24;
  this.setData({top:Math.max(capsule?.bottom||0,inset+32)+10});
 },
 onShow(){
  navigation.onShow(this,0);
  this.visible=true;
  const generation=this.generation=(this.generation||0)+1;
  return Promise.all([this.loadCars(generation),this.loadPackages(generation)]);
 },
 onHide(){this.visible=false;this.generation++;this.setData({choices:[]});navigation.onHide(this);},
 onUnload(){this.onHide();},
 refresh(){return this.onShow();},
 syncChrome(slide){
  const dark=slide?.kind==='draw';
  if(typeof wx!=='undefined'&&wx.setNavigationBarColor)wx.setNavigationBarColor({
   frontColor:dark?'#ffffff':'#000000',backgroundColor:dark?'#151715':'#f5f5f2',animation:{duration:0}
  });
 },
 rebuild(){
  const previous=this.data.slides[this.data.current]?.key;
  const slides=showroomSlides(this.data.items,this.data.blindBoxItems);
  const index=previous&&this.hasReadCars?slides.findIndex(s=>s.key===previous):-1;
  this.setData({slides,current:Math.max(0,index),totalText:String(slides.length).padStart(2,'0')});
  this.syncChrome(slides[Math.max(0,index)]);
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
   this.setData({items});this.rebuild();this.hasReadCars=true;this.setData({loading:false});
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
  if(Number.isInteger(index)&&this.data.slides[index]){this.setData({current:index,choices:[]});this.syncChrome(this.data.slides[index]);}
 },
 shift(event){
  const index=this.data.current+Number(event.currentTarget.dataset.step);
  if(this.data.slides[index]){this.setData({current:index});this.syncChrome(this.data.slides[index]);}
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
