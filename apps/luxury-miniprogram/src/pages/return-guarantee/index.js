const {api,go,loadScene,act,send,sync}=require('../../utils/scene-page');
const {uri,cases,settlements,instant}=require('../../services/scenes');
const {settlementDecision}=require('../../services/compensation');
const {confirm}=require('../../utils/page');
const blank=()=>({noticeId:'',fromDate:'',fromTime:'',toDate:'',toTime:'',disputed:[],preview:null,recoveryAccepted:false,accountName:'',accountNumber:'',payoutId:'',ownAccount:false});
Page({
 data:{loading:true,busy:false,error:'',formError:'',...blank()},clean(){return {...blank(),entry:null,record:null,settlement:null,finance:null,pending:null};},
 onLoad(o){this.id=o.id;this.oid=o.orderId;this.key='case:'+o.id;},onShow(){return this.reload();},onUnload(){this._disposed=true;},profile(){go('/pages/profile/index');},
 reload(){const page=this;return loadScene(this,async()=>{
 const pending=api.scenePending(this.key);if(pending&&pending.phase!=='refresh')return {...page.clean(),pending};
 const entry=await api.scene(this.id,this.oid),record=await api.sceneCase(entry),s=record.settlements.find(s=>s.id===this.selected)||record.settlements[record.settlements.length-1]||null;
 const finance=s?await api.sceneFinance(s):null;
 api.resetSceneConflict(this.key,pending);return {...blank(),entry,record,settlement:s,finance,pending:null};});},
 select(e){if(this.data.busy)return;this.selected=e.currentTarget.dataset.id;return this.reload();},
 field(e){sync(this);if(this.data.busy)return;const k=e.currentTarget.dataset.field;
 if(['fromDate','fromTime','toDate','toTime','accountName','accountNumber'].includes(k))this.setData({[k]:e.detail.value});},
 chooseNotice(e){if(!this.data.busy)this.setData({noticeId:e.currentTarget.dataset.id,fromDate:'',fromTime:'',toDate:'',toTime:''});},
 choosePayout(e){if(!this.data.busy)this.setData({payoutId:e.currentTarget.dataset.id,accountName:'',accountNumber:'',ownAccount:false});},
 toggle(e){if(!this.data.busy&&['ownAccount','recoveryAccepted'].includes(e.currentTarget.dataset.field))this.setData({[e.currentTarget.dataset.field]:e.detail.value.includes('yes')});},
 dispute(e){if(this.data.busy||!this.data.settlement)return;
 const disputed=e.detail.value,s=this.data.settlement;
 this.setData({disputed,settlement:{...s,lines:s.lines.map(l=>({...l,selected:disputed.includes(l.key)}))},preview:null,recoveryAccepted:false});},
 preview(){return act(this,async live=>{const s=this.data.settlement,keys=this.data.disputed.slice();this.setData({preview:null,recoveryAccepted:false});const p=await api.sceneRecovery(s,keys);if(live())this.setData({preview:p});});},
 async decide(){return act(this,async live=>{const {settlement:s,preview,disputed,recoveryAccepted,entry}=this.data;
 const body=settlementDecision(s,disputed,preview,recoveryAccepted);
 if(!await confirm('提交结算回应',disputed.length?'所选明细提出异议，其余明细确认。':'确认此版本全部结算明细？')||!live())return;
 this.setData({preview:null,recoveryAccepted:false});
 const latest=await api.sceneRecovery(s,disputed);if(!live())return;
 if(latest.recoveryHash!==preview.recoveryHash||latest.totalAmountFen!==preview.totalAmountFen){this.setData({preview:latest});throw Error('追回预览已变化，请重新核对。');}
 await api.sceneCommand(this.key,{kind:'respond',sceneId:entry.id,orderId:entry.orderId,settlementId:s.id,sourceHash:s.sourceHash,path:settlements+'/'+uri(s.id)+'/respond',body});
 if(live())await this.reload();});},
 command(e){sync(this);const {entry:s,record:c,settlement:r,finance}=this.data;
 if(!s||!c||this.data.pending||this.data.error)return;
 const {kind,id,decision}=e.currentTarget.dataset;let body,caption,path=cases+'/'+uri(c.id)+'/'+kind;
 try{
 if(kind==='temporary-response'){const f=c.facts.find(f=>f.id===id&&f.canRespond);
 if(!f||!['ACCEPT','DECLINE'].includes(decision))return;
 body={revision:c.revision,offerId:f.id,offerHash:f.sourceHash,decision};caption=decision==='ACCEPT'?'接受本次临时代步方案？实际用车以交付记录为准。':'谢绝本次临时代步方案？';}
 else if(kind==='defer-handover'){const f=c.facts.find(f=>f.id===this.data.noticeId&&f.canDefer);if(!f)return;
 const d=this.data,startAt=instant(d.fromDate,d.fromTime),endAt=instant(d.toDate,d.toTime);
 if(Date.parse(startAt)<f.notifiedAt||endAt<=startAt||Date.parse(endAt)>Date.parse(s.serviceEndAt))throw Error('请选择通知后且在服务期内的有效推迟区间。');
 body={revision:c.revision,notice:{id:f.id,hash:f.sourceHash},startAt,endAt};caption='确认因本人安排推迟这段时间的交接？此区间将作为责任核对依据。';}
 else if(kind==='exit-request'){if(!r?.canExit)return;body={revision:c.revision,settlementId:r.id,sourceHash:r.sourceHash};caption='按本次已核对的连续延迟记录申请退出并结算？';}
 else if(kind==='payout-account'){const p=finance?.payouts.find(p=>p.id===this.data.payoutId&&p.canBind);if(!p)return;
 body={...this.account(),payoutId:p.id,revision:p.revision};path=settlements+'/'+uri(r.id)+'/payout-account';caption='将此本人账户用于该笔现金补偿？';}
 else return;
 return send(this,{kind,sceneId:s.id,orderId:s.orderId,path,body,...(r?{settlementId:r.id,sourceHash:r.sourceHash}:{})},caption);
 }catch(e){this.setData({formError:e.message});}},
 account(){const {accountName,accountNumber,ownAccount}=this.data;
 if(!ownAccount||!accountName.trim()||!/^\d{12,30}$/.test(accountNumber))throw Error('请核对本人姓名、账号，并勾选用于本笔收款。');
 return {accountName:accountName.trim(),accountNumber,accepted:true};},
 resume(){try{return send(this,this.data.pending?.needsAccount?{body:this.account()}:undefined);}catch(e){this.setData({formError:e.message});}},
 afterWrite(){return this.reload();},order(){if(this.data.entry)go('/pages/record/index?type=orders&id='+uri(this.data.entry.orderId));}
});
