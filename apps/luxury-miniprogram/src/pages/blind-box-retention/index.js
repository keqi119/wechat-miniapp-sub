const service=require('../../services/index');
const {go,confirm}=require('../../utils/page');
Page({
 data:{items:[],loading:true,busy:false,error:''},
 onLoad(query){this.orderId=query.orderId;this.sequence=0;},onShow(){this.visible=true;return this.reload();},
 onHide(){this.visible=false;this.sequence++;this.setData({items:[],loading:true,error:''});},onUnload(){this.onHide();},
 async reload(){
  const seq=++this.sequence,owner=service.blindBoxRequestOwner();this.owner=owner;
  this.setData({loading:true,items:[],error:''});
  try{if(!owner)throw Error('请先登录后核对本单原车留用。');
   const items=await service.getRetentionOffers(this.orderId);
   if(seq===this.sequence&&this.visible&&owner===service.blindBoxRequestOwner())this.setData({items,loading:false});
  }catch(e){if(seq===this.sequence&&this.visible)this.setData({error:e.message,loading:false});}
 },
 async act(event){
  const row=this.data.items.find(r=>r.id===event.currentTarget.dataset.id),owner=this.owner;
  if(this.data.busy||!row||!this.visible||!owner||owner!==service.blindBoxRequestOwner())return;
  this.setData({busy:true,error:''});
  try{
   if(row.taskId){
    const task=await service.getElectronicDocument(row.taskId);
    if(!this.visible||owner!==service.blindBoxRequestOwner())return;
    if(task.id!==row.taskId||task.orderId!==this.orderId||task.archive?.sourceKind!=='BLIND_BOX_RETENTION')throw Error('签署资料已更新，请刷新本单。');
    go('/pages/electronic-contracts/index?orderId='+encodeURIComponent(this.orderId)+'&taskId='+encodeURIComponent(row.taskId));
   }else if(row.status==='OFFERED'){
    if(!await confirm('确认原车留用报价？',row.startsText+' 至 '+row.endsText+'，预计 '+row.estimate+' 元。三方签署后按实际分钟结算。'))return;
    if(!this.visible||owner!==service.blindBoxRequestOwner())return;
    await service.confirmRetention(row);
    if(this.visible&&owner===service.blindBoxRequestOwner())await this.reload();
   }
  }catch(e){if(this.visible&&owner===service.blindBoxRequestOwner())this.setData({error:e.message});}
  finally{if(this.visible)this.setData({busy:false});}
 },
});
