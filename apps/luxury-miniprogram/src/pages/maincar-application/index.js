const service = require('../../services/index');
const { load, go, loadSession, sameLoadSession, toastError } = require('../../utils/page');
const disclosure = require('../../services/luxury-notice');
const shanghaiToday=()=>new Date(Date.now()+8*3600000).toISOString().slice(0,10);
function validStart(value,today){
  if(typeof value!=='string'||!/^\d{4}-\d\d-\d\d$/.test(value)||value<today)return false;
  const day=new Date(value+'T00:00:00Z');
  return Number.isFinite(+day)&&day.toISOString().slice(0,10)===value;
}
async function firstUseStatus(entry,day){
  if(!entry?.firstUseDateCheck||!validStart(day,shanghaiToday()))return '';
  try{
    const ok=await service.checkMainCarFirstUse(entry.id,day,entry.snapshotHash);
    return ok===true?'available':ok===false?'unavailable':'error';
  }catch(e){
    return e.code==='MAINCAR_SOURCE_CHANGED'||e.statusCode===404?'changed':'error';
  }
}
function choice(entry,requested){
  const tiers=entry?.termPrices||[];
  const monthOptions=tiers.length?tiers.map(v=>v.months):entry?.segmented&&!entry.termMonthlyFees&&entry.monthlyFeeAmount?[entry.months]:[3,6,12];
  const months=monthOptions.includes(requested)?requested:monthOptions[0];
  const tier=tiers.find(v=>v.months===months);
  const reference=entry&&(!entry.segmented||!entry.termMonthlyFees&&entry.months===months);
  const rate=tier?.monthlyFeeAmount??entry?.termMonthlyFees?.[months]??(reference?entry.monthlyFeeAmount:null);
  return {monthOptions,subscriptionMonths:months,firstMonthRentFen:rate??null,
    depositFen:tier?.depositAmount??entry?.termDepositAmounts?.[months]??(reference?entry.depositAmount:rate?rate*2:null),
    rentText:tier?.monthlyFeeText||(reference?entry.monthlyFeeText:'')||'',
    guaranteeText:tier?.depositText||(reference?entry.depositText:'')||'',totalText:tier?.totalText||''};
}
Page({
  data:{today:shanghaiToday(),dateStatus:'',entry:null,legal:null,accepted:false,requestedStartDate:'',subscriptionMonths:3,monthOptions:[3,6,12],showScope:false,pending:null,submitted:null,loading:true,error:'',formError:'',busy:false,authenticated:false},
  onLoad(o){this.id=o.id;this._requested=Number(o.months);},onShow(){return this.reload();},onUnload(){this._disposed=true;},
  syncOwner(){
    const stamp=loadSession();
    if(!sameLoadSession(this._owner,stamp)){
      this._owner=stamp;this._check=null;
      const requested=this._requested;this._requested=null;
      this.setData({requestedStartDate:'',dateStatus:'',...choice(null,requested),editMonths:![3,6,12].includes(requested),showScope:false,accepted:false,submitted:null,formError:'',pending:null,legal:null,entry:null,busy:false,authenticated:!!stamp.token});
    }
    return stamp;
  },
  reload(){
    const stamp=this.syncOwner();this._check=null;
    const today=shanghaiToday();
    if(this.data.today!==today){
      const expired=this.data.requestedStartDate&&!this.data.pending&&this.data.requestedStartDate<today;
      this.setData({today,...(expired?{requestedStartDate:'',formError:'请重新选择今天或以后的起租日期。'}:{})});
    }
    return load(this,async()=>{
      const authenticated=service.getContext().authenticated;
      let pending=service.mainCarPending('submit');
      if(pending && pending.phase!=='refresh')return {pending,authenticated,requestedStartDate:pending.body.requestedStartDate,subscriptionMonths:pending.body.subscriptionMonths||3};
      const id=pending?.body.offerVersionId||this.id;
      const [entry,legal]=await Promise.all([service.getMainCarOffer(id),disclosure.getNotice(service)]);
      if(entry.directOrder){
        const months=choice(entry,this.data.subscriptionMonths).subscriptionMonths;
        if(!this._disposed&&sameLoadSession(stamp,loadSession()))wx.redirectTo({url:'/pages/direct/confirm/index?id='+encodeURIComponent(id)+'&months='+months});
        return {entry:null,pending:null,accepted:false,legal:null};
      }
      const dateStatus=await firstUseStatus(entry,this.data.requestedStartDate);
      return {entry,legal,authenticated,dateStatus,...choice(entry,this.data.subscriptionMonths),pending:null,accepted:this.data.accepted && this.data.entry?.snapshotHash===entry.snapshotHash && this.data.entry?.monthlyApplication===entry.monthlyApplication && disclosure.unchanged(this.data.legal,legal)};
    },{clearOnError:['entry','legal']});
  },
  choose(e){
    if(this.data.busy||this.data.pending)return;
    const today=shanghaiToday(),value=e.detail.value;
    const valid=validStart(value,today);
    this.setData({today,requestedStartDate:valid?value:'',dateStatus:'',formError:valid?'':'请选择今天或以后的起租日期。'});
    return this.checkDate();
  },
  async checkDate(){
    const {entry,requestedStartDate,busy,pending}=this.data;
    if(busy||pending||!entry?.firstUseDateCheck||!requestedStartDate)return;
    const task=this._check={},owner=loadSession();
    this.setData({dateStatus:'checking',formError:''});
    const dateStatus=await firstUseStatus(entry,requestedStartDate);
    if(!this._disposed&&this._check===task&&sameLoadSession(owner,loadSession())&&this.data.requestedStartDate===requestedStartDate)
      this.setData({dateStatus,formError:''});
  },
  toggleMonths(){if(!this.data.busy&&!this.data.pending)this.setData({editMonths:!this.data.editMonths});},
  chooseMonths(e){
    const months=Number(e.currentTarget.dataset.months);
    if(!this.data.busy&&!this.data.pending&&this.data.monthOptions.includes(months)&&months!==this.data.subscriptionMonths)
      this.setData({...choice(this.data.entry,months),accepted:false,formError:''});
  },
  toggleScope(){this.setData({showScope:!this.data.showScope});},
  accept(e){if(!this.data.busy && !this.data.pending && disclosure.published(this.data.legal))this.setData({accepted:e.detail.value.includes('yes')});},
  openProfile(){go('/pages/profile/index');},
  openLegal(){try{go(disclosure.reader(service,this.data.legal));}catch(e){toastError(e);}},
  openProgress(){if(this.data.submitted)go('/pages/maincar-progress/index?id='+encodeURIComponent(this.data.submitted.id));},
  async submit(){
    const stamp=this.syncOwner();
    if(!stamp.token || this.data.busy || this.data.submitted)return;
    this.setData({busy:true,formError:''});
    try{
      const {entry,accepted,requestedStartDate,subscriptionMonths,legal}=this.data;
      if(!service.mainCarPending('submit') && (!accepted || !requestedStartDate || (entry?.firstUseDateCheck?this.data.dateStatus!=='available':!entry?.canApply) || !disclosure.published(legal) || this.data.error))throw Error('请核对可申请车源、起租日期并同意申请说明。');
      if(!service.mainCarPending('submit')&&!validStart(requestedStartDate,shanghaiToday()))throw Error('请选择今天或以后的起租日期。');
      if(!service.mainCarPending('submit')&&entry?.segmented&&(!entry.monthlyApplication||!entry.termMonthlyFees?.[subscriptionMonths]))throw Error('月付方案待开放，请稍后重新读取。');
      const row=await service.submitMainCar({offerVersionId:entry?.id,requestedStartDate,...(entry?.segmented?{subscriptionMonths,billingPolicy:'MAINCAR_30D_PREPAID_V1',offerSnapshotHash:entry.snapshotHash}:{}),consents:legal?[{documentId:legal.id,version:legal.version}]:[]});
      if(this._disposed || !sameLoadSession(stamp,loadSession()))return;
      this.setData({submitted:row,pending:null});this.openProgress();
    }catch(e){
      if(this._disposed || !sameLoadSession(stamp,loadSession()))return;
      const pending=service.mainCarPending('submit');
      this.setData({formError:e.message,pending,...(e.code==='MAINCAR_OFFER_UNAVAILABLE'?{dateStatus:'unavailable'}:{}),...(pending?.phase==='refresh'?{accepted:false}: {})});
    }finally{if(!this._disposed){
        const current=this.syncOwner();
        const changed=!sameLoadSession(stamp,current);
        this.setData({busy:false,...(changed?{loading:false,authRequired:!current.token,error:current.token?'账户已切换，请重新读取。':'登录已失效，请重新登录。'}:{})});
      }}
  }
});
