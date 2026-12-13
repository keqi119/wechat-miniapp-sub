const service=require('../../services/index');const {load,go,toastError}=require('../../utils/page');
const disclosure = require('../../services/luxury-notice');
Page({
 data:{loading:true,error:'',busy:false,entry:null,profile:null,legal:null,authenticated:false,preferredVehicleIds:[],accepted:false,preferencesAccepted:false,formError:'',pending:false,submitted:null},
 onLoad(o){this.id=o.id;},onShow(){return this.reload();},onUnload(){this._disposed=true;this._loadRevision=(this._loadRevision||0)+1;},
 reload(){const customerId=service.getContext().customer?.id||null;if(this._customerId!==customerId){this._customerId=customerId;this.setData({preferencesAccepted:false,accepted:false,preferredVehicleIds:[],submitted:null,pending:false});}return load(this,async()=>{const entry=await service.getLuxuryPackage(this.id),legal=await disclosure.getNotice(service),authenticated=service.getContext().authenticated,profile=authenticated?await service.getProfile():null;return {entry,legal,authenticated,profile,pending:service.hasPendingLuxuryApplication(),accepted:disclosure.unchanged(this.data.legal,legal)?this.data.accepted:false};});},
 select(e){if(!this.data.pending)this.setData({preferredVehicleIds:e.detail.value});},accept(e){if(disclosure.published(this.data.legal))this.setData({accepted:e.detail.value.includes('yes')});},acceptPreferences(e){this.setData({preferencesAccepted:e.detail.value.includes('yes')});},
 openProfile(){go('/pages/profile/index');},openLegal(){try{go(disclosure.reader(service,this.data.legal));}catch(e){toastError(e);}},
 openProgress(){go('/pages/luxury-progress/index?id='+encodeURIComponent(this.data.submitted.id));},
 async submit(){if(this.data.busy||this.data.submitted)return;this.setData({busy:true,formError:''});try{
  if(!service.getContext().authenticated)throw Error('请先登录并完善个人资料。');
  const pending=service.hasPendingLuxuryApplication();
  if(!pending){if(this.data.entry?.canApply!==true)throw Error(this.data.entry?.applicationReadiness?.blockers?.map(b=>b.message).join('；')||'套餐暂不可申请，请刷新后核对。');if(!disclosure.published(this.data.legal)||!this.data.accepted||!this.data.preferencesAccepted)throw Error('请阅读申请说明并确认车型意向约定。');const profile=await service.getProfile();if(profile?.readiness?.readyForApplication!==true)throw Error('请先完善个人资料，再返回提交申请。');}
  const result=await service.submitLuxuryApplication({packageVersionId:this.id,preferredVehicleIds:this.data.preferredVehicleIds,preferencesNonbindingAccepted:this.data.preferencesAccepted,consents:this.data.legal?[{documentId:this.data.legal.id,version:this.data.legal.version}]:[]});
  if(this._disposed)return;this.setData({submitted:result,pending:false});this.openProgress();
 }catch(error){if(!this._disposed)this.setData({formError:error.message,pending:service.hasPendingLuxuryApplication()});}finally{if(!this._disposed)this.setData({busy:false});}}
});
