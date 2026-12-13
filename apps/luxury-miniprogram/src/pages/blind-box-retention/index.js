const service=require('../../services/index');
const {go,confirm}=require('../../utils/page');
Page({
 data:{items:[],settlements:[],reviewError:'',loading:true,busy:false,error:''},
 onLoad(query){this.orderId=query.orderId;this.sequence=0;},onShow(){this.visible=true;return this.reload();},
 onHide(){this.visible=false;this.sequence++;this.setData({items:[],settlements:[],reviewError:'',busy:false,loading:true,error:''});},onUnload(){this.onHide();},
 async reload(){
  const seq=++this.sequence,owner=service.blindBoxRequestOwner();this.owner=owner;
  this.setData({loading:true,items:[],settlements:[],error:'',reviewError:''});
  if(!owner||!this.orderId){this.setData({loading:false,error:'请登录后从当前订单进入。'});return;}
  const [offers,overdue]=await Promise.allSettled([service.getRetentionOffers(this.orderId),service.getRotationSettlements(this.orderId)]);
  if(seq!==this.sequence||!this.visible||owner!==service.blindBoxRequestOwner())return;
  this.setData({loading:false,items:offers.value||[],settlements:overdue.value||[],
   error:offers.status==='rejected'?(offers.reason?.message||'请重新读取留用报价。'):'',
   reviewError:overdue.status==='rejected'?(overdue.reason?.message||'请重新读取轮换结算。'):''});
 },
 openBill(event){
  const id=event.currentTarget.dataset.id;
  if(id&&this.visible&&this.owner&&this.owner===service.blindBoxRequestOwner()&&
   this.data.settlements.concat(this.data.items).some(r=>r.billId===id))
   go('/pages/record/index?type=bills&id='+encodeURIComponent(id));
 },
 async act(event){
  const row=this.data.items.find(r=>r.id===event.currentTarget.dataset.id),owner=this.owner;
  if(this.data.busy||!row||!this.visible||!owner||owner!==service.blindBoxRequestOwner())return;
  this.setData({busy:true,error:''});
  try{
   if(row.taskId){
    const task=await service.getElectronicDocument(row.taskId);
    if(!this.visible||owner!==service.blindBoxRequestOwner())return;
    if(task.id!==row.taskId||task.orderId!==this.orderId||task.kind!==row.signingKind||task.archive?.sourceKind!=='BLIND_BOX_RETENTION')throw Error('签署资料已更新，请刷新本单。');
    go('/pages/electronic-contracts/index?orderId='+encodeURIComponent(this.orderId)+'&taskId='+encodeURIComponent(row.taskId));
   }else if(row.status==='OFFERED'){
    if(!await confirm('确认原车留用报价？',row.startsText+' 至 '+row.endsText+'，预计 '+row.estimate+' 元。'+row.partiesText+'签署生效后，按实际留用分钟结算。'))return;
    if(!this.visible||owner!==service.blindBoxRequestOwner())return;
    await service.confirmRetention(row);
    if(this.visible&&owner===service.blindBoxRequestOwner())await this.reload();
   }
  }catch(e){if(this.visible&&owner===service.blindBoxRequestOwner())this.setData({error:e.message});}
  finally{if(this.visible)this.setData({busy:false});}
 },
});
