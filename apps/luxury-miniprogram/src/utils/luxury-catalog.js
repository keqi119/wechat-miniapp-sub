const service=require('../services/index');
const {load,go}=require('./page');
const {navigation}=require('./tab-navigation');
function catalogPage(tab){return {
 data:{loading:true,error:'',items:[],authenticated:false,page:1,total:0},
 onShow(){navigation.onShow(this,tab);return this.reload();},onHide(){navigation.onHide(this);},onUnload(){navigation.onHide(this);this._disposed=true;this._loadRevision=(this._loadRevision||0)+1;},
 reload(){return load(this,async()=>({...await service.getLuxuryPackages(this.data.page),authenticated:service.getContext().authenticated}));},
 async onPullDownRefresh(){try{await this.reload();}finally{wx.stopPullDownRefresh();}},
 previous(){if(this.data.page>1){this.setData({page:this.data.page-1});return this.reload();}},next(){if(this.data.page*20<this.data.total){this.setData({page:this.data.page+1});return this.reload();}},openPackage(e){go('/pages/luxury-package/index?id='+encodeURIComponent(e.currentTarget.dataset.id));},
 openProgress(){go('/pages/luxury-progress/index');},openProfile(){go('/pages/profile/index');},
};}
module.exports={catalogPage};
