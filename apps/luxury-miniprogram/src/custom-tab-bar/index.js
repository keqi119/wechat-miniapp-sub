const {tabs,navigation}=require('../utils/tab-navigation');
const {swipe}=require('../utils/tab-swipe');
Component({
 data:{items:tabs,selected:0},
 lifetimes:{
  attached(){
   this.unsubscribe=navigation.subscribe(selected=>{
    if(selected!==this.data.selected)this.setData({selected});
   });
  },
  detached(){
   this.unsubscribe?.();
   this.touch=null;
  },
 },
 methods:{
  start(e){
   if(e.touches?.length===1)navigation.beginPress();
   this.touch=swipe(e);
   this.origin=navigation.selected();
  },
  move(e){this.touch?.move(e);},
  stop(e){
   const step=this.touch?.end(e);this.touch=null;
   if(step&&this.origin===navigation.selected())navigation.swipe(step);
  },
  cancel(){this.touch=null;},
  onTap(e){navigation.tap(Number(e.currentTarget.dataset.index));},
 },
});
