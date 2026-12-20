import {can} from './core.ts';
import {orderLocation,lineLabels,type OrderLine} from './order-line-navigation.ts';
import {orderAccess} from './maincar-order-model.ts';

export const deskStage={all:'全部订单',review:'待审核',sign:'待签约',pay:'待支付',delivery:'待交付',active:'履约中',settle:'待结算',closed:'已结束'};
export const sources={direct:'主驾直订',application:'订阅申请',maincar:'原主驾申请',draw:'抽卡申请',legacy:'历史豪车申请',order:'独立订单'};
export type DeskStage=keyof typeof deskStage;
export type DeskRow={
 number:string;line:OrderLine;stage:Exclude<DeskStage,'all'>;source:keyof typeof sources;
 orderId:string|null;applicationId:string|null;status:string;createdAt:string;months:number|null;monthlyFeeAmount:number|null;
 customer?:string|null;phoneHint?:string|null;vehicle?:string|null;vehicleId?:string|null;packageName?:string|null;plate?:string|null;directActivated?:boolean;
};
export type DeskPage={items:DeskRow[];counts:Record<DeskStage,number>;page:number;pageSize:number;total:number};
export type DeskFilters={keyword:string;from:string;to:string;months:string;stage:DeskStage;source:string;page:number;sort:'newest'|'oldest'};
export const defaults:DeskFilters={keyword:'',from:'',to:'',months:'',source:'',page:1,stage:'all',sort:'newest'};

const labels:Record<string,string>={
 SUBMITTED:'待受理',IN_REVIEW:'审核中',PENDING_REVIEW:'待审核',NEEDS_INFO:'待补充资料',NEEDS_SUPPLEMENT:'待补充资料',
 AWAITING_CONFIRMATION:'待确认方案',QUOTED:'待确认方案',FIRST_VEHICLE_CONFIRMED:'待报价',FINAL_PLAN_CONFIRMED:'已确认方案',CONFIRMED:'方案已确认',
 AWAITING_CONTRACT_REVIEW:'合同待复核',PREPARING:'合同生成中',PENDING_SIGNATURE:'待签署',AWAITING_SIGNATURE:'待签署',SIGN_CHECK:'签约待核对',
 SIGN_VERIFY:'签署核验中',DELIVERY_CHECK:'交付复核中',SIGN_CUSTOMER:'待客户签署',SIGN_OWNER:'待出租方签署',SIGN_PLATFORM:'待平台签署',ARCHIVING:'归档中',
 AWAITING_PAYMENT:'待支付',PENDING_PAYMENT:'待支付',PART_PAID:'部分付款',PAY_CHECK:'待核销',
 AWAITING_HANDOVER:'待交车',PENDING_ASSIGNMENT:'待指派交接',DRAW:'待抽卡配车',HANDOVER:'交接中',
 CONFIRM_HANDOVER:'待客户确认',CONFIRM_START:'待起租确认',OBJECTION:'交接异议待处理',
 ACTIVE:'正常用车',PAUSED:'暂停中',EXCHANGING:'换车中',ROTATION:'轮换中',RETURN_REQUESTED:'已申请还车',
 SETTLING:'核费中',SUPPLEMENT:'待补缴',REFUNDING:'退款中',COMPLETED:'已完成',CANCELLED:'已取消',
 EXPIRED:'已失效',WITHDRAWN:'已撤回',REJECTED:'已拒绝',DECLINED:'已拒绝',EXCEPTION:'待核对'
};
export function stateLabel(row:DeskRow){return labels[row.status]||'状态待核对';}
export function subject(row:DeskRow){
 return row.line==='draw'||row.line==='legacy'?row.packageName||row.vehicle:row.vehicle||row.packageName;
}
const validId=(id:unknown)=>typeof id==='string'&&/^[a-zA-Z0-9_-]{1,96}$/.test(id);

export function deskLocation(hash:string){
 const location=orderLocation(hash);
 if(!location)return;
 const {params,route,line}=location;
 const keys=['record','order','boxRequest','orderId'].filter(k=>params.has(k));
 const lookup=keys.length?params.get(keys[0])!:undefined;
 const invalid=keys.length>1||Array.from(params.keys()).some(k=>params.getAll(k).length>1)
  ||params.has('line')&&!Object.hasOwn(lineLabels,params.get('line')!)
  ||lookup!==undefined&&!validId(lookup)
  ||params.has('order')&&(route!=='orders'||line!=='maincar'||!/^MC\d{8}[A-F0-9]{16}$/.test(lookup||''))
  ||params.has('boxRequest')&&route!=='luxury-applications';
 return {...location,lookup,invalid};
}

