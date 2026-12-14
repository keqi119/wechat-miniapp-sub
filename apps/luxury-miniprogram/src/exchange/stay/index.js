const service=require('../../services/index');
const {go,confirm}=require('../../utils/page');
const {stayView,choose}=require('./model');
const empty={stay:null,error:'',busy:false,invalid:false,loading:false};
Page({
 data:{...empty,loading:true},
 onLoad(q){this.id=q?.orderId;this.seq=0;},
 onShow(){this.visible=true;return this.reload();},
 onHide(){this.visible=false;this.seq++;this.owner=null;this.source=null;this.setData({...empty,loading:true});},
 onUnload(){this.visible=false;this.seq++;this.owner=null;this.source=null;},
 current(seq){
  if(!this.visible||this.seq!==seq)return false;
  if(this.owner&&this.owner===service.blindBoxRequestOwner())return true;
  this.source=null;this.setData({...empty,error:'请登录后从当前订单进入。'});return false;
 },
 async reload(){
  if(!this.visible||this.data.busy)return;
  const seq=++this.seq;
  this.source=null;this.owner=service.blindBoxRequestOwner();
  if(!this.current(seq))return;
  this.setData({...empty,loading:true});
  try{
   const result=await service.drawStay(this.id);
   if(!this.current(seq))return;
   const stay=stayView(result);
   this.source=result;
   this.setData({...empty,stay});
  }catch(e){if(this.current(seq))this.setData({...empty,error:e?.message||'未能获取本单留用信息，请重新读取。'});}
 },
 pick(e){
  if(!this.current(this.seq)||this.data.busy||!this.data.stay?.request)return;
  const {key,value}=e.currentTarget.dataset;
  try{this.setData({stay:choose(this.data.stay,key,value||e.detail.value),error:'',invalid:false});}
  catch{this.setData({invalid:true,error:'请选择轮换截止之后、可留用范围内的结束时间。'});}
 },
 async submit(){
  const {stay,busy,invalid}=this.data,seq=this.seq,raw=this.source;
  if(!this.current(seq)||busy||invalid||!raw||(!stay?.request&&!stay?.withdraw))return;
  const request=stay.request,action=request?'REQUEST':'WITHDRAW';
  this.setData({busy:true,error:''});
  try{
   if(!await confirm(request?'申请继续使用原车？':'撤回留用申请？',request?
    '计划留用至 '+stay.endText+'（北京时间），预计另付 ¥'+stay.total+'。本次提交不扣费，须各方签署生效。':
    '撤回后按原轮换安排交还车辆。')||!this.current(seq))return;
   const input={action,revision:raw.revision,sourceHash:raw.sourceHash,
    idempotencyKey:'stay-'+raw.sourceHash.slice(0,28)+'-'+(request?stay.selected:'withdraw')};
   if(request)input.endsAt=stay.selected;
   const answer=await service.drawStay(this.id,input);
   if(!this.current(seq))return;
   if(answer.revision!==raw.revision+1||answer.sourceHash===raw.sourceHash||
     (request?(answer.state!=='REQUESTED'||answer.endsAt!==input.endsAt||answer.startsAt!==raw.startsAt):
      (answer.state==='REQUESTED')))throw Error();
   const next=stayView(answer);
   this.source=answer;this.setData({...empty,stay:next});
  }catch{
   if(this.current(seq)){
    this.source=null;
    this.setData({...empty,error:'请重新读取留用记录，确认刚才的操作结果。'});
   }
  }finally{if(this.current(seq))this.setData({busy:false});}
 },
 receipts(){
  if(!this.current(this.seq)||this.data.busy||!this.source)return;
  go('/pages/blind-box-retention/index?orderId='+encodeURIComponent(this.id));
 }
});
