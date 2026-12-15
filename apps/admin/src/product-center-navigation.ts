import type {ModuleNavigation,ModuleView} from './modules/navigation';

type ProductGroup={name:string;links:string[];history?:string[]};
const entries:ProductGroup[]=[
 {name:'电车订阅',links:['products','goods'],history:['product-warehouse','product-unclassified']},
 {name:'豪车主驾订阅',links:['luxury-product-workbench','luxury-maincar-catalog'],history:['luxury-product-warehouse','luxury-maincar-offers']},
 {name:'豪车抽卡订阅',links:['luxury-draw-workbench','luxury-draw-catalog'],history:['luxury-packages']},
 {name:'豪车库存',links:['luxury-inventory']},
 {name:'附加产品',links:['mileage-packs','swap-addon-products']},
 {name:'定价与文案',links:['pricing-reference','advertising-copy']},
];

export function productTabKey(hash:string){
 const [leaf,raw]=hash.replace(/^#/,'').split('?');
 const q=new URLSearchParams(raw);
 if(leaf==='luxury-product-workbench'&&q.get('line')==='blind-box')return 'luxury-draw-workbench';
 if(leaf==='product-warehouse'||leaf==='product-unclassified')return 'products';
 if(leaf==='luxury-product-warehouse')return 'luxury-product-workbench';
 if(leaf==='luxury-maincar-offers')return 'luxury-maincar-catalog';
 if(leaf==='luxury-packages')return 'luxury-draw-workbench';
 return leaf;
}
type Presentation={navigation:ModuleNavigation[];selectedRoute:string;tabs:ModuleView[];label?:string};

// Preserve the original registry and its grants, including bookmarked routes
// which no longer need a separate menu entry.
export function productNavigation(nav:ModuleNavigation[],hash:string,prior:Presentation):Presentation{
 const section=nav.find(m=>m.key==='products');
 if(!section)return prior;
 const allowed=new Map(section.views.map(v=>[v.key,v]));
 const raw=hash.replace(/^#/,'').split('?')[0],key=productTabKey(hash);
 const match=allowed.has(raw);
 const menu:ModuleView[]=[],known=new Set<string>();
 let current:Pick<Presentation,'selectedRoute'|'tabs'|'label'>|undefined;
 for(const group of entries){
  const items:ModuleView[]=[];
  for(const [i,id] of group.links.entries()){
   known.add(id);
   const v=allowed.get(id);
   if(v)items.push({...v,label:group.history?['产品工作台','商品列表'][i]:v.label});
  }
  for(const old of group.history??[])known.add(old);
  const first=items[0]??(group.history??[]).map(id=>allowed.get(id)).find(v=>v&&v.key!=='product-unclassified');
  if(first)menu.push({...first,label:group.name});
  if(match&&first&&group.links.includes(key))current={selectedRoute:first.key,tabs:items,label:group.name};
 }
 for(const view of section.views)if(!known.has(view.key))menu.push(view);
 const navigation=prior.navigation.map(m=>m.key==='products'?{...section,views:menu}:m)
  .filter(m=>m.key!=='products'||m.views.length);
 return {...prior,...current,navigation};
}
