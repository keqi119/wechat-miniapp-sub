const service=require('../../services/index');
const {confirm}=require('../../utils/page');
Page({
 data:{view:null,loading:true,busy:false,error:''},
 onLoad(query){this.orderId=query.orderId;this.allocationId=query.allocationId;this.sequence=0;},
 onShow(){this.visible=true;return this.reload();},
 onHide(){this.visible=false;this.sequence++;this.setData({view:null,loading:true,busy:false,error:''});},
 onUnload(){this.onHide();},
 current(n){return this.visible&&this.sequence===n&&this.owner===service.blindBoxRequestOwner();},
 async reload(){
  const n=++this.sequence;this.owner=service.blindBoxRequestOwner();this.setData({view:null,loading:true,busy:false,error:''});
  try{
   if(!this.owner)throw Error('请登录后查看本单车况及保险。');
   const view=await service.getAllocationDisclosure(this.orderId,this.allocationId);
   if(this.current(n))this.setData({view,loading:false});
  }catch(e){if(this.current(n))this.setData({error:e.message,loading:false});}
 },
 async openFile(event){
  const view=this.data.view,n=this.sequence;
  if(!this.current(n)||!view||this.data.busy)return;
  this.setData({busy:true,error:''});
  try{await service.openAllocationPolicy(view,event.currentTarget.dataset.id);}
  catch(e){if(this.current(n))this.setData({error:e.message});}
  finally{if(this.current(n))this.setData({busy:false});}
 },
 async acknowledge(){
  const view=this.data.view,n=this.sequence;
  if(!this.current(n)||!view||view.receiptText||this.data.busy)return;
  this.setData({busy:true,error:''});
  try{
   if(!await confirm('确认收到本次披露资料？','请核对车况、实际出租方、保险及相关资料使用范围后确认。')||!this.current(n))return;
   await service.acknowledgeAllocationDisclosure(view.allocationId,view.fingerprint);
   if(this.current(n))await this.reload();
  }catch(e){if(this.current(n))this.setData({view:null,error:e.message+' 请重新读取本单披露。'});}
  finally{if(this.current(n))this.setData({busy:false});}
 }
});
