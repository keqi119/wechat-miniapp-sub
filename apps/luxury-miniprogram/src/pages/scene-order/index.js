const {api,go,act,send,loadScene,sync}=require('../../utils/scene-page');
const {confirm}=require('../../utils/page');
const {scen,uri,quoteCommand}=require('../../services/scenes');
Page({
 data:{entry:null,items:[],loading:true,busy:false,error:'',formError:'',expandedQuote:''},
 clean(){return {entry:null,items:[],pending:null,earlyFinance:null,earlyFinancePending:null,expandedQuote:''};},
 toggleDisclosure(e){
  sync(this);
  const {id,hash}=e.currentTarget.dataset;
  if(!this.data.entry?.quoteCards?.some(q=>q.id===id&&q.commercialHash===hash&&q.disclosure))return;
  this.setData({expandedQuote:this.data.expandedQuote===hash?'':hash});
 },
 onLoad(o){this.id=o.id;this.oid=o.orderId;this.key='scene:'+o.id;},onShow(){return this.reload();},onUnload(){this._disposed=true;},
 reload(){return loadScene(this,async()=>{const pending=api.scenePending(this.key);
 if(pending&&pending.phase!=='refresh')return {pending,entry:null,items:[]};
 const entry=await api.scene(this.id,this.oid),items=await api.sceneChanges(entry);
 if(entry.amendmentProof&&!items.some(a=>a.id===entry.amendmentProof.changeId&&a.quoteId===entry.amendmentProof.quoteId&&a.commercialHash===entry.amendmentProof.commercialHash&&a.effectiveAt))throw Error('已签补充约定与生效记录不一致，请刷新。');
 const earlyFinance=entry.earlyReturnFinanceAvailable?await api.refreshLuxuryEarlyFinance(entry.orderId,entry.id):null;api.resetSceneConflict(this.key,pending);return {entry,items,pending:null,earlyFinance,earlyFinancePending:api.luxuryEarlyFinancePending?.(entry.id)||null};});},
 earlyEvidence(e){return act(this,async live=>{const s=this.data.entry;if(!s||!this.data.earlyFinance?.settlement?.evidence?.some(f=>f.id===e.currentTarget.dataset.id))return;await api.openLuxuryEarlyEvidence(s.orderId,s.id,e.currentTarget.dataset.id);});},
 earlyConfirm(){return act(this,async live=>{const entry=this.data.entry,pending=api.luxuryEarlyFinancePending(entry.id),settlement=this.data.earlyFinance?.settlement;if(pending?.phase==='refresh'){await this.reload();return;}if(!pending){if(!settlement?.canConfirm)return;if(!await confirm('核对场景早还费用',settlement.amountRows.map(r=>r.label+'：'+r.value).join('\n')))return;}if(!live())return;try{await api.confirmLuxuryEarlyFinance(entry.orderId,entry.id,settlement);if(live())await this.reload();}finally{if(live())this.setData({earlyFinancePending:api.luxuryEarlyFinancePending(entry.id)});}});},
 action(e){sync(this);const s=this.data.entry;if(!s||this.data.pending||this.data.error)return;
 const {kind,id}=e.currentTarget.dataset,base=scen+'/'+uri(s.id);let body,path,caption;
 try{
 if(kind==='cancel'){if(!s.canCancel)return;body={revision:s.revision};path=base+'/cancel';caption='确认取消这次场景预约？';}
 else if(kind==='amendment'){const a=this.data.items.find(a=>a.id===id);if(!a?.canConfirm||a.revision!==s.revision)return;
 body={revision:a.revision,quoteId:a.quoteId,commercialHash:a.commercialHash};path=base+'/amendments/'+uri(a.id)+'/confirm';caption='已阅读本次补充约定及费用，确认此版本并进入后续签署流程？';}
 else if(kind==='confirm'||kind==='confirm-return'){
  if(kind==='confirm'&&id!==s.quote?.id)return;
  body=quoteCommand(s,kind==='confirm'?'CONFIRM':'CONFIRM_RETURN');path=base+'/'+kind;
  caption=kind==='confirm'?'用车 '+s.quote.durationText+'，整次合计 '+s.quote.totalText+'。请核对本版费用、交接时间、候选车辆及协议正文，确认继续？':'确认按本次返程方案办理交接？';
 }else return;
 return send(this,{sceneId:s.id,orderId:s.orderId,kind,path,body},caption,()=>{if(kind==='confirm')quoteCommand(s,'CONFIRM');});
 }catch(e){this.setData({formError:e.message});}},
 records(){sync(this);const orderId=api.scenePending(this.key)?.orderId;
  go(orderId?'/pages/record/index?type=orders&id='+uri(orderId):'/pages/catalog/index');},
 afterWrite(){return this.reload();},resume(){return send(this);},
 guarantee(){const s=this.data.entry;if(s?.fulfillmentCaseId)go('/pages/return-guarantee/index?id='+uri(s.id)+'&orderId='+uri(s.orderId));},
 contracts(){if(this.data.entry)go('/pages/electronic-contracts/index?orderId='+uri(this.data.entry.orderId));},
 order(){if(this.data.entry)go('/pages/record/index?type=orders&id='+uri(this.data.entry.orderId));},profile(){go('/pages/profile/index');}
});