// A saved link points at the same logical record after conversion. Only the
// approved line, primary keys and native workflow context survive resolution.
export function deskTarget(row:DeskRow,origin='',view?:string){
 const old=deskLocation(origin);
 const params=new URLSearchParams({line:row.line,record:row.orderId||row.number});
 if(view)params.set('view',view);
 else if(old?.lookup&&!old.invalid){
  const original=old.params.get('view');
  if((old.route==='orders'||old.route==='applications'&&row.source==='application'&&!row.orderId)&&original&&/^[a-z][a-z-]{0,49}$/.test(original)){
   params.set('view',original);
   for(const key of ['businessPanel','businessChild']){
    const value=old.params.get(key);if(value&&validId(value))params.set(key,value);
   }
  }else if(!row.orderId&&old.route==='applications'&&row.source!=='application'&&row.applicationId){
   const section=original&&['overview','customer-profile','credit','risk','details'].includes(original)?original:'quote';
   params.set('view',section);
  }
 }
 const back=old?.params.get('returnTo');
 if(back&&back.startsWith('#')&&back.length<=1800)params.set('returnTo',back);
 return '#orders?'+params;
}

export function deskQuery(line:OrderLine,f:DeskFilters){
 const params=new URLSearchParams({line,stage:f.stage,page:String(f.page),pageSize:'20',sort:f.sort});
 for(const key of ['keyword','source','months','from','to'] as const){
  const value=f[key].trim();if(value)params.set(key,value);
 }
 return params.toString();
}

type Rights={role?:string;permissions:string[]};
export function deskAction(r:DeskRow,user:Rights):{label:string;view?:string}{
 const allowed=(scope:string)=>can(user.permissions,scope);
 const operator=['ADMIN','OPERATIONS'].includes(user.role||'');
 const access=orderAccess(user.role,user.permissions);
 const direct=r.source==='direct';
 const readOnly={label:'查看详情'};
 if(r.status==='DELIVERY_CHECK'&&direct&&access.read)return {label:'核对交付'};
 if(['EXCEPTION','SIGN_CHECK'].includes(r.status))return readOnly;
 if(r.stage==='closed'||r.status==='UNKNOWN'||r.line==='unclassified')return readOnly;
 if(r.stage==='review'){
  if(!operator||r.status==='NEEDS_INFO'||r.status==='AWAITING_CONFIRMATION'||r.status==='QUOTED')return readOnly;
  if(direct)return access.write?{label:'审核订单'}:readOnly;
  return allowed(r.source==='application'?'applications.write':'luxury.write')?{label:'处理申请'}:readOnly;
 }
 if(r.stage==='sign'&&allowed('contracts.read'))return {label:'查看签署进度',view:direct?undefined:'contracts'};
 if(r.stage==='pay'&&allowed('bills.read'))return {label:'查看账单',view:'funds'};
 if(r.stage==='delivery'){
  if(r.status==='DRAW'&&operator&&allowed('luxury.read'))return {label:'查看抽卡配车',view:'services'};
  if(direct&&access.assign&&r.status==='PENDING_ASSIGNMENT')return {label:'指派交接'};
  if(direct&&access.start&&r.status==='CONFIRM_START')return {label:r.directActivated?'确认恢复用车':'确认起租'};
  return allowed('handovers.read')?{label:'查看交接',view:direct?undefined:'handover'}:readOnly;
 }
 if(r.stage==='settle'&&allowed('return-settlements.read'))return {label:'查看结算',view:'settlement'};
 if(r.stage==='active'&&operator&&allowed('orders.write'))return {label:'管理订单',view:'services'};
 return readOnly;
}

export function readPage(value:unknown,expected:{line?:OrderLine;stage?:DeskStage;lookup?:string;page?:number}):DeskPage{
 const p=value as DeskPage;
 const mismatch=()=>{throw Error('订单列表与本次查询不一致，请重新读取');};
 const count=(n:number)=>Number.isSafeInteger(n)&&n>=0;
 if(!p||!p.counts||!Array.isArray(p.items)||!count(p.page)||!p.page||!count(p.pageSize)||!p.pageSize||p.pageSize>100
   ||p.page!==(expected.page||1)||!count(p.total)||p.items.length!==Math.min(p.pageSize,Math.max(0,p.total-(p.page-1)*p.pageSize)))mismatch();
 let total=0;
 for(const key of Object.keys(deskStage) as DeskStage[]){
  const n=p.counts[key];if(!count(n))mismatch();if(key!=='all')total+=n;
 }
 if(total!==p.counts.all||p.total!==p.counts[expected.stage||'all']||expected.lookup&&p.total>1)mismatch();
 const numbers=new Set<string>();
 for(const r of p.items){
  if(!r||!validId(r.number)||numbers.has(r.number)||!Object.hasOwn(lineLabels,r.line)||!Object.hasOwn(sources,r.source)
    ||!Object.hasOwn(deskStage,r.stage)||String(r.stage)==='all'||typeof r.status!=='string'||!Number.isFinite(Date.parse(r.createdAt))
    ||r.orderId!=null&&!validId(r.orderId)||r.applicationId!=null&&!validId(r.applicationId)
    ||r.months!==null&&!count(r.months)||r.monthlyFeeAmount!==null&&!count(r.monthlyFeeAmount)
    ||expected.line&&r.line!==expected.line||expected.stage&&expected.stage!=='all'&&r.stage!==expected.stage
    ||expected.lookup&&![r.number,r.applicationId,r.orderId].includes(expected.lookup))mismatch();
  numbers.add(r.number);
 }
 return p;
}
