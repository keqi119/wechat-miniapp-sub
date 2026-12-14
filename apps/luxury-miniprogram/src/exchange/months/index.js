const service=require('../../services/index');
const {go,confirm}=require('../../utils/page');
const {calendar,nextMonth,checkedBill,pauseView,selectPause}=require('./model');
const empty={pause:null,pauseError:'',pauseInvalid:false,advance:null,busy:false,advanceError:'',view:null,openMonth:0,error:'',login:false};
Page({
 data:{...empty,loading:true},
 onLoad(query){this.orderId=query?.orderId;this.focusPause=query?.mode==='pause';this.serial=0;},
 onShow(){this.visible=true;return this.reload();},
 onHide(){this.pauseIntent=null;this.intent=null;this.visible=false;this.serial++;this.owner=null;this.setData({...empty,loading:true});},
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
  this.pauseIntent=null;this.intent=null;this.owner=owner;
  if(!owner){this.setData({...empty,loading:false,login:true,error:'登录后可查看本单用车记录。'});return;}
  if(!this.orderId){this.setData({...empty,loading:false,error:'请从抽卡与轮换进入本单。'});return;}
  this.setData({...empty,loading:true});
  const active=()=>this.visible&&seq===this.serial&&this.current();
  try{
   const response=await service.getDrawServiceMonths(this.orderId);
   if(!active())return;
   const view=calendar(response);
   this.setData({view,loading:false,openMonth:view.focus});
   await Promise.all([view.needsAdvance?this.loadAdvance(view,active):null,
    view.flex&&['ACTIVE','PAUSED','RETURNED'].includes(view.state)?this.loadPause(active):null]);
  }catch(e){
   if(!active())return;
   this.setData({...empty,loading:false,error:e?.statusCode===404?'未找到这笔用车记录，请返回订单核对。':'暂时无法核对用车记录，请重新读取或联系运营。'});
  }
 },
 async loadPause(active){
  try{
   const response=await service.drawPause(this.orderId);
   if(!active())return;
   const pause=pauseView(response);
   this.pauseIntent=response;
   this.setData({pause});
   if(this.focusPause&&typeof wx!=='undefined'&&typeof wx.pageScrollTo==='function'){
    this.focusPause=false;
    wx.nextTick(()=>{if(active())wx.pageScrollTo({selector:'#plan-pause',duration:240,offsetTop:-12});});
   }
  }catch(e){
   if(active())this.setData({pause:null,pauseError:'暂停安排暂时无法核对，请更新用车记录。'});
  }
 },
 pickPause(event){
  const current=this.data.pause;
  if(!this.visible||this.data.busy||!this.current()||!current?.request)return;
  try{
   const pause=selectPause(current,event.currentTarget.dataset.field,event.detail?.value);
   this.setData({pause,pauseError:'',pauseInvalid:false});
  }catch(e){
   this.setData({pauseError:'请选择可预约时段内的交还时间。',pauseInvalid:true});
  }
 },
 async changePause(event){
  if(!this.visible||this.data.busy||!this.current()||!this.pauseIntent||!this.data.pause)return;
  const intent=this.pauseIntent,pause=this.data.pause,seq=this.serial,action=event.currentTarget?.dataset?.action;
  const request=action==='REQUEST';
  if(request?(!pause.request||this.data.pauseInvalid):(action!=='WITHDRAW'||!pause.withdraw))return;
  const active=()=>this.visible&&seq===this.serial&&this.current();
  this.setData({busy:true,pauseError:''});
  try{
   if(!await confirm(request?'预约暂停用车？':'撤回暂停申请？',request?
     '计划于 '+pause.scheduled+'（北京时间）交还。平台同意并实际收车后才暂停，至少暂停 7 天。本次免费。':
     '撤回后将继续累计实际用车时间，请按原有安排用车。')||!active())return;
   const command={action,sourceHash:intent.sourceHash,revision:intent.revision,
    idempotencyKey:'dp-'+intent.sourceHash.slice(0,28)+'-'+(request?pause.selectedAt:'withdraw')};
   if(request)command.plannedAt=pause.selectedAt;
   const result=await service.drawPause(this.orderId,command);
   if(!active())return;
   if(result.revision!==intent.revision+1||result.state!==(request?'REQUESTED':'WITHDRAWN'))throw Error();
   this.pauseIntent=result;
   this.setData({pause:pauseView(result),pauseInvalid:false});
  }catch(e){
   if(active()){
    this.pauseIntent=null;
    this.setData({pause:null,pauseError:'请更新用车记录，核对暂停状态后再操作。'});
   }
  }finally{if(active())this.setData({busy:false});}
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
