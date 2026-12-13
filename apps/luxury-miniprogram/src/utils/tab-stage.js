const {swipe}=require('./tab-swipe');
const sameAccount=(a,b)=>a?.token===b?.token&&a?.customerId===b?.customerId;

// The four native entry routes remain valid for deep links. Within an entry,
// the panels share one WebView and keep independent data and scroll positions.
function makeStage(entry,factories,nav,session){
 const page={
  data:{currentTab:entry,t0:null,t1:null,t2:null,t3:null},
  onLoad(){
   this.panels=[];
   this.owner=session();
   this.gesture=null;
  },
  initPanel(i){
   const ctrl=factories[i]();
   const name='t'+i;
   this.panels[i]=ctrl;
   // Only data is bridged. Session guards and request sequence numbers remain
   // in JS. Reject any callback from a controller retired on logout or unload.
   ctrl.setData=(update,callback)=>{
    if(this.panels[i]!==ctrl||ctrl._disposed)return;
    const patch={};
    for(const [k,value] of Object.entries(update)){
     ctrl.data[k]=value;
     patch[name+'.'+k]=value;
    }
    this.setData(patch,callback&&(()=>{if(this.panels[i]===ctrl)callback();}));
   };
   this.setData({[name]:{...ctrl.data}});
   ctrl.onLoad?.();
   return ctrl;
  },
  clearPanels(){
   const previous=this.panels;
   this.panels=[];
   for(const ctrl of previous){
    if(!ctrl)continue;
    ctrl._disposed=true;
    ctrl.onUnload?.();
   }
  },
  syncAccount(){
   const next=session();
   if(!sameAccount(this.owner,next)){
    this.clearPanels();
    this.setData({t0:null,t1:null,t2:null,t3:null});
    this.owner=next;
   }
  },
  onShow(){
   this.shown=true;
   this.syncAccount();
   const next=nav.resume(entry,this.data.currentTab,this);
   nav.mount(this,next);
   if(next!==this.data.currentTab)this.setData({currentTab:next});
   const ctrl=this.panels[next]||this.initPanel(next);
   return ctrl.onShow();
  },
  onHide(){
   if(!this.shown)return;
   this.shown=false;this.touchCancel();
   nav.detach(this);
   this.panels[this.data.currentTab]?.onHide?.();
  },
  onUnload(){this.onHide();nav.retire(this);this.clearPanels();this.owner=null;},
  onResize(e){for(const c of this.panels)c?.onResize?.(e);},
  openTab(i){
   const from=this.data.currentTab;
   if(!this.shown||!factories[i]||from===i)return;
   this.touchCancel();
   this.panels[from]?.onHide?.();
   this.syncAccount();
   const ctrl=this.panels[i]||this.initPanel(i);
   this.setData({currentTab:i});
   nav.select(i);
   return ctrl.onShow();
  },
  coverStart(e){
   // Only the last card can hand off to Scene. Capture BEFORE the inner
   // swiper changes current so the gesture that reaches it cannot switch twice.
   const home=this.panels[0]?.data;
   const last=home?.slides?.length>0&&home.current===home.slides.length-1;
   if(last)this.touchStart(e);
   else this.touchCancel();
  },
  touchStart(e){
   this.touchCancel();
   if(!this.shown||(!this.data.currentTab&&this.panels[0]?.data.choices?.length))return;
   this.gesture=swipe(e);
  },
  touchMove(e){this.gesture?.move(e);},
  touchCancel(){this.gesture?.cancel();this.gesture=null;},
  touchEnd(e){
   const step=this.gesture?.end(e);this.gesture=null;
   if(this.shown&&step)nav.swipe(step);
  },
 };
 factories.forEach((create,i)=>{
  for(const [key,fn] of Object.entries(create())){
   if(typeof fn!=='function'||/^on(Load|Show|Hide|Resize|Unload)$/.test(key))continue;
   page['t'+i+'_'+key]=function(e){
    if(this.shown&&this.data.currentTab===i&&this.panels[i])return this.panels[i][key](e);
   };
  }
 });
 return page;
}
module.exports={makeStage};
