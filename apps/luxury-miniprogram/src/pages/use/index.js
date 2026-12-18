const {syncDriveInset}=require('../../utils/drive');
const service = require('../../services/index');
const { load, go, loadSession, sameLoadSession } = require('../../utils/page');
const {dashboardView}=require('../../utils/maincar');
Page({
  onLoad:syncDriveInset,onResize:syncDriveInset,
  data:{rotations:[],expiries:[],rotationFailed:false,direct:null,directError:false,segmentedSubscriptions:[],entry:null,subscription:null,bill:null,pending:null,loading:true,error:'',authenticated:false},
  onShow(){return Promise.all([this.reload(),this.refreshRotations()]);},
  onHide(){this.noticeSeq++;this.noticeOwner=null;this.setData({direct:null,directError:false,rotations:[],expiries:[],rotationFailed:false});},
  onUnload(){this._disposed=true;this.noticeSeq++;},
  async refreshRotations(){
    const seq=this.noticeSeq=(this.noticeSeq||0)+1,owner=service.blindBoxRequestOwner?.();
    this.noticeOwner=null;
    this.setData({rotations:[],expiries:[],rotationFailed:false});
    if(!owner)return;
    const active=()=>!this._disposed&&seq===this.noticeSeq&&owner===service.blindBoxRequestOwner();
    try{
      const {items:rotations,expiryItems:expiries,expiryError}=await service.getDrawNotices();
      if(active()){this.noticeOwner=owner;this.setData({rotations,expiries,rotationFailed:!!expiryError});}
    }catch(e){if(active()&&e?.statusCode!==404&&e?.code!=='NOT_FOUND')this.setData({rotationFailed:true});}
  },
  openExpiry(e){
    if(!this.noticeOwner||this.noticeOwner!==service.blindBoxRequestOwner())return;
    const row=this.data.expiries.find(n=>n.orderId===e.currentTarget.dataset.orderId);
    if(row)go('/exchange/months/index?orderId='+encodeURIComponent(row.orderId));
  },
  openRotation(e){
    if(!this.noticeOwner||this.noticeOwner!==service.blindBoxRequestOwner())return;
    const r=this.data.rotations.find(row=>row.id===e.currentTarget.dataset.id);
    if(r)go('/pages/blind-box-allocation/index?orderId='+encodeURIComponent(r.orderId)+'&allocationId='+encodeURIComponent(r.allocationId)+'&revision='+r.revision);
  },
  reload(){this.setData({scene:null,pending:null});return load(this,async()=>{
    const authenticated=service.getContext().authenticated;
    if(!authenticated)return {authenticated,direct:null,directError:false,subscription:null,segmentedSubscriptions:[],bill:null,entry:null,pending:null};
    const stamp=loadSession();
    const [dash,first,segmentedSubscriptions,inbox]=await Promise.all([service.getDashboard(),service.getMainCarRequests(),service.getLuxurySubscriptions(),
      service.getMainCarOrders?.().catch(e=>e?.statusCode===404?null:{failed:true})]);
    const direct=inbox?.items?.find(r=>!['ACTIVE','PAUSED','REJECTED','CANCELLED','EXPIRED','COMPLETED'].includes(r.phase))||null;
    const sub=dash.subscription,entry=first.items[0]||null;
    const pending=service.mainCarPending('submit');
    let match=null,page=first;
    while(sub && sameLoadSession(stamp,loadSession())){
      match=page.items.find(row=>row.application?.order?.id===sub.id);
      if(match || page.page*page.pageSize>=page.total || !page.items.length)break;
      page=await service.getMainCarRequests(page.page+1);
    }
    const history=match?await service.scenes(sub.id):[];
    const scene=history.find(s=>!s.closedAt)||history[0]||null;
    const subscription=match?dashboardView(match,sub):null;
    if(scene&&subscription){
      subscription.endDate=scene.serviceEndText;
      if(scene.mainText){subscription.modelText=scene.mainText;subscription.yearsText=scene.effectiveMainCarSnapshot?.conditionStandard||'';}
    }
    return {authenticated,direct,directError:!!inbox?.failed,segmentedSubscriptions,scene,entry:match||entry,pending:pending?{id:pending.body.offerVersionId}:null,subscription:segmentedSubscriptions.some(s=>s.orderId===subscription?.id)?null:subscription,bill:match && dash.bill?.orderId===sub.id?dash.bill:null};
  },{clearOnError:['direct','directError','subscription','segmentedSubscriptions','entry','bill','pending']});},
  openProfile(){go('/pages/profile/index');},
  blindBoxProgress(){go('/pages/blind-box-progress/index');},
  directProgress(){go('/pages/direct/order/index'+(this.data.direct?'?id='+encodeURIComponent(this.data.direct.id):''));},
  progress(){go('/pages/maincar-progress/index'+(this.data.entry?'?id='+encodeURIComponent(this.data.entry.id):''));},
  resume(){if(this.data.pending)go('/pages/maincar-application/index?id='+encodeURIComponent(this.data.pending.id));},
  order(e){const id=e?.currentTarget?.dataset?.id||this.data.subscription?.id;if(id&&(this.data.subscription?.id===id||this.data.segmentedSubscriptions.some(s=>s.orderId===id)))go('/pages/record/index?type=orders&id='+encodeURIComponent(id));},
  bookScene(e){
    const id=e.currentTarget.dataset.id;
    const {subscription,segmentedSubscriptions,scene}=this.data;
    if(!id)return;
    const eligible=subscription?.id===id&&subscription.canBrowseScenes&&(!scene||scene.closedAt);
    const active=segmentedSubscriptions?.some(s=>s.orderId===id&&s.currentSegment?.status==='ACTIVE'&&(!s.monthly||s.monthly.status==='ACTIVE'));
    if(eligible||active)go('/pages/scene-booking/index?orderId='+encodeURIComponent(id));
  },
  sceneDetail(){const s=this.data.scene;if(s)go('/pages/scene-order/index?id='+encodeURIComponent(s.id)+'&orderId='+encodeURIComponent(s.orderId));},
  history(){go('/pages/catalog/index');},
  bills(){go('/pages/records/index?type=bills');},
  browse(){go('/pages/home/index');}
});
