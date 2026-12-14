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
export type PackageConfiguration={
 ruleVersionId?:'BLIND_BOX_R4'|typeof drawFlexRule;
 name:string;monthlyFen:number;kilometersPerMonth:number;
 poolMappings:{reference:number;modelId:string}[];designatedModelIds:string[];documents:Partial<Record<DocumentRole,string>>;
};
type Summary={id:string;version:number;revision:number;status:'DRAFT'|'PUBLISHED'|'RETIRED';name:string;monthlyFen:number};
export type PackageDetail={
 key:PackageKey;name:string;launch:{models:{reference:number;brand:string;label:string;year:number;scarce:boolean}[]};
 selectedVersion:(Summary&{configuration:PackageConfiguration;snapshotHash?:string})|null;versions:Summary[];
 modelOptions:{reference:number;options:{modelId:string;brand:string;name:string;year:number}[]}[];
 designatedOptions:{modelId:string;year:number;label:string}[];
 stockCoverage:{reference:number;modelId:string;registeredVehicleCount:number;catalogVehicleCount:number}[];
 documentOptions:Partial<Record<DocumentRole,{id:string;type:string;version:number;title:string}[]>>;
 publishChecks:{canPublish:boolean;blockers:{code:string;message:string;reference?:number;documentRole?:DocumentRole}[]};
};
export type PoolEntry={reference:number;brand:string;name:string;year:number;modelId:string|null};
export function reviewPool(detail:PackageDetail):PoolEntry[]{
 const used=new Set(detail.selectedVersion?.configuration.poolMappings.map(item=>item.reference));
 return detail.launch.models.flatMap(({reference,brand,label:name,year})=>{
  const options=detail.modelOptions.find(item=>item.reference===reference)?.options;
  if(used.has(reference)||!options||options.length>1)return [];
  return [{reference,brand,name,year,modelId:options[0]?.modelId??null}];
 });
}
export type PackageWriteReadback={key:PackageKey;entries?:PoolEntry[];id?:string;version:number;revision:number;status:'DRAFT'|'PUBLISHED';configuration?:PackageConfiguration};

function configurationKey(config:PackageConfiguration){
 return JSON.stringify([
  config.ruleVersionId??'BLIND_BOX_R4',config.name,config.monthlyFen,config.kilometersPerMonth,
  [...config.poolMappings].sort((a,b)=>a.reference-b.reference).map(row=>[row.reference,row.modelId]),
  [...config.designatedModelIds].sort(),blindBoxDocumentRoles.map(role=>config.documents[role]??null),
 ]);
}
export const samePackageConfiguration=(a:PackageConfiguration,b:PackageConfiguration)=>configurationKey(a)===configurationKey(b);

export function verifyPackageWrite(result:unknown,expected:PackageWriteReadback){
 const {key,selectedVersion:row}=(result??{}) as PackageDetail;
 if(key!==expected.key||!row||expected.id&&row.id!==expected.id||!row.id||row.version!==expected.version||
   row.status!==expected.status||!Number.isInteger(row.revision)||row.revision<expected.revision||
   expected.status==='PUBLISHED'&&!/^[a-f0-9]{64}$/.test(row.snapshotHash??'')||
   expected.entries?.some(entry=>!row.configuration?.poolMappings.some(link=>link.reference===entry.reference&&link.modelId&&(!entry.modelId||entry.modelId===link.modelId)))||
   expected.configuration&&(!row.configuration||!samePackageConfiguration(row.configuration,expected.configuration))){
  throw Error('订阅包版本的保存结果待核对，请重新读取。');
 }
}
