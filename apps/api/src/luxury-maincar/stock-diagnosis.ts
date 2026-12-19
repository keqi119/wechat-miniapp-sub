export type SupplyIssue={code:string;message:string;target:string;from?:string;until?:string;insuranceType?:string;reason?:string};
export type Occupancy='FREE'|'OCCUPIED'|'MAINTENANCE';
export type StockFinding={occupancy:Occupancy;currentValid?:boolean;blockers:readonly SupplyIssue[]};
export type StockReview=Map<string,StockFinding>;

export function stockSummary(rows:readonly StockFinding[],extra:SupplyIssue[]=[]){
 const unique=new Map<string,SupplyIssue>();
 for(const issue of [...extra,...rows.flatMap(row=>row.blockers)]){
  const key=JSON.stringify([issue.code,issue.message,issue.from,issue.until]);
  unique.set(key,issue);
 }
 return {
  checked:rows.length,free:rows.filter(x=>x.occupancy==='FREE').length,
  occupied:rows.filter(x=>x.occupancy==='OCCUPIED').length,
  maintenance:rows.filter(x=>x.occupancy==='MAINTENANCE').length,
  currentValid:rows.filter(x=>x.currentValid===true).length,issues:[...unique.values()],
 };
}

// Only send categories to customers. Never forward a nested error message,
// policy dates, internal identifiers or the names of other involved parties.
export function stockMessages(issues:readonly Pick<SupplyIssue,'code'>[]){
 const labels=new Set<string>();
 for(const {code} of issues){
  if(code.startsWith('INSURANCE_')){
   labels.add(code.endsWith('_DISCLOSURE')?'本车的保险披露资料尚未齐备。':
    code.endsWith('_GAP')?'所选时段的保险未连续覆盖首月 30 天。':'本车的保险资料待核实。');
  }else if(code==='OCCUPIED')labels.add('所选时段车辆已被占用，请更换起租日。');
  else if(code==='MAINTENANCE')labels.add('所选时段车辆有维修或保养安排。');
  else if(/AUTHORITY|OWNER|LESSOR|AGREEMENT|PARTNER/.test(code))labels.add('车辆供车授权或出租方资料待核实。');
  else if(/CONDITION|INSPECTION/.test(code))labels.add('车辆状况尚未通过核验。');
  else if(/PLAN|PRICE|PRODUCT|SOURCE|PRICING/.test(code))labels.add('车型方案正在更新，请稍后重新核对。');
  else labels.add('车辆交付条件待核实。');
 }
 return [...labels];
}

export function stockUse(records:readonly {vehicleId:string;start:Date;end:Date;maintenance?:boolean}[],window:{startsAt:Date;endsAt:Date}){
 const map=new Map<string,Set<Exclude<Occupancy,'FREE'>>>();
 for(const row of records){
  if(row.start>=window.endsAt||row.end<=window.startsAt)continue;
  const reasons=map.get(row.vehicleId)??new Set<Exclude<Occupancy,'FREE'>>();
  reasons.add(row.maintenance?'MAINTENANCE':'OCCUPIED');
  map.set(row.vehicleId,reasons);
 }
 return map;
}
