import {ensure} from '../common/errors';
import {partyPrintValue,type ArchiveParty} from '../offline-documents/parties';
import {designationLabels,type DesignationKind} from './designation-document-kinds';
import {fillPlannedReturn,plannedReturnSections} from './designation-return-form';
import type {DesignationSource} from './designation-document-source';

const money=(fen:number)=>(fen/100).toFixed(2)+' 元';
const beijing=new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Shanghai',dateStyle:'short',timeStyle:'medium'});
const time=(v:string)=>beijing.format(new Date(v));
const pending='待实际交接后记入 B08';
const person=(parties:ArchiveParty[],role:string)=>{
 const party=parties.find(p=>p.role===role);
 ensure(party&&party.name?.trim(),409,'BLIND_BOX_DESIGNATION_PARTIES','请核对本单签署方');
 return party;
};

export function designationLines(f:DesignationSource){
 const m=f.manifest;
 const name=(role:string)=>person(f.parties,role).name!;
 const totals={rent:m.designatedFeeFen,service:m.serviceFeeFen,transport:m.transportFen};
 const titles={rent:'指定换用租金',service:'一次换用服务费',transport:'运输费'};
 return (['rent','service','transport'] as const).flatMap(key=>{
  const roles=f.terms.fees[key];
  if(!roles)return [];
  return [{key,label:titles[key],amountFen:totals[key],creditor:name(roles.creditor),issuer:name(roles.issuer),
   refundPayer:name(roles.refundPayer),collectionAgent:roles.collectionAgent==='DIRECT'?'无':name('PLATFORM'),
   refundAgent:roles.refundAgent==='DIRECT'?'无':name('PLATFORM')}];
 });
}
export function lateAuthorization(f:DesignationSource){
 const a=f.terms.lateAuthority;
 if(!a)return null;
 const creditor=person(f.parties,a.creditor).name!,agent=person(f.parties,'PLATFORM').name!;
 return {creditor,agent,limitFen:a.limitFen,endsAt:a.endsAt};
}
function authorization(f:DesignationSource){
 if(f.terms.lateAuthority)return f.terms.authorizationEndsAt?'预付款各明列费用自全部签署生效后至北京时间 '+time(f.terms.authorizationEndsAt)+'，以各项金额为限。迟还另列，不含保证金。':'预付款不新增代收代退，迟还另列。';
 return f.terms.authorizationEndsAt?'本次所需各份文件全部签署生效后至北京时间 '+time(f.terms.authorizationEndsAt)+'，限下列明示授权项目及各项金额，不含保证金':
  '本次不新增平台代收、代退授权';
}
function returnPlan(f:DesignationSource){
 const r=f.returnPlan;
 if(r.kind==='END_SEGMENT')return '本段到期直接交还，无返程配车';
 const back=r.kind==='ORIGINAL_MODEL'?'优先恢复原车型，不承诺同一车架号':'在原签套餐内免费抽取，仅排届时当前车辆';
 return back+'。预计供车区间 '+time(r.startsAt)+' 至 '+time(r.endsAt)+'，以届时真实车源及应签文件为准';
}

