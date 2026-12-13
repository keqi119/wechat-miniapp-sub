const service = require('../../services/index');
const { load, go, loadSession, sameLoadSession, toastError } = require('../../utils/page');
const { confirm }=require('../../utils/page');
Page({
  data:{entry:null,items:[],page:1,total:0,reason:'',pending:null,busy:false,loading:true,error:'',formError:'',detail:false},
  onLoad(o){this.id=o.id;this.setData({detail:!!o.id});},onShow(){return this.reload();},onUnload(){this._disposed=true;},
  syncOwner(){const stamp=loadSession();if(!sameLoadSession(this._owner,stamp)){this._owner=stamp;this.setData({entry:null,items:[],reason:'',formError:'',pending:null,page:1,total:0,busy:false});}return stamp;},
  reload(){
    this.syncOwner();
    return load(this,async()=>{
      if(!this.id)return service.getMainCarRequests(this.data.page);
      const entry=await service.getMainCarRequest(this.id),pending=service.mainCarPending('cancel:'+this.id);
      return {entry,pending,reason:pending?.body.reason||''};
    },{clearOnError:['entry']});
  },
  previous(){if(this.data.page>1){this.setData({page:this.data.page-1});return this.reload();}},
  next(){if(this.data.page*20<this.data.total){this.setData({page:this.data.page+1});return this.reload();}},
  open(e){go('/pages/maincar-progress/index?id='+encodeURIComponent(e.currentTarget.dataset.id));},
  browse(){go('/pages/home/index');},
  openProfile(){go('/pages/profile/index');},
  openApplication(){const row=this.data.entry;if(row?.applicationId)go('/pages/application-detail/index?id='+encodeURIComponent(row.applicationId)+'&mainCarRequestId='+encodeURIComponent(row.id));},
  reason(e){if(!this.data.busy && !this.data.pending)this.setData({reason:e.detail.value});},
  async cancel(){
    const stamp=this.syncOwner(), {entry,pending,reason}=this.data;
    if(!entry || this.data.busy || (!entry.canCancel && !pending))return;
    this.setData({busy:true,formError:''});
    try{
      if(!pending && !reason.trim())throw Error('请填写取消原因。');
      if(!pending && !await confirm('取消主驾申请？','取消后需重新提交申请。'))return;
      if(!sameLoadSession(stamp,loadSession()) || this._disposed)return;
      const row=await service.cancelMainCar(this.id,entry.revision,reason);
      if(sameLoadSession(stamp,loadSession()) && !this._disposed)this.setData({entry:row,pending:null,reason:''});
    }catch(e){if(sameLoadSession(stamp,loadSession()) && !this._disposed)this.setData({formError:e.message,pending:service.mainCarPending('cancel:'+this.id)});}
    finally{if(!this._disposed){
        const current=this.syncOwner();
        const changed=!sameLoadSession(stamp,current);
        this.setData({busy:false,...(changed?{loading:false,authRequired:!current.token,error:current.token?'账户已切换，请重新读取。':'登录已失效，请重新登录。'}:{})});
      }}
  }
});
