import type {ModuleNavigation,ModuleView} from './modules/navigation';

export const lineLabels={ev:'电车订阅',maincar:'豪车主驾订阅',draw:'豪车抽卡订阅',legacy:'历史豪车',unclassified:'待分类'};
export type OrderLine=keyof typeof lineLabels;
export const formalMain='orders?line=maincar&tab=orders';
export const mainIntake='orders?line=maincar';
export const drawIntake='luxury-applications?line=draw';
export function orderLocation(hash:string){
 const [route,raw]=hash.replace(/^#/,'').split('?'),params=new URLSearchParams(raw);
 if(!['orders','applications','luxury-maincar-requests','luxury-applications'].includes(route))return;
 const value=params.get('line');
 const line:OrderLine=route==='luxury-maincar-requests'?'maincar':route==='luxury-applications'?(value==='draw'?'draw':'legacy'):
  value&&Object.hasOwn(lineLabels,value)?value as OrderLine:'ev';
 const formal=route==='orders'&&(line!=='maincar'||params.get('tab')==='orders'||params.has('record'));
 return {route,line,formal,params};
}
export function lineForKind(value:unknown):OrderLine{
 switch(value){
  case 'STANDARD_SUBSCRIPTION':return 'ev';
  case 'LUXURY_MAINCAR':return 'maincar';
  case 'LUXURY_BLIND_BOX':return 'draw';
  case 'LUXURY_LEGACY':return 'legacy';
  default:return 'unclassified';
 }
}
export function formalHref(line:OrderLine){return line==='maincar'?formalMain:'orders?line='+line;}
export function orderTabKey(hash:string,tabs:ModuleView[]){
 const state=orderLocation(hash);
 if(state&&tabs.length)return tabs.find(v=>v.label===(state.formal?'正式订单':'申请'))?.key??tabs[0].key;
}

type Presentation={navigation:ModuleNavigation[];selectedRoute:string;tabs:ModuleView[];label?:string;archives?:ModuleView[]};
const supporting=[
 {label:'车辆交接',routes:['handovers','handover-tasks']},
 {label:'客户服务',routes:['services','notifications']}
];
// Routes keep their original grants. The grouped menu and tab targets are
// computed only from the caller's authorized views, including read-only roles.
export function orderNavigation(nav:ModuleNavigation[],hash:string,prior:Presentation):Presentation{
 const allowed=new Map(nav.find(m=>m.key==='orders')?.views.map(v=>[v.key,v]));
 if(!allowed.size)return prior;
 const location=orderLocation(hash);
 const order=allowed.get('orders'),app=allowed.get('applications'),mc=allowed.get('luxury-maincar-requests'),draw=allowed.get('luxury-applications');
 const menu:ModuleView[]=[],archives:ModuleView[]=[];
 const contextRoute=hash.replace(/^#/,'').split('?')[0];
 const context=allowed.has(contextRoute)&&['luxury-schedule','luxury-scene-bookings','luxury-fulfillment-exceptions'].includes(contextRoute)?'maincar':
  allowed.has(contextRoute)&&['order-renewals','order-changes','vehicle-changes','mileages','usage-periods','entitlements'].includes(contextRoute)?'ev':undefined;
 const returnLine=context&&orderLocation(new URLSearchParams(hash.split('?')[1]).get('returnTo')??'')?.line;
 const active=location&&allowed.has(location.route)?location:undefined;
 let selection:Partial<Presentation>={};
 for(const line of ['ev','maincar','draw'] as const){
  const items:ModuleView[]=[];
  if(line==='maincar'&&mc)items.push({...mc,key:order?mainIntake:mc.key,label:'申请'});
  else if(line==='draw'&&draw)items.push({...draw,key:drawIntake,label:'申请'});
  else if(app&&line!=='draw')items.push({...app,key:'applications?line='+line,label:'申请'});
  if(order)items.push({...order,key:formalHref(line),label:'正式订单'});
  if(!items.length)continue;
  menu.push({...items[0],label:lineLabels[line]});
  if((returnLine||context)===line)selection={selectedRoute:items[0].key,tabs:[],label:'订单业务'};
  if(active?.line===line)selection={selectedRoute:items[0].key,tabs:items,label:lineLabels[line]};
 }
 if(order&&mc)archives.push({...mc,label:'旧版主驾申请'});
 if(app&&mc)archives.push({...app,key:'applications?line=maincar',label:'旧版主驾报价'});
 if(draw)archives.push({...draw,label:'历史豪车申请'});
 if(order)archives.push({...order,key:formalHref('legacy'),label:'历史豪车订单'});
 if(app)archives.push({...app,key:'applications?line=unclassified',label:'待分类申请'});
 if(order)archives.push({...order,key:formalHref('unclassified'),label:'待分类订单'});
 if(active&&(active.line==='legacy'||active.line==='unclassified')){
  const items:ModuleView[]=[];
  if(active.line==='legacy'&&draw)items.push({...draw,label:'申请'});
  if(active.line==='unclassified'&&app)items.push({...app,key:'applications?line=unclassified',label:'申请'});
  if(order)items.push({...order,key:formalHref(active.line),label:'正式订单'});
  selection={selectedRoute:'',tabs:items,label:lineLabels[active.line]};
 }
 // Use the same two service groups on both the grouped and legacy shells.
 const route=hash.replace(/^#/,'').split('?')[0];
 for(const group of supporting){
  const members=group.routes.flatMap(name=>allowed.has(name)?[allowed.get(name)!]:[]);
  if(!members.length)continue;
  menu.push({...members[0],label:group.label});
  if(members.some(v=>v.key===route))selection={selectedRoute:members[0].key,tabs:members,label:group.label};
 }
 const navigation=prior.navigation.map(m=>m.key==='orders'?{...m,views:menu}:m).filter(m=>m.key!=='orders'||m.views.length);
 return {...prior,...selection,navigation,...(active?{archives}:{})};
}