export function designationSections(f:DesignationSource,kind?:DesignationKind){
 if(kind==='BLIND_BOX_DESIGNATED_RETURN')return plannedReturnSections(f);
 const m=f.manifest,b=f.baseTerms,r=f.prior;
 const late=lateAuthorization(f);
 const items=designationLines(f),period=time(m.startsAt)+' 至 '+time(m.endsAt);
 const rows=[
  ['指定换车与主合同','A类 主动指定换用。订单 '+f.orderId+' / B01 '+f.mainNumber+' / 用车段 '+f.segmentId],
  ['套餐及版本',f.packageName+' 第 '+f.packageVersion+' 版 / '+f.packageHash+'。本次用车段截止 '+time(f.segmentEndAt)],
  ['预留报价',f.offerId+' 版本 '+f.offerRevision+' / '+f.offerHash+'。车辆已预留，报价及付款截止 '+time(m.expiresAt)],
  ['查收资料',time(f.receivedAt)+' 本人查收 / '+f.fingerprint+'。时间均为北京时间，查收不代表签署、付款或交接。'],
  ['原车辆',r.model+' '+r.year+' 款 / '+r.vin+' / '+r.plate+' / '+r.lessorName+'。实际交付 '+time(r.deliveredAt)+'，记录 '+r.handoverId],
  ['指定车辆',m.model+' '+m.year+' 款 / '+m.vin+' / '+m.plate+' / '+m.lessorName+'。'+m.condition],
  ['供车依据',f.stock.agreementVersionId+' / '+f.stock.agreementHash+'。供车主体确认有权在本期间供车及签署。'+
   (m.requiresB03?'另签同报价 B03，双方出租方共同参与。':'同一出租方，无须另签 B03。')],
  ['期间与交接',period+'，共 '+m.days+' 个完整24小时。换出及原车接收地点 '+m.outboundLocation+'，归还及返程交付地点 '+m.returnLocation],
  ['驾驶资格与里程',f.qualificationId+'。同一服务月合计 '+f.kilometersPerMonth+' 公里，本单无另列特殊单价。'],
  ['原履约保证金','约定 '+money(f.depositFen)+'，已收 '+money(f.depositPaid)+'，可用 '+money(f.depositAvailable)+'。无重复收取或跨主体抵扣。'],
  ['月费与占用','原基础月费 '+money(f.monthlyFen)+' 继续。未另行约定段后占用月价。'],
  ['指定费','999 元 × '+m.days+' 天 = '+money(m.designatedFeeFen)+'，计入指定车辆租金。'],
  ['整次服务费',money(m.serviceFeeFen)+'，包含换出和换回。'],
  ['运输',m.region==='INSIDE_OUTER_RING'?'上海外环内免费。':'上海外环外单程 '+m.distanceMeters/1000+' 公里 × 7.50 元 = '+money(m.transportFen)+'，只计一次。依据 '+f.evidence.id],
  ['预约合计',money(m.totalFen)+'，应于截止前付清，另见对应支付流水。未另定额外运输。'],
  ['返程安排',time(m.endsAt)+' / '+m.returnLocation+'。'+returnPlan(f)],
  ['返程文件',m.returnKind==='END_SEGMENT'?'无返程，不适用。':f.returnBasis?
   '同报价 B05 返程保障须在付款前签署。返程实车另按当时车源核对，跨方须另有对应返程实车的 B03。':'由订阅出租方协调。实际出租方及对应 B05、跨方文件按届时实际安排确认，不预填抽卡结果或通知送达。'],
  ['交付与结算',pending+'。费用调整、实际退款、迟还及异常凭据按原合同据实另记，不预认交付或违约。'],
 ];
 return [{title:'本次主动指定换用 · 交易条件',rows:rows.map(([label,value])=>({label,value}))},
  {title:'收退与开票 · 仅限本次交易',rows:[
    {label:'结算渠道',value:b.channel+'。原合同收退依据 '+b.authorityReference},
    {label:'授权期限',value:authorization(f)},
    ...(late?[{label:'指定车普通迟还附加费 · 单独授权',value:
     '仅限 B01 第15.1款本次指定车。债权人、票据出具及退款义务人 '+late.creditor+'，授权 '+late.agent+
     ' 代收代退。自本次所需文件全部签署生效至北京时间 '+time(late.endsAt)+'，代收及相应代退各以 '+money(late.limitFen)+
     ' 为限。按每日1,000元对可归责分钟扣一次60分钟后计收，不含段后占用价、指定续费或轮换超期费，不计入预付。'}]:[]),
    ...items.map(l=>({label:l.label+' '+money(l.amountFen),value:'债权人 '+l.creditor+'，开票方 '+l.issuer+'，退款义务人 '+l.refundPayer+
     '，代收方 '+l.collectionAgent+'，代退方 '+l.refundAgent+'。授权限该行列明的代办事项及金额。'}))]},
  {title:'本次实车保险及租赁用途资料',rows:m.policies.map(p=>({label:p.insurer+' / '+p.number,
   value:time(p.start)+' 至 '+time(p.end)+'。范围及限制以本车保单附件为准。'+(p.terms||'')+'。原件 '+p.files.map(v=>v.id+' / SHA256 '+v.sha256).join('、')}))}];
}

