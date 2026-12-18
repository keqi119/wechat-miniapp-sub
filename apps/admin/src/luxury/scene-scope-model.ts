import type {Offer} from './models';

export type ScopeWrite={
 versionId:string;priorVersion:number;priorId:string;
 stage:'draft'|'published';confirm:boolean;expected:string;
};
export type ScopeResult={id?:string;review:boolean;dismiss:()=>void;feedback?:{baseId:string;message:string}};

export function sameScope(a?:string[],b?:string[]){
 if(a===undefined||b===undefined)return a===b;
 return a.length===b.length&&new Set(a).size===a.length&&new Set(b).size===b.length&&a.every(id=>b.includes(id));
}

// Only version metadata and scene model IDs can change on this route. Keep
// array ordering intact and ignore JSON object key order on readback.
function signature(offer:Offer,ids?:string[]){
 const {offerId,title,description,category,productVersionId,modelDefinitionIds,yearMin,yearMax,conditionStandard,vehicleIds,policyDraft}=offer;
 return JSON.stringify({offerId,title,description,category,productVersionId,modelDefinitionIds,yearMin,yearMax,conditionStandard,
  vehicleIds,policyDraft:{...policyDraft,sceneModelDefinitionIds:ids}},(_k,v)=>
   v&&typeof v==='object'&&!Array.isArray(v)?Object.fromEntries(Object.keys(v).sort().map(key=>[key,v[key]])):v);
}
export function scopeWrite(prior:Offer,ids:string[],stage:ScopeWrite['stage'],confirm=false):ScopeWrite{
 return {versionId:prior.productVersionId,priorId:prior.id,priorVersion:prior.version,stage,confirm,expected:signature(prior,ids)};
}
export function verifyScopeWrite(check:ScopeWrite,resultId:string|undefined,row:Offer){
 const draft=check.stage==='draft';
 if(!resultId||row?.id!==resultId||row.productVersionId!==check.versionId||!Number.isSafeInteger(row.revision)||
    !Number.isSafeInteger(row.version)||!row.policyDraft||!Array.isArray(row.policyDraft.sceneModelDefinitionIds)||
    (draft?row.status!=='DRAFT'||row.id===check.priorId||row.version<=check.priorVersion:
           row.status!=='PUBLISHED'||row.id!==check.priorId||row.version!==check.priorVersion)||
    signature(row,row.policyDraft.sceneModelDefinitionIds)!==check.expected)
  throw Error('换用范围或其他商品设置与提交内容不一致，请重新读取核对。');
}
