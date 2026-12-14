import {positionText} from './flex-position';
import {ensure} from '../common/errors';
import type {ArchiveParty} from '../offline-documents/parties';
import {partyPrintValue} from '../offline-documents/parties';
import type {AllocationFacts} from './allocation-signing';
import {allocationDocumentLabels,type AllocationDocumentKind} from './allocation-document-kinds';

export function blindBoxAllocationSections(f:AllocationFacts){
 const lists=f.draws.map(d=>({title:'候选清单 · '+d.id,rows:d.snapshot.items.map(c=>({
  label:c.label+' · '+c.key,value:c.years.join('、')+' 款；概率 1/'+c.probability.denominator,
 }))}));
 return [...lists,{title:'本次实车保险披露',rows:f.policies.map(p=>({label:p.insurer+' · '+p.number,value:
  p.start+' 至 '+p.end+'；'+JSON.stringify(p.coverage)+'；保单条款 '+p.terms+'；保单原件编号 '+p.fileIds.join('、')}))}];
}
export function fillAllocationDocument(kind:AllocationDocumentKind,body:string,f:AllocationFacts,number:string,parties:ArchiveParty[]){
 const first=f.draws[0],last=f.draws[f.draws.length-1],pool=last.snapshot,redrawn=f.draws.length>1;
 const rot=f.rotation,reason=f.resume?'暂停后再次启用，免费首次抽取':rot?'正常轮换':f.recovery?'指定换用返程（'+
  (f.recovery.mechanism==='ORIGINAL_MODEL'?'优先安排原确认车型':'原套餐免费抽卡')+'），关联预约 '+f.recovery.designationId:'初次配车',period=f.startsAt+' 至 '+f.endsAt;
 const coverage=f.policies.map(p=>p.insurer+' / '+p.number+' / '+p.start+' 至 '+p.end).join('；');
 const owner=parties.find(p=>p.role==='OWNER')!,customer=parties.find(p=>p.role==='CUSTOMER')!;
 const isCross=f.actualLessorId!==f.originalLessorId;
 const related='配车单 '+f.allocationId,detail='见本文件候选与保险明细';
 const authority='基础订单 '+f.orderId+'，收退授权依据 '+f.terms.authorityReference;
 const pendingHandover='待实际办理，以对应B08实车交接记录为准';
 const fields:Record<string,string[]>=allocationDocumentLabels[kind].role==='allocation'?{
  '关联及事由':[f.orderId,f.mainNumber,f.segmentId,f.allocationId,reason,rot?.allocationId??f.resume?.allocationId??f.recovery?.allocationId??'无前序配车单',rot?.oldVin??f.resume?.oldVin??f.recovery?.oldVin??'本单尚未交付'],
  '套餐及版本':[f.packageName,f.poolVersionId+' / '+f.packageVersion,f.ruleVersionId,'R4，随原签约版本 '+f.packageHash],
  '本次单车供给区间':[f.startsAt,f.endsAt,f.segmentEndAt,pendingHandover,f.location,pool.checkedAt],
  '本次候选':[pool.fingerprint,String(pool.items.length),'1/'+pool.items.length,last.id],
  '乙方确认披露':[f.drawPresentedAt,last.createdAt,customer.name+'，本人账号提交所列清单摘要','以本次签署的抽取记录及各次披露版本为准'],
  '抽取类型和积分':[redrawn?'成功重抽1积分':'首抽0积分','按本人积分账户流水',redrawn?'1':'0',first.id],
  '轮换通知和办理条件':rot?[rot.oldVin,rot.deadline,rot.notice?.receivedAt??'尚无客户签收记录',rot.notice?String((Date.parse(rot.deadline)-Date.parse(rot.notice.receivedAt))/3600000):'尚未证实',f.poolVersionId,'小程序本人订单配车单 '+f.allocationId,f.location+' / '+f.startsAt]:Array(7).fill(f.recovery?'指定换用返程不适用':'首配不适用'),
  '车型名称及抽取项ID':[pool.items.map(c=>c.label).join('、'),pool.items.map(c=>c.key).join('、')],
  '当次可用年款':[pool.items.map(c=>c.label+'：'+c.years.join('、')).join('；'),last.id],
  '本项概率':['1/'+pool.items.length,(100/pool.items.length).toFixed(2)+'%'],
  '披露附件':[last.id,f.poolVersionId,pool.fingerprint,last.createdAt],
  '首抽结果':[first.id,first.createdAt,first.snapshot.items.find(v=>v.key===first.modelKey)!.label,String(first.modelYear),first.snapshot.fingerprint],
  '重抽处理':[redrawn?'成功':'未办理',redrawn?first.modelKey:'无',redrawn?pool.fingerprint:'无',redrawn?last.modelKey:'无',redrawn?'积分流水关联 '+last.id:'本次0积分'],
  '最终结果来源':[last.id,redrawn?first.id:'首抽',last.createdAt,'按本单冻结结果办理'],
  '实际车辆':[f.model,String(f.year),f.vin!,f.plateNumber!,f.condition],
  '实际出租方':[[f.actualLessorName,f.actualLessorCode,f.actualLessorAddress].filter(Boolean).join(' / '),f.actualLessorPhone],
  '保险披露':[coverage,detail+'；客户本人确认收悉于 '+f.disclosureReceivedAt+'，披露摘要 '+f.disclosureHash],
  '里程和费用':[String(f.kilometersPerMonth),'以本服务月实际交接里程记录核对','无单列特殊单价'],
  '段后占用月价':['未另行约定','不适用','不适用','本单未另行确定金钱义务'],
  '跨主体及驾驶':[isCross?'跨出租方':'同一出租方',isCross?related+' 对应B03另行签署，交付前核验归档':'无需B03',customer.name!+' / 驾驶资格 '+f.qualificationId,'按原签套餐和另行确认的用车区域'],
  '车辆确认':[f.confirmedAt,customer.name!+' / '+customer.partyId,number,'以本版及配车明细为准'],
  '实际周期与轮换完成':[pendingHandover,pendingHandover,pendingHandover,pendingHandover],
 }:{
  '关联合同':[f.orderId,f.mainNumber,f.segmentId,related,number],
  '甲方':[partyPrintValue(owner)],'乙方':[partyPrintValue(customer)],'丙方':[f.terms.platformContact],
  '丁方':[[f.actualLessorName,f.actualLessorCode,f.actualLessorAddress,f.actualLessorPhone].filter(Boolean).join(' / ')],
  '本次业务':[reason],
  '原车归还':[rot?'见原已签配车单 '+rot.allocationId:'首配无原车',rot?.oldVin??'无',rot?f.startsAt+' / '+f.location:'无',pendingHandover,pendingHandover],
  '丁方车辆':[f.model+' / '+f.year+' 款 / '+f.vin+' / '+f.plateNumber,f.condition+'；签署来源 '+f.agreementVersionId+' / '+f.agreementHash],
  '本次用车':[f.startsAt,f.endsAt,period,rot?.notice?.receivedAt??'见配车单披露记录',f.location,f.segmentId+' / '+f.segmentEndAt],
  '保险':[coverage,'以签署展示的保单条款为准',detail],
  '返程安排':['按原签套餐抽卡或用车段届满归还',owner.name!,related],
  '基础套餐月费':[f.terms.payee,authority],
  '指定、留用及服务费用':[reason,'本次无另收费用','本次0元，'+period],
  '运输及里程费用':[owner.name!+'，约定交接运输由原出租方负责，额外运输另行事前确认',String(f.kilometersPerMonth)+'公里','本次无特殊规则'],
  '履约保证金与退款':[f.terms.payee,(f.depositPaid/100).toFixed(2),(f.depositAvailable/100).toFixed(2),'本单不新增、扣划或跨主体抵扣保证金',f.terms.refundPayer+' / '+f.terms.channel],
  '丙方代收退权限':['按原签合同 '+authority,'本次配车无新增代收退或跨主体抵扣授权','本次新增授权范围为空'],
 };
 if(f.term){
  const t=f.term;
  ensure((!rot&&!f.resume&&!f.recovery)||f.position,409,'DRAW_BALANCE_SOURCE','换车及恢复配车须先核对已付时长和实际交还记录');
  const {balance,paid,use,active,mileage}=f.position?positionText(f.position,f.kilometersPerMonth):{
   balance:t.entitlementDays+' 天，自首次实际交付起 '+t.validityMonths+' 个月内有效',
   paid:'首月已付 30 天，尚未交付',use:'第 1 个月，已用 0 天',active:'尚未启用',mileage:f.kilometersPerMonth+' / 0 / '+f.kilometersPerMonth+' 公里',
  };
  if(allocationDocumentLabels[kind].role==='allocation'){
   fields['套餐及版本'][3]='R5，随原签约版本 '+f.packageHash;
   fields['本次单车供给区间'][2]=balance;
   fields['轮换通知与选择']=rot?[rot.oldVin,rot.deadline,rot.notice?.receivedAt??'尚无客户签收记录',
    rot.notice?String((Date.parse(rot.deadline)-Date.parse(rot.notice.receivedAt))/3600000):'尚未证实','免费换车',
    f.poolVersionId+' / 本人配车单 '+f.allocationId,f.location+' / '+f.startsAt,'正常轮换，实际交还见B08']:Array(8).fill(f.resume?'再次启用不适用':'首配不适用');
   fields['余量、里程与费用']=[balance,paid,use,f.resume?'重新实际交付后起算':active,mileage,
    f.resume?'恢复首抽免费，接收方 '+f.resume.receiver+'，交还地点 '+f.resume.returnLocation:'无'];
  }else{
   if(f.resume)fields['原车归还']=['原配车单 '+f.resume.allocationId,f.resume.oldVin,'已交还',f.resume.receivedAt,f.resume.receiptId];
   fields['本次用车'][2]=pendingHandover;
   fields['本次用车'][5]=[use,paid,f.resume?'重新实际交付后起算':f.position?'本次连续启用'+active:'首次启用待实际交付'].join('，');
   fields['返程安排'][0]='原套餐抽卡、有效留用或符合条件时归还暂停、订阅结束';
  }
 }
 return body.split('\n').map(line=>{
  if(!line.includes('【'))return line;
  const key=line.split(' ｜ ')[0],values=fields[key];
  ensure(values?.length===line.match(/【[^】]*】/g)?.length&&values.every(v=>typeof v==='string'&&v.trim()),
   409,'BLIND_BOX_ALLOCATION_DOCUMENT_FIELDS','请核对本次文书栏位 '+key);
  let i=0;return line.replace(/【[^】]*】/g,()=>values[i++]);
 }).join('\n');
}
