import {can,type Session} from '../core.ts';
export const confirmationTypes={TRANSACTION:'主驾订阅交易确认单',SEGMENT:'用车段启用及暂停确认单',SCENE:'场景换用确认单',SETTLEMENT:'月度核验及最终结算单'} as const;
export type ConfirmationType=keyof typeof confirmationTypes;
export type ConfirmationRow={key:string;label:string;value:string;state:'AVAILABLE'|'MISSING'|'NOT_APPLICABLE';source:string;missingHint?:string};
export type ConfirmationForm={id:string;type:ConfirmationType;title:string;instanceLabel:string;status:'DRAFT'|'READY';missingCount:number;rows:ConfirmationRow[]};
export type ConfirmationView={schema:'LUXURY_CONFIRMATION_FORMS_V1';templateVersion:'V0.4'|'R4'|'R7'|'R8';orderId:string;sourceHash:string;generatedAt:string;notice:string;forms:ConfirmationForm[]};
const id=/^[A-Za-z0-9_-]+$/,hash=/^[a-f0-9]{64}$/;
const text=(v:unknown)=>typeof v==='string',nonempty=(v:unknown)=>text(v)&&!!(v as string).trim();
export function canReadConfirmationForms(user?:Session['user']){return !!user&&['ADMIN','OPERATIONS','FINANCE'].includes(user.role||'')&&can(user.permissions,'luxury-settlements.read');}
function validFormId(type:ConfirmationType,value:string){
 if(type==='TRANSACTION')return value==='transaction';
 const parts=value.split(':');return parts.length===2&&id.test(parts[1])&&(type==='SEGMENT'?parts[0]==='segment':type==='SCENE'?parts[0]==='scene':['monthly','settlement'].includes(parts[0]));
}
export function readConfirmationForms(v:any,orderId:string):ConfirmationView{
 const bad=()=>{throw Error('确认单资料与当前订单或版本不一致，请重新读取。');};
 if(!id.test(orderId)||!v||v.orderId!==orderId||v.schema!=='LUXURY_CONFIRMATION_FORMS_V1'||!['V0.4','R4','R7','R8'].includes(v.templateVersion)||!text(v.sourceHash)||!hash.test(v.sourceHash)||!text(v.generatedAt)||!Number.isFinite(Date.parse(v.generatedAt))||!nonempty(v.notice)||!Array.isArray(v.forms))bad();
 const ids=new Set<string>();
 for(const f of v.forms){
  if(!f||!Object.hasOwn(confirmationTypes,f.type)||!text(f.id)||!validFormId(f.type,f.id)||ids.has(f.id)||!nonempty(f.title)||!nonempty(f.instanceLabel)||!['DRAFT','READY'].includes(f.status)||!Number.isSafeInteger(f.missingCount)||f.missingCount<0||!Array.isArray(f.rows))bad();
  ids.add(f.id);const keys=new Set<string>();
  for(const r of f.rows){if(!r||!nonempty(r.key)||keys.has(r.key)||!nonempty(r.label)||!text(r.value)||!text(r.source)||!['AVAILABLE','MISSING','NOT_APPLICABLE'].includes(r.state)||r.missingHint!==undefined&&!text(r.missingHint))bad();keys.add(r.key);}
  if(f.missingCount!==f.rows.filter((r:ConfirmationRow)=>r.state==='MISSING').length||f.status==='READY'&&f.missingCount!==0)bad();
 }
 return v;
}
export function confirmationPath(orderId:string){if(!id.test(orderId))throw Error('确认单订单编号无效');return `/admin/luxury/subscriptions/${encodeURIComponent(orderId)}/confirmation-forms`;}
export function confirmationPdfPath(view:ConfirmationView,formId:string){
 readConfirmationForms(view,view.orderId);if(!view.forms.some(f=>f.id===formId))throw Error('请重新选择本单确认单');
 return `${confirmationPath(view.orderId)}/${encodeURIComponent(formId)}/pdf?expectedSourceHash=${view.sourceHash}`;
}
