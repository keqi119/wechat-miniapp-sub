const service = require('../../services/index');
const { load, go, loadSession, sameLoadSession, toastError } = require('../../utils/page');
Page({
  data:{entry:null,legal:null,accepted:false,requestedStartDate:'',requestedMonths:1,monthOptions:[],pending:null,submitted:null,loading:true,error:'',formError:'',busy:false,authenticated:false},
  onLoad(o){this.id=o.id;},onShow(){return this.reload();},onUnload(){this._disposed=true;},
  syncOwner(){
    const stamp=loadSession();
    if(!sameLoadSession(this._owner,stamp)){
      this._owner=stamp;
      this.setData({requestedStartDate:'',requestedMonths:1,monthOptions:[],accepted:false,submitted:null,formError:'',pending:null,legal:null,entry:null,busy:false,authenticated:!!stamp.token});
    }
    return stamp;
  },
  reload(){
    this.syncOwner();
    return load(this,async()=>{
      const authenticated=service.getContext().authenticated;
      let pending=service.mainCarPending('submit');
      if(pending && pending.phase!=='refresh')return {pending,authenticated,requestedStartDate:pending.body.requestedStartDate,requestedMonths:pending.body.requestedMonths||1};
      const id=pending?.body.offerVersionId||this.id;
      const [entry,legal]=await Promise.all([service.getMainCarOffer(id),service.getLegal('application')]);
      if(legal?.type!=='application' || legal.status!=='PUBLISHED' || typeof legal.content!=='string' || !legal.content.trim() || !legal.id || !Number.isInteger(legal.version)||legal.version<1 || !legal.title)throw Error('申请说明尚未核实，请刷新。');
      return {entry,legal,authenticated,monthOptions:entry.segmented?Array.from({length:entry.months},(_,i)=>i+1):[],requestedMonths:this.data.requestedMonths<=entry.months?this.data.requestedMonths:1,pending:null,accepted:this.data.accepted && this.data.legal?.id===legal.id && this.data.legal?.version===legal.version};
    },{clearOnError:['entry','legal']});
  },
  choose(e){if(!this.data.busy && !this.data.pending)this.setData({requestedStartDate:e.detail.value});},
  chooseMonths(e){if(!this.data.busy&&!this.data.pending)this.setData({requestedMonths:Number(e.detail.value)+1});},
  accept(e){if(!this.data.busy && !this.data.pending)this.setData({accepted:e.detail.value.includes('yes')});},
  openProfile(){go('/pages/profile/index');},
  openLegal(){try{go(service.previewLegalDocument(this.data.legal));}catch(e){toastError(e);}},
  openProgress(){if(this.data.submitted)go('/pages/maincar-progress/index?id='+encodeURIComponent(this.data.submitted.id));},
  async submit(){
    const stamp=this.syncOwner();
    if(!stamp.token || this.data.busy || this.data.submitted)return;
    this.setData({busy:true,formError:''});
    try{
      const {entry,accepted,requestedStartDate,requestedMonths,legal}=this.data;
      if(!service.mainCarPending('submit') && (!accepted || !requestedStartDate || !entry?.canApply || !legal || this.data.error))throw Error('请核对可申请车源、起租日期并同意申请说明。');
      const row=await service.submitMainCar({offerVersionId:entry?.id,requestedStartDate,...(entry?.segmented?{requestedMonths}:{}),consents:legal?[{documentId:legal.id,version:legal.version}]:[]});
      if(this._disposed || !sameLoadSession(stamp,loadSession()))return;
      this.setData({submitted:row,pending:null});this.openProgress();
    }catch(e){
      if(this._disposed || !sameLoadSession(stamp,loadSession()))return;
      const pending=service.mainCarPending('submit');
      this.setData({formError:e.message,pending,...(pending?.phase==='refresh'?{accepted:false}: {})});
    }finally{if(!this._disposed){
        const current=this.syncOwner();
        const changed=!sameLoadSession(stamp,current);
        this.setData({busy:false,...(changed?{loading:false,authRequired:!current.token,error:current.token?'账户已切换，请重新读取。':'登录已失效，请重新登录。'}:{})});
      }}
  }
});
