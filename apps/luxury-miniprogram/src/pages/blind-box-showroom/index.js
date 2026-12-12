const service=require('../../services/index');
const {drawPoster}=require('../../services/showroom');
const {load,go}=require('../../utils/page');
Page({
 data:{items:[],loading:true,error:'',drawPoster},
 onShow(){return this.reload();},
 onUnload(){this._disposed=true;},
 reload(){return load(this,async()=>{
  try{
   const {items}=await service.getBlindBoxPackages();
   return {unopened:false,items:items.map(item=>({...item,displayName:item.name.replace(/盲盒/g,'随机抽卡')}))};
  }catch(error){
   if(error.statusCode===404)return {unopened:true,items:[]};
   throw error;
  }
 },{clearOnError:['items']});},
 open(event){const id=event.currentTarget.dataset.id;if(this.data.items?.some(p=>p.id===id))go('/pages/blind-box-package/index?id='+encodeURIComponent(id));}
});
