const service=require('../../services/index');
const {go,confirm}=require('../../utils/page');
const {calendar,nextMonth,checkedBill}=require('./model');
const empty={advance:null,busy:false,advanceError:'',view:null,openMonth:0,error:'',login:false};
Page({
 data:{...empty,loading:true},
 onLoad(query){this.orderId=query?.orderId;this.serial=0;},
 onShow(){this.visible=true;return this.reload();},
 onHide(){this.intent=null;this.visible=false;this.serial++;this.owner=null;this.setData({...empty,loading:true});},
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
  this.intent=null;this.owner=owner;
  if(!owner){this.setData({...empty,loading:false,login:true,error:'登录后可查看本单用车记录。'});return;}
  if(!this.orderId){this.setData({...empty,loading:false,error:'请从抽卡与轮换进入本单。'});return;}
  this.setData({...empty,loading:true});
  const active=()=>this.visible&&seq===this.serial&&this.current();
  try{
   const response=await service.getDrawServiceMonths(this.orderId);
   if(!active())return;
   const view=calendar(response);
   this.setData({view,loading:false,openMonth:view.focus});
   if(view.needsAdvance)await this.loadAdvance(view,active);
  }catch(e){
   if(!active())return;
   this.setData({...empty,loading:false,error:e?.statusCode===404?'未找到这笔用车记录，请返回订单核对。':'暂时无法核对用车记录，请重新读取或联系运营。'});
  }
 },
 async loadAdvance(view,active){
  try{
   const raw=await service.drawAdvance(this.orderId);
   if(!active())return;
   const advance=nextMonth(view,raw);
   this.intent=raw;
   this.setData({advance});
  }catch(e){
   if(active())this.setData({advance:null,advanceError:'续月安排暂时无法核对，请重新读取。'});
  }
 },
 async renew(){
  if(!this.visible||this.data.busy||!this.current()||!this.data.advance?.enabled||!this.intent)return;
  const seq=this.serial,info=this.intent,action=this.data.advance;
  const active=()=>this.visible&&seq===this.serial&&this.current();
  this.setData({busy:true,advanceError:''});
  try{
   if(!action.due){
    go('/pages/record/index?type=bills&id='+encodeURIComponent(info.billId));
    return;
   }
   if(!await confirm('确认续用第 '+action.sequence+' 个月？','本次订阅费 '+action.price+'，含 30 天。确认后可在账单页核对并付款。')||!active())return;
   const command={sourceHash:info.sourceHash,sequence:info.sequence,idempotencyKey:'draw-month-'+info.sourceHash.slice(0,32)};
   const answer=await service.drawAdvance(this.orderId,command);
   if(!active())return;
   const id=checkedBill(info,answer);
   this.intent=null;
   go('/pages/record/index?type=bills&id='+encodeURIComponent(id));
  }catch(e){
   if(active()){
    this.intent=null;
    this.setData({advance:null,advanceError:'请重新读取本月账单状态，确认后再继续。'});
   }
  }finally{if(active())this.setData({busy:false});}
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
