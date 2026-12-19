export const blindBoxDocuments={
 subscription:{type:'ELECTRONIC_LUXURY_BLIND_BOX_SUBSCRIPTION_V1',label:'随机抽卡订阅主合同'},
 allocation:{type:'ELECTRONIC_LUXURY_BLIND_BOX_ALLOCATION_V1',label:'抽取及车辆确认单'},
 crossLessor:{type:'ELECTRONIC_LUXURY_BLIND_BOX_CROSS_LESSOR_V1',label:'跨出租方用车确认'},
 designated:{type:'ELECTRONIC_LUXURY_BLIND_BOX_DESIGNATED_V1',label:'付费指定换用及原车留用确认'},
 return:{type:'ELECTRONIC_LUXURY_BLIND_BOX_RETURN_V1',label:'返程用车确认'},
 drawRules:{type:'LUXURY_BLIND_BOX_DRAW_RULES_R4',label:'随机配车与积分规则'},
 settlement:{type:'ELECTRONIC_LUXURY_BLIND_BOX_SETTLEMENT_R4',label:'预约取消、退款及整体结算确认单'},
 handoverRules:{type:'LUXURY_BLIND_BOX_HANDOVER_RULES_R4',label:'分段启用、交还与月度结算规则'},
} as const;
export type DocumentRole=keyof typeof blindBoxDocuments;
export const blindBoxDocumentRoles=Object.keys(blindBoxDocuments) as DocumentRole[];
export const drawFlexRule='BLIND_BOX_FLEX_30D_V1' as const;
export const drawFlexDocuments=Object.fromEntries(blindBoxDocumentRoles.map(role=>{
 const document=blindBoxDocuments[role];
 return [role,{type:document.type.replace(/_(V1|R4)$/,'_R5'),label:document.label}];
})) as Record<DocumentRole,{type:string;label:string}>;
export const blindBoxPackagesPath='/admin/luxury/blind-box/packages';
export type PackageKey='PERFORMANCE'|'BUSINESS';
export type PoolRow={reference?:number;modelId:string|null;year:number;random:boolean;designated:boolean};
export type PoolChoice={modelId:string;brand:string;name:string;year:number;groupKey:string;scarce:boolean;designatedEligible:boolean;registered:number;available:number|null};
export type PoolTarget={id:string;key:PackageKey;revision:number;name:string};
export type PoolView={
 rows:PoolRow[];choices:PoolChoice[];randomAvailable:number;checkedAt:string;through:string;otherDraft:PoolTarget|null;
 templates:{reference:number;groupKey:string;brand:string;label:string;year:number;candidateModelIds:string[]}[];
};
export function replacePoolYear(row:PoolRow,choice:Pick<PoolChoice,'modelId'|'year'|'groupKey'>,other:PoolRow[]):PoolRow{
 if(other.some(v=>v.modelId===choice.modelId))throw Error('该车型年款已经加入车池');
 const {reference,...entry}=row;
 return {...entry,modelId:choice.modelId,year:choice.year,...(reference&&row.year===choice.year?{reference}:{})};
}
export type PoolMove={targetId:string;revision:number;modelId:string;keepDesignated:boolean};
export type PackageConfiguration={
 poolRows?:PoolRow[];
 ruleVersionId?:'BLIND_BOX_R4'|typeof drawFlexRule;
 name:string;monthlyFen:number;kilometersPerMonth:number;
 poolMappings:{reference:number;modelId:string}[];designatedModelIds:string[];documents:Partial<Record<DocumentRole,string>>;
};
type Summary={id:string;version:number;revision:number;status:'DRAFT'|'PUBLISHED'|'SUSPENDED'|'RETIRED';name:string;monthlyFen:number;kilometersPerMonth?:number;snapshotHash?:string|null};
export type PackageDetail={
 salesVersionId?:string|null;
 pool?:PoolView;
 key:PackageKey;name:string;launch:{monthlyFen?:number;kilometersPerMonth?:number;models:{reference:number;brand:string;label:string;year:number;scarce:boolean}[]};
 selectedVersion:(Summary&{configuration:PackageConfiguration})|null;versions:Summary[];
 modelOptions:{reference:number;options:{modelId:string;brand:string;name:string;year:number}[]}[];
 designatedOptions:{modelId:string;year:number;label:string}[];
 stockCoverage:{reference:number;modelId:string;registeredVehicleCount:number;catalogVehicleCount:number}[];
 documentOptions:Partial<Record<DocumentRole,{id:string;type:string;version:number;title:string}[]>>;
 publishChecks:{canPublish:boolean;blockers:{code:string;message:string;reference?:number;documentRole?:DocumentRole}[]};
};
export type PoolEntry={reference:number;brand:string;name:string;year:number;modelId:string|null};
export function reviewPool(detail:PackageDetail):PoolEntry[]{
 if(detail.pool){
  const pool=detail.pool;
  return pool.rows.flatMap(row=>{
   const template=pool.templates?.find(t=>t.reference===row.reference);
   if(row.modelId||!row.reference||!template||template.candidateModelIds.length>1)return [];
   return [{reference:row.reference,brand:template.brand,name:template.label,year:template.year,modelId:template.candidateModelIds[0]??null}];
  });
 }
 const used=new Set(detail.selectedVersion?.configuration.poolMappings.map(item=>item.reference));
 return detail.launch.models.flatMap(({reference,brand,label:name,year})=>{
  const options=detail.modelOptions.find(item=>item.reference===reference)?.options;
  if(used.has(reference)||!options||options.length>1)return [];
  return [{reference,brand,name,year,modelId:options[0]?.modelId??null}];
 });
}
export type PackageWriteReadback={move?:PoolMove;key:PackageKey;entries?:PoolEntry[];id?:string;version:number;revision:number;status:'DRAFT'|'PUBLISHED'|'SUSPENDED';salesVersionId?:string;snapshotHash?:string;configuration?:PackageConfiguration};