// Keep the approved fixed text. For B04, replace the dual-purpose tables with the A-only sections above.
export function fillDesignationDocument(kind:DesignationKind,body:string,f:DesignationSource,number:string,parties:ArchiveParty[]){
 const data=designationLabels[kind],m=f.manifest,b=f.baseTerms,r=f.prior;
 if(data.role==='return')return fillPlannedReturn(body,f,number,parties);
 ensure(m.requiresB03===data.cross,409,'BLIND_BOX_DESIGNATION_PARTIES');
 const lines=body.split('签署确认\n')[0].trim().split('\n');
 if(data.role==='designated'){
  const text=lines.filter(s=>!s.includes(' ｜ ')||s.startsWith('恢复保障披露 ｜ ')).join('\n').trim();
  ensure(text&&!/[【】]/.test(text),409,'BLIND_BOX_DESIGNATION_FIELDS','请核对主动指定正文及交易条件');
  return text;
 }
 const owner=person(parties,'OWNER'),customer=person(parties,'CUSTOMER'),actual=person(parties,'ACTUAL_OWNER');
 const ref='指定换用报价 '+f.offerId+' / B04 同报价关联确认单';
 const interval=time(m.startsAt)+' 至 '+time(m.endsAt);
 const insurance=m.policies.map(p=>p.insurer+' / '+p.number).join('、');
 const details='见本单收退与开票明细',byRole=designationLines(f);
 const map:Record<string,string[]>={
  '关联合同':[f.orderId,f.mainNumber,f.segmentId,ref,number],
  '甲方':[partyPrintValue(owner)],'乙方':[partyPrintValue(customer)],'丙方':[b.platformContact],
  '丁方':[[partyPrintValue(actual),f.actualAddress,f.actualPhone].filter(Boolean).join(' / ')],
  '本次业务':['主动指定换用 '+m.days+' 天'],
  '原车归还':[r.lessorName,r.vin+' / '+r.plate,time(m.startsAt)+' / '+m.outboundLocation,pending,pending],
  '丁方车辆':[m.model+' / '+m.year+' 款 / '+m.vin+' / '+m.plate,m.condition+'。合作协议 '+f.stock.agreementVersionId+' / '+f.stock.agreementHash],
  '本次用车':[time(m.startsAt),time(m.endsAt),interval,'主动指定，无正常轮换抽取。查收于 '+time(f.receivedAt),m.returnLocation,f.segmentId+' / '+time(f.segmentEndAt)],
  '保险':[insurance,'以本车租赁用途及保单附件为准','见本单实车保险明细及原件'],
  '返程安排':[returnPlan(f),m.returnKind==='END_SEGMENT'?'无返程':f.ownerName+' 组织，实际主体另行核对',ref],
  '基础套餐月费':[b.payee,'原订阅合同 '+f.mainNumber+' / '+b.authorityReference],
  '指定、留用及服务费用':['A类主动指定',details,interval+'，'+details],
  '运输及里程费用':[m.transportFen?details+'，实际运输据实登记':'外环内免费',String(f.kilometersPerMonth)+'公里','无另行约定'],
  '履约保证金与退款':[b.payee,(f.depositPaid/100).toFixed(2),(f.depositAvailable/100).toFixed(2),'不另收或抵扣',details+' / '+b.channel],
  '丙方代收退权限':[f.terms.authorizationEndsAt||f.terms.lateAuthority?details:'无',
   byRole.map(l=>l.label+' '+money(l.amountFen)+' '+details).join('、')+(f.terms.lateAuthority?'。指定车普通迟还附加费单列，'+details:''),
   f.terms.lateAuthority?'预付款及迟还代收退期间分别见本单分项授权':authorization(f)],
 };
 const pendingKeys=new Set(Object.keys(map));
 const filled=lines.map(line=>{
  if(!line.includes('【'))return line;
  const k=line.split(' ｜ ')[0],values=map[k];
  ensure(pendingKeys.delete(k)&&values?.length===line.match(/【[^】]*】/g)?.length&&values.every(v=>v?.trim()),
   409,'BLIND_BOX_DESIGNATION_FIELDS','请核对换用文书栏位 '+k);
  let i=0;return line.replace(/【[^】]*】/g,()=>values[i++]);
 }).join('\n');
 ensure(!pendingKeys.size&&!/[【】]/.test(filled),409,'BLIND_BOX_DESIGNATION_FIELDS','未完整填入跨出租方条件');
 return filled;
}
