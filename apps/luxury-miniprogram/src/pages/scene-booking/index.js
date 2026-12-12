const {api,act,go,send,loadScene,openScene,sync}=require('../../utils/scene-page');
const {bookingFees,bookingWindow,when,scen}=require('../../services/scenes');
const daysOptions=Array.from({length:12},(_,i)=>i+3);
function selection(entry,days){
 const canSelectDates=entry?.canRequest||entry?.blockers?.length>0&&entry.blockers.every(item=>item.code==='SCENE_STOCK_UNAVAILABLE');
 return {entry,fees:bookingFees(entry?.bookingPricing,days),checkedDates:null,canSelectDates:!!canSelectDates};
}
Page({
 data:{loading:true,daysOptions,days:3,busy:false,error:'',formError:''},
 clean(){return {...selection(null,3),offers:[],orders:[],order:null,days:3,date:'',time:'',address:'',endText:'',pending:null,submitted:null};},
 onLoad(o){this.id=o.id;this.initialOrderId=o.orderId;this.key='booking';},onShow(){return this.reload();},onUnload(){this._disposed=true;},
 reload(selectedId){return loadScene(this,async()=>{
 const pending=api.scenePending(this.key),authenticated=api.getContext().authenticated;
 if(pending&&pending.phase!=='refresh')return {pending,authenticated,entry:null,offers:[]};
 if(!authenticated)return {...this.clean(),authenticated};
 const selected=pending?.orderId||(typeof selectedId==='string'?selectedId:null)||this.data.order?.id||this.initialOrderId;
 const orders=await api.sceneOrders();
 const order=selected?orders.find(row=>row.id===selected)||null:orders.length===1?orders[0]:null;
 const offers=order?await api.sceneOrderOffers(order.id):[];
 const requested=pending?.offerId||this.data.entry?.id||this.id;
 const entry=offers.find(row=>row.id===requested)||null;
 api.resetSceneConflict(this.key,pending);
 return {...selection(entry,this.data.days),pending:null,offers,orders,order,authenticated};});},
 selectOrder(e){sync(this);if(this.data.busy||this.data.pending)return;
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
  const window=bookingWindow(date,time,days);
  const inventoryThroughDate=when(new Date(Date.parse(window.endAt)-1)).slice(0,10);
  const rows=await api.sceneOrderOffers(order.id,{inventoryFromDate:date,inventoryThroughDate});
  if(!live()||this.data.order?.id!==order.id||this.data.entry?.id!==entry.id||this.data.date!==date||this.data.time!==time||this.data.days!==days)return;
  const offer=rows.find(row=>row.id===entry.id),earliest=offer?.inventory?.earliestBookableDate;
  if(!offer || !selection(offer,days).canSelectDates){
   this.setData({...selection(offer||null,days),offers:rows,formError:offer?'':'本次换用范围已更新，请重新选择车型。'});
   return;
  }
  const ready=!!(offer?.canRequest&&earliest===date);
  this.setData({...selection(offer,days),offers:rows,formError:'',checkedDates:{ready,message:ready?'该日期有候选车源，运营将核对完整用车时段。':earliest?'可查询其他起始日期，例如 '+earliest+'。':'该时段暂无可用车辆，请调整日期。'}});
 });},
 submit(){sync(this);const {entry,order,address,date,time,days,submitted,checkedDates}=this.data;
 if(this.data.loading||this.data.error||submitted||!entry||!(checkedDates?checkedDates.ready:entry.canRequest)||!order||!address?.trim())return this.setData({formError:'请核对可预约车型、在用订阅和交接地址。'});
 try{return send(this,{kind:'create',path:scen,body:{orderId:order.id,revision:order.revision,sceneOfferVersionId:entry.id,address:address.trim(),...bookingWindow(date,time,days)}},'申请提交后由运营核对档期并发报价，收到确认后再安排交接。');}catch(e){this.setData({formError:e.message});}},
 records(){sync(this);go('/pages/catalog/index');},
 resume(){return send(this);},afterWrite(row){this.setData({submitted:row});openScene(row);},progress(){openScene(this.data.submitted);},profile(){go('/pages/profile/index');}
});
