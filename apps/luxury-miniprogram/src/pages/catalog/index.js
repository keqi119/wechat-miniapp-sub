const {syncDriveInset}=require('../../utils/drive');
const {api,loadScene,go,openScene,sync}=require('../../utils/scene-page');
const {navigation}=require('../../utils/tab-navigation');
Page({
  onLoad:syncDriveInset,onResize:syncDriveInset,
 data:{items:[],orders:[],order:null,records:[],loading:true,error:''},
 clean(){return {items:[],orders:[],order:null,records:[],pending:null};},
 onShow(){navigation.onShow(this,1);return this.reload();},onHide(){navigation.onHide(this);},onUnload(){this._disposed=true;navigation.onHide(this);},
 reload(selectedId){return loadScene(this,async()=>{
  if(!api.getContext().authenticated)return {...this.clean(),items:await api.sceneOffers(),authenticated:false};
  const [orders,records]=await Promise.all([api.sceneOrders(),api.scenes()]);
  const selected=typeof selectedId==='string'?selectedId:this.data.order?.id;
  const order=orders.find(row=>row.id===selected)||(orders.length===1?orders[0]:null);
  const items=order?await api.sceneOrderOffers(order.id):[];
  return {orders,order,items,records,authenticated:true,pending:api.scenePending('booking')};
 });},
 selectOrder(e){
  sync(this);
  const order=this.data.orders.find(row=>row.id===e.detail.value);
  if(!order||order.id===this.data.order?.id)return;
  this.setData({items:[],order,loading:true});
  return this.reload(order.id);
 },
 book(e){
  sync(this);
  const {id}=e.currentTarget.dataset,{order,items,loading,error}=this.data;
  if(loading||error||!order||!items.some(item=>item.id===id))return;
  go('/pages/scene-booking/index?id='+encodeURIComponent(id)+'&orderId='+encodeURIComponent(order.id));
 },
 resume(){
  sync(this);
  const pending=this.data.pending;
  if(pending)go('/pages/scene-booking/index?id='+encodeURIComponent(pending.offerId||'')+'&orderId='+encodeURIComponent(pending.orderId||''));
 },
 details(e){openScene(this.data.records.find(s=>s.id===e.currentTarget.dataset.id));},
 profile(){go('/pages/profile/index');},browse(){go('/pages/home/index');}
});
