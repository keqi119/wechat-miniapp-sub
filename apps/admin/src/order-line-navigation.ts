import type {ModuleNavigation,ModuleView} from './modules/navigation';

export const lineLabels={ev:'电车订阅',maincar:'豪车主驾订阅',draw:'豪车抽卡订阅',legacy:'历史豪车',unclassified:'待分类'};
export type OrderLine=keyof typeof lineLabels;
export const formalMain='orders?line=maincar';
export function orderLocation(hash:string){
 const [route,raw]=hash.replace(/^#/,'').split('?'),params=new URLSearchParams(raw);
 if(!['orders','applications','luxury-maincar-requests','luxury-applications'].includes(route))return;
 const value=params.get('line');
 const line:OrderLine=route==='luxury-maincar-requests'?'maincar':route==='luxury-applications'?(value==='draw'?'draw':'legacy'):
  value&&Object.hasOwn(lineLabels,value)?value as OrderLine:'ev';
 return {route,line,params};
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
export function orderHome(line:OrderLine){return 'orders?line='+line;}

type Presentation={navigation:ModuleNavigation[];selectedRoute:string;tabs:ModuleView[];label?:string;archives?:ModuleView[]};
const supporting=[
 {label:'车辆交接',routes:['handovers','handover-tasks']},
 {label:'客户服务',routes:['services','notifications']}
];
// Each subscription line opens a single workspace. Grants still come from the original resources.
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
  const fallback=line==='maincar'?mc:line==='draw'?draw:app;
  const view=order||fallback||(line==='maincar'?app:undefined);
  if(!view)continue;
  const key=order?orderHome(line):view===mc?view.key:view.key+'?line='+line;
  menu.push({...view,key,label:lineLabels[line]});
  if((returnLine||context)===line)selection={selectedRoute:key,tabs:[],label:'订单业务'};
  if(active?.line===line)selection={selectedRoute:key,tabs:[],label:lineLabels[line]};
 }
 if(order){
  for(const line of ['legacy','unclassified'] as const)archives.push({...order,key:orderHome(line),label:lineLabels[line]+'订单'});
 }else{
  if(draw)archives.push({...draw,label:'历史豪车'});
  if(app)archives.push({...app,key:'applications?line=unclassified',label:'待分类'});
 }
 if(active&&(active.line==='legacy'||active.line==='unclassified'))selection={selectedRoute:'',tabs:[],label:lineLabels[active.line]};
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
