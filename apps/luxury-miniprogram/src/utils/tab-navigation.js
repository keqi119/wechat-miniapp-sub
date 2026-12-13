const tabs=[
 {path:'/pages/home/index',text:'主驾',icon:'home'},
 {path:'/pages/catalog/index',text:'场景',icon:'car'},
 {path:'/pages/use/index',text:'用车',icon:'key'},
 {path:'/pages/mine/index',text:'我的',icon:'person'},
];
const readStack=()=>typeof getCurrentPages==='function'?getCurrentPages():[];
function createNavigation(now=Date.now,pages=readStack,pop=options=>wx.navigateBack(options)){
 const mounted=new WeakSet();
 let pending=null;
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
  mount(page,initial){mounted.add(page);host=page;suppressTapUntil=0;select(initial);},
  detach(page){if(host===page)host=null;},
  retire(page){mounted.delete(page);if(pending?.target===page)pending=null;},
  subscribe(listener){listeners.add(listener);listener(index);return ()=>listeners.delete(listener);},
  select,request,selected:()=>index,
  // A new finger-down identifies a real tap even before the prior swipe
  // would have finished sending its synthetic tap.
  beginPress(){suppressTapUntil=0;},
  tap(i){if(now()>=suppressTapUntil)request(i);},
  swipe(step){
   if(Math.abs(step)!==1)return;
   request(index+step);
   // Synchronous work in openTab can outlast the guard on a busy device.
   // Start the window when the gesture handler returns to the event loop.
   suppressTapUntil=now()+280;
  },
  open(path){
   const i=tabs.findIndex(tab=>tab.path===path);
   if(i<0)return false;
   if(host){request(i);return true;}
   // A tab can be displayed by any of our four entry routes. Return to
   // the actual live entry beneath the detail pages, not a new WebView.
   const stack=pages(),target=stack[0],from=stack[stack.length-1];
   if(stack.length>1&&mounted.has(target)){
    if(pending?.target===target&&pending.from===from)return true;
    const job=pending={target,from,index:i};
    const fail=()=>{
     if(pending!==job)return;
     pending=null;
     if(typeof wx!=='undefined')wx.showToast?.({title:'返回失败，请重试',icon:'none'});
    };
    try{pop({delta:stack.length-1,fail});}catch(_){fail();}
    return true;
   }
   // Direct links may have no tab below them. Use native switchTab then.
   returnTab=i;return false;
  },
  resume(entry,last,page){
   const result=pending&&pending.target===page?pending.index:(returnTab===entry?entry:last);
   pending=null;returnTab=-1;
   return result;
  },
  cancelReturn(){returnTab=-1;},
 };
}
module.exports={tabs,createNavigation,navigation:createNavigation()};
