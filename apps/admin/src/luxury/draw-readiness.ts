export type DrawGates={catalog:boolean;transactions:boolean};
export type DraftSelection={selectedYears:number;totalYears:number;selectedDocuments:number;requiredDocuments:number};

const count=(n:unknown):n is number=>typeof n==='number'&&Number.isSafeInteger(n)&&n>=0;
export function draftSummary(data?:DraftSelection){
 if(!data||!count(data.selectedYears)||!count(data.totalYears)||!count(data.selectedDocuments)||
    !count(data.requiredDocuments)||!data.requiredDocuments||data.selectedYears>data.totalYears||
    data.selectedDocuments>data.requiredDocuments)return '草稿待核实';
 const years=data.totalYears?'年款 '+data.selectedYears+'/'+data.totalYears:'车池为空';
 return years+' · 文书 '+data.selectedDocuments+'/'+data.requiredDocuments;
}

type CatalogSnapshot={
 published:boolean;suspended:boolean;manualOff?:boolean;gates?:DrawGates;
 listed:boolean|undefined;canApply?:boolean;
};
export function drawVisibility({published,suspended,manualOff,gates,listed,canApply}:CatalogSnapshot){
 // The sales version and the customer directory are separate reads. A version
 // switch between them must not put the product in the offline filter.
 if(listed===undefined||listed&&(!published||manualOff||gates?.catalog===false||
    canApply===true&&gates?.transactions===false)){
  return {listed:undefined,title:'待核实',detail:'请刷新客户端目录'};
 }
 if(listed)return {listed,title:'已上架',detail:canApply===true?'可申请':
  gates?.transactions===false?'抽卡交易未开放':'申请入口待核对'};
 if(!published)return {listed,title:'未上架',detail:suspended?'可在套餐版本中恢复':'暂无发布版本'};
 return {listed,title:manualOff?'人工下架':'未上架',detail:gates?.catalog===false?'抽卡目录未开放':
  manualOff?'可手动上架':'核对商品版本及展示设置'};
}

export function checkGroups(blockers:readonly {code:string;documentRole?:string}[],dirty:boolean){
 const result={pricing:0,supply:0,rules:0,notice:0,other:0};
 if(!dirty)for(const row of blockers){
  if(row.code==='DRAW_NOTICE_REQUIRED')result.notice++;
  else if(row.documentRole||row.code.startsWith('DOCUMENT_'))result.rules++;
  else if(row.code.startsWith('POOL_')||row.code==='DESIGNATED_MODEL_INVALID')result.supply++;
  else if(row.code==='DRAW_MILEAGE'||row.code==='LAUNCH_PRICE_MISMATCH')result.pricing++;
  else result.other++;
 }
 return result;
}

export function stockSummary(available:number|undefined,changed:boolean){
 if(changed)return '车池保存后核对库存';
 if(!count(available))return '库存待核实';
 return available?'可随机抽取 '+available+' 台':'核对时无可抽车辆';
}
