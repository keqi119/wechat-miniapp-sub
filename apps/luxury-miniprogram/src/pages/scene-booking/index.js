const {api,act,go,send,loadScene,openScene,sync}=require('../../utils/scene-page');
const {bookingFees,bookingWindow,when,scen}=require('../../services/scenes');
const daysOptions=Array.from({length:12},(_,i)=>i+3);
function selection(entry,days){
 const canSelectDates=entry?.canRequest||entry?.blockers?.length>0&&entry.blockers.every(item=>item.code==='SCENE_STOCK_UNAVAILABLE');
 return {entry,fees:bookingFees(entry?.bookingPricing,days),checkedDates:null,canSelectDates:!!canSelectDates};
}
Page({
 data:{loading:true,daysOptions,days:3,busy:false,error:'',formError:''},
 clean(){return {...selection(null,3),scope:null,records:[],otherPending:false,offerFailed:false,offers:[],orders:[],order:null,days:3,date:'',time:'',address:'',endText:'',pending:null,submitted:null};},
 onLoad(o){this.id=o.id;this.initialOrderId=o.orderId;this.direct=o.from==='maincar';this.key='booking';},
 onShow(){this._shown=true;return this.reload();},
 onHide(){this._shown=false;},
 onUnload(){this._shown=false;this._disposed=true;},
 async readOrder(pending){
  const id=this.initialOrderId;
  if(!id)throw Error('请从本人的主驾订单进入。');
  const main=await api.getMainCarOrder(id);
  if(main.id!==id||main.orderId!==id||!main.activeSince||!Number.isFinite(Date.parse(main.activeSince)))
   throw Error('未能核对本单首次交车记录，请返回主驾订单。');
  const seen=new Set();
  const records=(await api.scenes(id)).map(row=>{
   if(!row.id||row.orderId!==id||seen.has(row.id))throw Error('换用记录与本单不符，请重新读取。');
   seen.add(row.id);
   const {startText,endText,statusText,returnStatusText}=row;
   return {id:row.id,orderId:id,startText,endText,statusText,returnStatusText};
  });
  const data={...this.clean(),authenticated:true,scope:id,records};
  if(pending&&pending.orderId!==id)return {...data,otherPending:true};
  if(pending&&pending.phase!=='refresh')return {...data,pending};
  const eligible=main.phase==='ACTIVE'&&(!main.usage||main.usage.status==='ACTIVE'&&!main.usage.requestedReturnDate);
  if(!eligible)return data;
  let order,offers;
  try{
   order=(await api.sceneOrders()).find(row=>row.id===id);
   if(!order)return data;
   offers=await api.sceneOrderOffers(id);
  }catch(error){
   if([401,403].includes(error?.statusCode)||['AUTH_REQUIRED','SESSION_EXPIRED','SESSION_CHANGED','UNAUTHORIZED'].includes(error?.code))throw error;
   return {...data,offerFailed:true};
  }
  // The verified order owns the form. Stock checks always expire on a fresh read.
  const carry=this.data.scope===id&&this.data.order?.id===id&&!this.data.submitted;
  const prior=this.data,{days,date,time,address,endText}=prior;
  const entry=offers.find(v=>v.id===(pending?.offerId||(carry?prior.entry?.id:null)))||null;
  if(pending)api.resetSceneConflict(this.key,pending);
  return {...data,order,orders:[order],offers,...(carry?{days,date,time,address,endText}:{}),...selection(entry,carry?days:3)};
 },
 details(e){
  sync(this);
  if(!this._shown||!this.direct||this.data.busy||this.data.loading||this.data.error)return;
  const row=this.data.records.find(v=>v.id===e.currentTarget.dataset.id&&v.orderId===this.initialOrderId);
  if(row)openScene(row);
 },
 changeOffer(){
  sync(this);
  if(this.data.busy||this.data.loading||this.data.error||this.data.pending)return;
  this.setData({...selection(null,this.data.days),formError:''});
 },
 reload(selectedId){
 this._readId=(this._readId||0)+1;
 return loadScene(this,async()=>{
 const pending=api.scenePending(this.key),authenticated=api.getContext().authenticated;
 if(!authenticated)return {...this.clean(),authenticated};
 if(this.direct)return this.readOrder(pending);
 if(pending&&pending.phase!=='refresh')return {pending,authenticated,entry:null,offers:[]};
 const selected=pending?.orderId||(typeof selectedId==='string'?selectedId:null)||this.data.order?.id||this.initialOrderId;
 const orders=await api.sceneOrders();
 const order=selected?orders.find(row=>row.id===selected)||null:orders.length===1?orders[0]:null;
 const offers=order?await api.sceneOrderOffers(order.id):[];
 const requested=pending?.offerId||this.data.entry?.id||this.id;
 const entry=offers.find(row=>row.id===requested)||null;
 api.resetSceneConflict(this.key,pending);
 return {...selection(entry,this.data.days),pending:null,offers,orders,order,authenticated};});},
 selectOrder(e){sync(this);if(this.direct||this.data.busy||this.data.pending)return;
 const order=this.data.orders.find(row=>row.id===e.detail.value);
 if(!order||order.id===this.data.order?.id)return;
  this.setData({...selection(null,3),offers:[],order,days:3,date:'',time:'',address:'',endText:'',loading:true,formError:''});
  return this.reload(order.id);
 },
 selectOffer(e){
  sync(this);
  if(this.data.busy||this.data.loading||this.data.error||!this.data.order)return;
  const entry=this.data.offers.find(row=>row.id===e.currentTarget.dataset.id);
  if(!entry)return;
  this.setData({...selection(entry,this.data.days),formError:''});
 },
 field(e){sync(this);if(this.data.pending||this.data.busy)return;
 const k=e.currentTarget.dataset.field;if(!['days','date','time','address'].includes(k))return;
 const value=k==='days'?daysOptions[Number(e.detail.value)]:e.detail.value;
 if(k==='days'&&!value)return;
 this.setData({[k]:value,...(k==='address'?{}:{checkedDates:null}),...(k==='days'?{fees:bookingFees(this.data.entry?.bookingPricing,value)}:{})});
 const {date,time,days}=this.data;if(date&&time){try{this.setData({endText:when(bookingWindow(date,time,days).endAt)});}catch(e){this.setData({endText:'',formError:e.message});}}},
 checkDates(){return act(this,async live=>{
  const {entry,order,date,time,days,canSelectDates}=this.data;
  if(!canSelectDates||!entry||!order||!date||!time)return;
  const readId=this._readId,window=bookingWindow(date,time,days);
  const inventoryThroughDate=when(new Date(Date.parse(window.endAt)-1)).slice(0,10);
  const rows=await api.sceneOrderOffers(order.id,{inventoryFromDate:date,inventoryThroughDate});
  if(!live()||!this._shown||readId!==this._readId||this.data.order?.id!==order.id||this.data.entry?.id!==entry.id||this.data.date!==date||this.data.time!==time||this.data.days!==days)return;
  const offer=rows.find(row=>row.id===entry.id),earliest=offer?.inventory?.earliestBookableDate;
  if(!offer || !selection(offer,days).canSelectDates){
   this.setData({...selection(offer||null,days),offers:rows,formError:offer?'':'本次换用范围已更新，请重新选择车型。'});
   return;
  }
  const ready=!!(offer?.canRequest&&earliest===date);
  this.setData({...selection(offer,days),offers:rows,formError:'',checkedDates:{ready,message:ready?'该日期有候选车源，运营将核对完整用车时段。':earliest?'可查询其他起始日期，例如 '+earliest+'。':'该时段暂无可用车辆，请调整日期。'}});
 });},
 submit(){sync(this);const readId=this._readId;const {entry,order,address,date,time,days,submitted,checkedDates}=this.data;
 if(!this._shown||this.data.busy||this.data.pending||this.data.otherPending||this.data.loading||this.data.error||submitted||!entry||!(checkedDates?checkedDates.ready:entry.canRequest)||!order||!address?.trim())return this.setData({formError:'请核对可预约车型、在用订阅和交接地址。'});
 try{return send(this,{kind:'create',path:scen,body:{orderId:order.id,revision:order.revision,sceneOfferVersionId:entry.id,address:address.trim(),...bookingWindow(date,time,days)}},'申请提交后由运营核对档期并发报价，收到确认后再安排交接。',()=>this.validateRequest(order,entry,readId));}catch(e){this.setData({formError:e.message});}},
 records(){sync(this);go('/pages/catalog/index');},
 validateRequest(order,entry,readId){
  const pending=api.scenePending(this.key);
  if(pending){
   this.setData({otherPending:!!(this.direct&&pending.orderId!==this.initialOrderId)});
   throw Error('有预约操作待核对，请先查看原请求。');
  }
  if(!this._shown||this._readId!==readId||this.data.loading||this.data.error||this.data.order?.id!==order.id||
    this.data.order.revision!==order.revision||this.data.entry?.id!==entry.id||
    (this.direct&&order.id!==this.initialOrderId))throw Error('订单或车型已变化，请重新核对。');
 },
 resume(){
  sync(this);
  if(!this._shown||this.data.busy||this.data.loading||this.data.error||this.data.otherPending)return;
  const current=api.scenePending(this.key),shown=this.data.pending;
  if(!current||!shown||current.commandKey!==shown.commandKey||current.orderId!==shown.orderId||
    current.phase!==shown.phase||this.direct&&current.orderId!==this.initialOrderId){
   this.setData({formError:'原请求已变化，请重新读取后核对。'});return;
  }
  return send(this);
 },
 afterWrite(row){
  if(this.direct&&row?.orderId!==this.initialOrderId)throw Error('预约回执与本单不符，请重新核对。');
  const receipt={id:row.id,orderId:row.orderId};
  this.setData({submitted:receipt});
  if(this._shown)openScene(receipt);
 },
 progress(){
  sync(this);
  if(this._shown&&(!this.direct||this.data.submitted?.orderId===this.initialOrderId))openScene(this.data.submitted);
 },
 profile(){go('/pages/profile/index');}
});
