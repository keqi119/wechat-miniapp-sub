const service=require('../../services/index');
const {go}=require('../../utils/page');
const {calendar}=require('./model');
const empty={view:null,openMonth:0,error:'',login:false};
Page({
 data:{...empty,loading:true},
 onLoad(query){this.orderId=query?.orderId;this.serial=0;},
 onShow(){this.visible=true;return this.reload();},
 onHide(){this.visible=false;this.serial++;this.owner=null;this.setData({...empty,loading:true});},
 onUnload(){this.visible=false;this.serial++;this.owner=null;},
 current(){
  if(this.owner&&this.owner===service.blindBoxRequestOwner())return true;
  this.owner=null;
  this.setData({...empty,loading:false,login:!service.blindBoxRequestOwner(),error:'登录账户已变化，请重新读取。'});
  return false;
 },
 async reload(){
  if(!this.visible)return;
  const seq=++this.serial,owner=service.blindBoxRequestOwner();
  this.owner=owner;
  if(!owner){this.setData({...empty,loading:false,login:true,error:'登录后可查看本单用车记录。'});return;}
  if(!this.orderId){this.setData({...empty,loading:false,error:'请从抽卡与轮换进入本单。'});return;}
  this.setData({...empty,loading:true});
  const active=()=>this.visible&&seq===this.serial&&this.current();
  try{
   const response=await service.getDrawServiceMonths(this.orderId);
   if(!active())return;
   const view=calendar(response);
   this.setData({view,loading:false,openMonth:view.focus});
  }catch(e){
   if(!active())return;
   this.setData({...empty,loading:false,error:e?.statusCode===404?'未找到这笔用车记录，请返回订单核对。':'暂时无法核对用车记录，请重新读取或联系运营。'});
  }
 },
 toggleMonth(event){
  const n=Number(event?.currentTarget?.dataset?.month);
  if(this.visible&&this.current()&&this.data.view?.months.some(m=>m.month===n)){
   this.setData({openMonth:this.data.openMonth===n?0:n});
  }
 },
 backToUse(){go('/pages/use/index');},
 signIn(){go('/pages/profile/index');}
});