function configurationKey(config:PackageConfiguration){
 return JSON.stringify([
  config.ruleVersionId??'BLIND_BOX_R4',config.name,config.monthlyFen,config.kilometersPerMonth,
  [...config.poolMappings].sort((a,b)=>a.reference-b.reference).map(row=>[row.reference,row.modelId]),
  config.poolRows?.map(row=>[row.reference??null,row.modelId,row.year,row.random,row.designated])??null,
  [...config.designatedModelIds].sort(),blindBoxDocumentRoles.map(role=>config.documents[role]??null),
 ]);
}
export const samePackageConfiguration=(a:PackageConfiguration,b:PackageConfiguration)=>configurationKey(a)===configurationKey(b);

export function verifyPackageWrite(result:unknown,expected:PackageWriteReadback){
 const {key,selectedVersion:row,pool,salesVersionId}=(result??{}) as PackageDetail;
 const move=expected.move;
 const retained=pool?.rows.find(r=>r.modelId===move?.modelId);
 if(move&&(!pool?.otherDraft||pool.otherDraft.id!==move.targetId||pool.otherDraft.revision!==move.revision||
  (move.keepDesignated?(!retained?.designated||retained.random):!!retained)))throw Error('转入草稿或原车池已变化，请重新核对两份草稿。');
 if(key!==expected.key||!row||expected.id&&row.id!==expected.id||!row.id||row.version!==expected.version||
   row.status!==expected.status||!Number.isInteger(row.revision)||row.revision<expected.revision||
   expected.status!=='DRAFT'&&!/^[a-f0-9]{64}$/.test(row.snapshotHash??'')||
   expected.salesVersionId&&(salesVersionId!==expected.salesVersionId||row.revision!==expected.revision||row.snapshotHash!==expected.snapshotHash)||
   expected.entries?.some(entry=>!(row.configuration?.poolRows??row.configuration?.poolMappings)?.some(link=>link.reference===entry.reference&&link.modelId&&(!entry.modelId||entry.modelId===link.modelId)))||
   expected.configuration&&(!row.configuration||!samePackageConfiguration(row.configuration,expected.configuration))){
  throw Error('订阅包版本的保存结果待核对，请重新读取。');
 }
}
