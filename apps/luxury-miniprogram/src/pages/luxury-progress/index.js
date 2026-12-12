const service=require('../../services/index');
const {load,go,confirm,loadSession,sameLoadSession}=require('../../utils/page');
const {luxuryApplicationView}=require('../../utils/luxury-application');
function list(result){return {...result,items:result.items.map(luxuryApplicationView),entry:null};}
Page({
 data:{loading:true,error:'',busy:false,items:[],entry:null,page:1,total:0,cancelReason:'',cancelError:'',cancelMessage:'',cancellation:null},
 onLoad(o){this.id=o.id;},onShow(){return this.reload();},
 onUnload(){this._disposed=true;this._loadRevision=(this._loadRevision||0)+1;},
 syncCancellation(){if(this._disposed)return;const cancellation=this.id?service.getLuxuryCancellation(this.id):null;this.setData({cancellation,...(cancellation?{cancelReason:cancellation.reason}:{})});},
 async reload(){
  const session=loadSession();if(!sameLoadSession(this._cancelSession,session)){this._cancelSession=session;this.setData({cancelReason:'',cancelError:'',cancelMessage:'',cancellation:null});}
  const result=await load(this,async()=>this.id?{entry:luxuryApplicationView(await service.getLuxuryApplication(this.id)),items:[]}:list(await service.getLuxuryApplications(this.data.page)),{clearOnError:['entry']});
  this.syncCancellation();return result;
 },
 onCancelReason(e){if(!this.data.busy&&!this.data.cancellation)this.setData({cancelReason:e.detail.value,cancelError:''});},
 async cancelApplication(){
  if(this.data.busy||!this.id)return;
  const pending=service.getLuxuryCancellation(this.id),entry=this.data.entry,stamp=loadSession();
  if(!pending&&entry?.canCancel!==true){this.setData({cancelError:'当前申请不可取消，请刷新后核对。'});return;}
  if(!pending&&!this.data.cancelReason.trim()){this.setData({cancelError:'请填写取消原因。'});return;}
  this.setData({busy:true,cancelError:'',cancelMessage:''});
  try{
   if(!pending&&!(await confirm('取消这份套餐申请？','取消后停止本次申请，尚未安排首台车辆。需要用车时可重新申请。')))return;
   if(!sameLoadSession(stamp,loadSession()))throw Object.assign(Error('登录账户已变化，请重新核对。'),{code:'SESSION_CHANGED'});
   if(pending?.phase!=='readback')await service.cancelLuxuryApplication(this.id,{revision:pending?.revision??entry.revision,reason:pending?.reason??this.data.cancelReason});
   const result=await this.reload();
   if(!this._disposed)this.setData({cancelMessage:result?'申请已取消。':'取消已保存，最新状态暂未读取成功；请重新读取结果。',cancelReason:''});
  }catch(error){
   if(error.statusCode===409)await this.reload();
   if(!this._disposed)this.setData({cancelError:error.statusCode===409?'申请版本或状态已变化，请核对刷新后的资料再操作。':error.message||'取消结果尚未确认，请重试原请求。',...(!sameLoadSession(stamp,loadSession())?{cancelReason:'',entry:null,items:[]}:{})});
  }finally{if(!this._disposed){this.setData({busy:false});this.syncCancellation();}}
 },
 previous(){if(!this.data.busy&&this.data.page>1){this.setData({page:this.data.page-1});return this.reload();}},
 next(){if(!this.data.busy&&this.data.page*20<this.data.total){this.setData({page:this.data.page+1});return this.reload();}},
 open(e){go('/pages/luxury-progress/index?id='+encodeURIComponent(e.currentTarget.dataset.id));},
 continue(){if(this.data.entry?.applicationId)go('/pages/application-detail/index?id='+encodeURIComponent(this.data.entry.applicationId));},
 openProfile(){go('/pages/profile/index');},
});
