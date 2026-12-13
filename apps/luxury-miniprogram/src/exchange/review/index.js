const service=require('../../services/index');
const {readReview,local}=require('./model');
const {go}=require('../../utils/page');
const clean={view:null,reviewed:false,busy:false,loading:false,problem:'',login:false};
Page({
 data:{...clean,loading:true},
 onLoad({orderId,designationId,offerId}={}){
  this.scope={orderId,designationId,offerId};this.seq=0;
 },
 stop(){
  ++this.seq;
  if(this.timer!=null)clearTimeout(this.timer);
  this.timer=null;
 },
 onShow(){this.active=true;return this.load();},
 onHide(){this.active=false;this.stop();this.owner=null;this.setData({...clean,loading:true});},
 onUnload(){this.onHide();},
 current(seq){
  if(!this.active||seq!==this.seq)return false;
  const owner=service.blindBoxRequestOwner();
  if(owner&&this.owner===owner)return true;
  this.stop();this.setData({...clean,problem:'登录账户已变化，请重新读取。',login:!owner});return false;
 },
 retry(){if(!this.data.busy&&!this.data.loading)return this.load();},
 async load(){
  this.stop();
  const seq=this.seq,t=Date.now();
  this.owner=service.blindBoxRequestOwner();
  if(!this.owner){this.setData({...clean,login:true,problem:'请登录后查看本单资料。'});return;}
  this.setData({...clean,loading:true});
  try{
   const row=await service.getDesignationDisclosure(this.scope);
   if(!this.current(seq))return;
   const view=readReview(row,this.scope);
   const delay=view.remainingMs-Math.max(0,Date.now()-t);
   if(delay<=0)throw Error('预留已到期，请返回申请核对。');
   this.setData({view,loading:false});
   this.timer=setTimeout(()=>{
    if(!this.current(seq))return;
    this.stop();this.setData({...clean,problem:'预留需重新核对，请刷新本单。'});
   },Math.min(2147483000,delay));
  }catch(e){
   if(this.current(seq))this.setData({...clean,problem:e.message||'暂时无法读取资料，请刷新。'});
  }
 },
 signIn(){go('/pages/profile/index');},
 toggle(e){
  if(!this.current(this.seq)||!this.data.view||this.data.busy||this.data.view.receiptText)return;
  this.setData({reviewed:e.detail.value.includes('reviewed')});
 },
 async open(e){
  const {view,busy}=this.data,seq=this.seq;
  if(!view||busy||!this.current(seq))return;
  this.setData({busy:true,problem:''});
  try{
   await service.openDesignationPolicy(view,e.currentTarget.dataset.id);
   if(this.current(seq))this.setData({busy:false});
  }catch(e){
   if(!this.current(seq))return;
   this.stop();this.setData({...clean,problem:e.message||'文件已变化，请刷新。'});
  }
 },
 async submit(){
  const {view,busy,reviewed}=this.data,seq=this.seq;
  if(!view||view.receiptText||busy||!reviewed||!this.current(seq))return;
  this.setData({busy:true,problem:''});
  try{
   const receipt=await service.acknowledgeDesignation(view);
   if(this.current(seq))this.setData({busy:false,reviewed:false,view:{...view,receiptText:local(receipt)}});
  }catch(e){
   if(!this.current(seq))return;
   this.stop();this.setData({...clean,problem:e.statusCode>=400&&e.statusCode<500?e.message:'查收结果待核对，请刷新查看。'});
  }
 }
});
