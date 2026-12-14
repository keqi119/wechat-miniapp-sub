import {flexRule} from './flex-policy';
import {ensure} from '../common/errors';
import type {ArchiveParty} from '../offline-documents/parties';
import type {DesignationSource} from './designation-document-source';

const formatter=new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Shanghai',dateStyle:'short',timeStyle:'medium'});
const time=(s:string)=>formatter.format(new Date(s));
const kind='BLIND_BOX_DESIGNATED_RETURN';
function valid(ok:unknown):asserts ok{
 ensure(ok,409,'BLIND_BOX_RETURN_FORM','请核对本报价返程期限、付款前披露、原订阅签署方及返程保障正文');
}
function values(f:DesignationSource){
 const {returnBasis:b,returnPlan:p,manifest:m,prior:r}=f;
 valid(b&&p.kind!=='END_SEGMENT'&&p.kind===m.returnKind&&m.returnWindow?.code==='B05'&&
  p.startsAt===m.endsAt&&m.returnWindow.startsAt===p.startsAt&&m.returnWindow.endsAt===p.endsAt&&
  Date.parse(p.endsAt)>Date.parse(p.startsAt)&&Date.parse(p.endsAt)<=Date.parse(f.segmentEndAt)&&
  Date.parse(f.segmentEndAt)<=Date.parse(b.contractEndsAt)&&Date.parse(f.receivedAt)>=Date.parse(b.presentedAt)&&
  Date.parse(f.receivedAt)<Date.parse(m.expiresAt)&&b.allocationId&&b.returnHoldId&&b.originalModelId&&
  f.templates.some(v=>v.kind===kind));
 const route=p.kind==='ORIGINAL_MODEL'?'优先恢复原确认车型，不承诺原车架号':'原确认车型暂不可供，按原签套餐免费抽卡';
 return {b,p,m,r,route,interval:time(p.startsAt)+' 至 '+time(p.endsAt),
  ref:'同报价 B04 '+f.offerId+' / 版本 '+f.offerRevision};
}
export function plannedReturnSections(f:DesignationSource){
 const {m,route,interval,ref}=values(f);
 return [{title:'本次返程承诺 · 付款前确认',rows:[
  {label:'指定换用',value:ref+' / '+m.model+' '+m.year+' 款 / '+m.plate+' / '+m.vin},
  {label:'返程安排',value:route+'。'+interval+' / '+m.returnLocation+'。时间均为北京时间。'},
  {label:'组织返程',value:f.ownerName+'。预留用于保障供给，实际返程车辆、出租方、保险及交付记录另行核对。'},
  {label:'签署及费用',value:'本单不另收指定费或换用服务费。原报价 '+(m.totalFen/100).toFixed(2)+' 元，费用及收退主体见所关联的 B04。'+
   (m.requiresB03?'本次换出另有跨出租方 B03。':'')+'跨方返程另按实际出租方办理，不沿用换出签署。'},
  {label:'查收依据',value:f.fingerprint+' / '+time(f.receivedAt)+'。以各方实际电子签署记录为准。'},
 ]}];
}

// Only the prepayment commitment is known at this point. Preserve all approved
// clauses. Later facts are added separately, without modifying the signed copy.
export function fillPlannedReturn(body:string,f:DesignationSource,number:string,parties:ArchiveParty[]){
 const {b,p,m,r,route,interval,ref}=values(f);
 valid(number?.trim()&&parties.length===3&&['OWNER','CUSTOMER','PLATFORM'].every(role=>{
  const expected=f.parties.find(v=>v.role===role)?.partyId;
  return expected&&parties.some(v=>v.role===role&&v.partyId===expected);
 }));
 const restore=time(p.startsAt);
 const fields:Record<string,string[]>={
  '关联':[f.mainNumber,ref+' / 配车 '+b.allocationId,f.orderId,f.segmentId,number],
  '原套餐与车型':[f.packageName+' 第 '+f.packageVersion+' 版',(f.monthlyFen/100).toFixed(2)+' 元',
   r.model+' '+r.year+' 款 / '+r.vin,b.allocationId,'待实际收回后记入 B08',r.vin+' / '+time(r.deliveredAt),'本单不办理留用'],
  '约定恢复':[restore,time(f.segmentEndAt)+' / '+time(b.contractEndsAt),m.returnLocation,interval],
  '返程路径':[route],
  '返程车辆及主体':['按届时合格车源确认','待定','待定',f.ownerName+' 组织，实际出租方待定','实车确定后披露','跨方须另签'],
  '付款前披露':[time(b.presentedAt),time(f.receivedAt)+' 本人查收指定换车资料，签署以电子凭证为准'],
  '计时起点':[restore,ref+' / '+number],
 };
 const later:Record<string,[number,string]>={
  '正常轮换准备':[f.ruleVersionId===flexRule?6:5,'本次为指定换用返程，未发生正常轮换通知。需抽卡时另按 B02 记录。'],
  '不能恢复原因':[4,'如发生不能恢复，另存原因、责任、首次通知与方案。'],
  '临时代步同意':[5,'未在本确认单选择代步车。须另行取得客户确认。'],
  '无车时段':[4,'按实际无车时间与接收记录另行核算。'],
  '差价时段':[3,'按实际代步期间及确认的租金另行核算。'],
  '指定费用核退':[5,'按实际履行、收付款及凭证逐行核对。'],
  '放假来源':[1,'如发生延误，记录对应国务院通知及版本。'],
  '暂停计时与累计':[3,'依实际延误与放假区间核对计时和截止时刻。'],
  '处置结果':[3,'客户选择、通知及实际恢复时间在发生后登记。'],
  '交接记录':[3,'实际交还的时间、双方实车、里程及照片另见 B08。'],
  '结算与退款':[5,'据实核对已收、核减、应退、期限和到账凭证。'],
  '异议及后续':[4,'如有异议，按意见、凭据和实际办理结果另记。'],
 };
 const expected=new Set([...Object.keys(fields),...Object.keys(later)]);
 const sections=body.split('签署确认\n');
 valid(sections.length===2);
 const result=sections[0].trim().split('\n').map(line=>{
  if(!line.includes('【'))return line;
  const key=line.split(' ｜ ')[0],count=line.match(/【[^】]*】/g)?.length??0;
  valid(expected.delete(key));
  if(Object.hasOwn(later,key)){
   const [n,value]=later[key];valid(n===count);
   return key+' ｜ '+value;
  }
  const row=fields[key];
  valid(row.length===count&&row.every(s=>s.trim()));
  let i=0;return line.replace(/【[^】]*】/g,()=>row[i++]);
 }).join('\n');
 valid(!expected.size&&!/[【】]/.test(result));
 return result;
}
