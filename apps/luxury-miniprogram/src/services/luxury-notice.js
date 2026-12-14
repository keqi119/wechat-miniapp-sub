// Local copy is read-only. A submission always needs the actual published record.
const notice = {
  "type": "luxury-application",
  "title": "宁达汽车豪车订阅申请须知",
  "content": "申请与签约\n上海宁达信息科技有限公司受理您的申请。提交后，我们会核对您的资料、用车需求和车辆档期。提交申请不收取费用，也不代表已签约、已锁车或已确认交车。请在签约前核对车型、期限、费用和交付安排。\n\n订阅费与履约保证金\n履约保证金与订阅费单独列示。请核对方案中的具体金额，签约后以合同载明的固定金额为准。信用核验不改变履约保证金金额。暂停用车期间，履约保证金保留。合同结束后按约定结算，退还应退余额。\n\n主驾订阅\n可选 3、6 或 12 个月，各档月费以所选方案为准。订阅费按月预付，首次支付首月订阅费，履约保证金另付。每个订阅月按 30 天计算。首次交车起 12 个月内可分次用车，无需每次用满整月。\n\n主驾暂停与恢复\n提出暂停申请后，经平台同意并实际收车才停止计时。恢复用车时先使用已付的剩余时长。例如已付 30 天，实际使用 10 天后完成暂停，还可使用 20 天。有效期届满后，剩余时长自动作废。最低付费承诺为 3 个月，到期累计付费不足 3 个月的，须补足差额。\n\n随机抽卡订阅\n抽取范围以签约套餐和当时可用的车辆为准。同一车辆按套餐连续使用最长 30 天，自实际交付起算。正常轮换至少提前 72 小时通知，首次抽取免费，须实际交还车辆。付费指定换用或留用原车须另行确认期间和费用。\n\n严重违约责任\n经核实违约事实并履行合同约定的程序，认定构成严重违约的，按合同载明的金额一次性扣收全部履约保证金，不予返还。同一损失或同一未履行部分不重复收取。\n\n资料与核验\n请提供本人真实、必要的资料。需要人工核验信用信息时，我们会另行说明并征得您的单独同意。阅读本须知不代表授权信用核验。请勿提供支付密码或验证码。您可在申请进度查看结果，也可联系 like@ndacar.com 咨询或申请复核。"
};
const creditType = 'luxury-credit-verification';
const previewUrl = '/pages/legal/index?luxuryNoticePreview=1';
function published(doc,type=notice.type){
  return doc?.type===type && doc.status==='PUBLISHED' && typeof doc.id==='string' && !!doc.id.trim() &&
    Number.isSafeInteger(doc.version) && doc.version>0 && typeof doc.confirmedAt==='string' && Number.isFinite(Date.parse(doc.confirmedAt)) &&
    typeof doc.title==='string' && !!doc.title.trim() && typeof doc.content==='string' && !!doc.content.trim();
}
async function getNotice(service,type=notice.type){
  let doc;
  try{doc=await service.getLegal(type);}
  catch(error){
    if(error?.statusCode===404 && error.code==='NOT_FOUND')return null;
    throw error;
  }
  if(!published(doc,type))throw Error('豪车申请说明尚未核实，请重新读取。');
  return doc;
}
function unchanged(previous,next,type=notice.type){
  return published(next,type) && previous?.type===type && previous?.id===next.id && previous.version===next.version &&
    previous.title===next.title && previous.content===next.content && previous.confirmedAt===next.confirmedAt;
}
function reader(service,doc,type=notice.type){
  if(!doc&&type===notice.type)return previewUrl;
  if(!published(doc,type))throw Error('申请说明已变化，请重新读取。');
  return service.previewLegalDocument(doc);
}
module.exports={notice,creditType,published,getNotice,unchanged,reader};
