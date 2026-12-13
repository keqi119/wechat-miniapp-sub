const tabs=[
 {path:'/pages/home/index',text:'主驾',icon:'home'},
 {path:'/pages/catalog/index',text:'场景',icon:'car'},
 {path:'/pages/use/index',text:'用车',icon:'key'},
 {path:'/pages/mine/index',text:'我的',icon:'person'},
];
function createNavigation(now=Date.now){
 let host=null,index=0,suppressTapUntil=0,returnTab=-1;
 const listeners=new Set();
 const valid=i=>Number.isInteger(i)&&i>=0&&i<tabs.length;
 function select(i){
  if(!valid(i))return;
  index=i;
  listeners.forEach(update=>update(i));
 }
 function request(i){
  if(host&&valid(i)&&index!==i)host.openTab(i);
 }
 return {
  mount(page,initial){host=page;suppressTapUntil=0;select(initial);},
  detach(page){if(host===page)host=null;},
  subscribe(listener){listeners.add(listener);listener(index);return ()=>listeners.delete(listener);},
  select,request,selected:()=>index,
  // A new finger-down identifies a real tap even before the prior swipe
  // would have finished sending its synthetic tap.
  beginPress(){suppressTapUntil=0;},
  tap(i){if(now()>=suppressTapUntil)request(i);},
  swipe(step){
   if(Math.abs(step)!==1)return;
   suppressTapUntil=now()+280;
   request(index+step);
  },
  open(path){
   const i=tabs.findIndex(tab=>tab.path===path);
   if(i<0)return false;
   if(host){request(i);return true;}
   // A detail page still uses the platform's normal return-to-tab action.
   // A previously mounted entry may have displayed a different section.
   returnTab=i;return false;
  },
  resume(entry,last){
   const index=returnTab===entry?entry:last;
   returnTab=-1;
   return index;
  },
  cancelReturn(){returnTab=-1;},
 };
}
module.exports={tabs,createNavigation,navigation:createNavigation()};
