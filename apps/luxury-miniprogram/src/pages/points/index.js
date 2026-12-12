const service=require('../../services/index');
const {go}=require('../../utils/page');

const empty={points:null,loading:false,loadingMore:false,authRequired:false,error:'',historyError:'',showAllExpiry:false};

Page({
  data:{...empty,loading:true},
  onShow(){
    this.visible=true;
    return this.reload();
  },
  onHide(){
    this.invalidateView();
    this.setData(empty);
  },
  onUnload(){
    this.invalidateView();
  },
  invalidateView(){
    this.visible=false;
    this.generation=(this.generation||0)+1;
    this.owner=null;
    this.minimumRevision=0;
  },
  stillCurrent(generation,owner){
    if(!this.visible||generation!==this.generation)return false;
    const active=service.luxuryPointsOwner();
    if(active===owner)return true;
    this.owner=active;
    this.minimumRevision=0;
    this.setData({...empty,authRequired:!active,error:active?'登录账户已切换，请重新读取。':''});
    return false;
  },
  async reload(){
    if(!this.visible)return;
    const owner=service.luxuryPointsOwner();
    this.generation=(this.generation||0)+1;
    const generation=this.generation;
    if(this.owner!==owner)this.minimumRevision=0;
    this.owner=owner;
    this.setData({...empty,loading:!!owner,authRequired:!owner});
    if(!owner)return;
    try{
      const points=await service.getLuxuryPoints();
      if(!this.stillCurrent(generation,owner))return;
      if(points.revision<(this.minimumRevision||0))throw Error('积分版本已变化，请重新读取。');
      this.minimumRevision=points.revision;
      this.setData({points,loading:false});
    }catch(error){
      if(this.stillCurrent(generation,owner))this.setData({loading:false,error:error.message||'积分暂时无法读取，请重试。'});
    }
  },
  async loadMore(){
    const {points,loadingMore}=this.data;
    if(!points||loadingMore||points.nextBeforeRevision===null||!this.stillCurrent(this.generation,this.owner))return;
    const owner=this.owner,generation=this.generation;
    this.setData({loadingMore:true,historyError:''});
    try{
      const older=await service.getLuxuryPoints(points.nextBeforeRevision);
      if(!this.stillCurrent(generation,owner))return;
      if(older.revision!==points.revision){
        this.minimumRevision=Math.max(this.minimumRevision,older.revision);
        this.setData({...empty,error:'积分记录已变化，请重新读取。'});
        return;
      }
      const seen=new Set(points.events.map(event=>event.id));
      if(older.events.some(event=>seen.has(event.id)))throw Error('积分流水有重复，请重试加载。');
      this.setData({points:{...older,events:points.events.concat(older.events)},loadingMore:false});
    }catch(error){
      if(this.stillCurrent(generation,owner))this.setData({loadingMore:false,historyError:error.message||'积分流水暂时无法读取，请重试。'});
    }
  },
  toggleExpiry(){
    if(this.stillCurrent(this.generation,this.owner))this.setData({showAllExpiry:!this.data.showAllExpiry});
  },
  openProfile(){
    go('/pages/profile/index');
  },
});
