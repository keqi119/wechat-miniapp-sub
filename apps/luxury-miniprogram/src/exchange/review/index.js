const service=require('../../services/index');
const {readReview,local,readSigning,readCheckout}=require('./model');
const {go}=require('../../utils/page');
const clean={view:null,signing:null,checking:false,reviewed:false,busy:false,loading:false,problem:'',login:false};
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
   if(view.receiptText)await this.signingStatus(view,seq);
  }catch(e){
   if(this.current(seq))this.setData({...clean,problem:e.message||'暂时无法读取资料，请刷新。'});
  }
 },
 async signingStatus(view,seq){
  this.setData({checking:true,signing:null});
  try{
   const row=await service.getDesignationSigning(view);
   if(this.current(seq))this.setData({signing:readSigning(row,view),checking:false});
  }catch(e){
   if(this.current(seq))this.setData({signing:null,checking:false,problem:e.message||'签署进度暂时无法读取，请刷新。'});
  }
 },
 openDocument(e){
  const {view,busy,signing}=this.data,id=e.currentTarget.dataset.id;
  if(!view||busy||!id||!signing?.documents.some(x=>x.id===id)||!this.current(this.seq))return;
  go('/pages/electronic-contracts/index?orderId='+encodeURIComponent(view.orderId)+'&taskId='+encodeURIComponent(id));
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
 async checkout(){
  const {view,signing,busy}=this.data,seq=this.seq;
  if(busy||!view?.receiptText||!signing?.canPay||!this.current(seq))return;
  this.setData({busy:true,problem:''});
  try{
   const row=await service.checkoutDesignation(view,signing);
   if(!this.current(seq))return;
   const billId=readCheckout(row,view,signing);
   this.setData({busy:false});
   go('/pages/record/index?type=bills&id='+encodeURIComponent(billId));
  }catch(e){
   if(!this.current(seq))return;
   this.stop();this.setData({...clean,problem:e.statusCode>=400&&e.statusCode<500?e.message:'暂时无法核对预付账单。请刷新或前往「我的」查看账单。'});
  }
 },
 async submit(){
  const {view,busy,reviewed}=this.data,seq=this.seq;
  if(!view||view.receiptText||busy||!reviewed||!this.current(seq))return;
  this.setData({busy:true,problem:''});
  try{
   const receipt=await service.acknowledgeDesignation(view);
   if(!this.current(seq))return;
   const received={...view,receiptAt:receipt,receiptText:local(receipt)};
   this.setData({busy:false,reviewed:false,view:received});
   await this.signingStatus(received,seq);
  }catch(e){
   if(!this.current(seq))return;
   this.stop();this.setData({...clean,problem:e.statusCode>=400&&e.statusCode<500?e.message:'查收结果待核对，请刷新查看。'});
  }
 }
});
