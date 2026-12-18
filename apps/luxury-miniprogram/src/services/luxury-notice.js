// Local copy is read-only. A submission always needs the actual published record.
const notice = {
  "type": "luxury-application",
  "title": "宁达汽车豪车订阅申请须知",
  "content": "一、申请与审核\n本须知适用于宁达汽车豪车主驾订阅。上海宁达信息科技有限公司作为平台受理申请，核验申请资料、驾驶资格、所选方案及车辆档期。实际出租方以签约文件载明的主体为准。\n提交申请不收费，不构成签约、锁车或交付承诺。审核通过不等同于预约已确认。签约前，请核对出租方、车型及年款范围、费用、里程额度、保险和交还安排。\n\n二、首次启用与档期确认\n首次启用主驾，所选车型在申请起租日及履约所需期间有合格可用档期，且可落实交付的，可选申请当日或以后的日期，不受普通车型提前3个工作日、稀缺车型提前7个自然日的限制。\n平台与出租方应核实车辆是否符合所选车型、年款及交付条件，并核对所需期间的实际供给、车辆占用及交付时间、地点。仅有车辆登记、车型上架或当日显示空闲，不足以认定具备可用档期。无合格档期的，不予确认该日期。\n首次启用仅免除上述预约提前期限。预约以出租方和平台确认的安排为准。合同经各方有效签署并满足约定生效条件后生效。实际交付仍须符合资格、付款、签署及交接要求。\n\n三、订阅档位与付款\n主驾订阅可选3个月、6个月或12个月档，分别对应90日、180日或360日用车时长。各档有效期均自首次实际交付时起算12个月。每累计实际用车30日为一个订阅月，每日按24小时计，无须预先确定单次连续用车时长。\n主驾月费及履约保证金按所选档位分别核定，签约时锁定具体金额。首次交付前仅支付首月订阅费及履约保证金。此后逐月预付，已付时长用尽且继续用车的，应于下一订阅月开始前支付该月订阅费。信用核验不改变履约保证金金额。\n\n四、暂停、恢复与后续预约\n您可在用车期间申请暂停，无须连续用满一个订阅月。平台同意且有权接收人实际收回车辆后暂停计时。仅提出申请或自行停放车辆不发生停计效力。暂停不延长有效期，不预收尚未开始月份的订阅费。\n暂停期间保留履约保证金、剩余用车总时长、其中已付未用时长及当期剩余里程。恢复后先使用已付余额，不重复计收已付订阅费。换车不重置当期里程，订阅月末未用里程不结转至下一订阅月。\n暂停后恢复或再次启用主驾、申请场景换用，普通车型须至少提前3个工作日申请，事先列明的稀缺车型须至少提前7个自然日申请。确认车型范围不构成后续交付同一辆实车的承诺。\n\n五、最低付费承诺与到期结算\n各档最低付费承诺均为三个月。出租方已按约提供合理预约及供车条件，因您自身原因未用完的时长届满失效，已付未用部分的订阅费依约不予退还。\n正常届满时，最低承诺金额按锁定月费的三倍核算，扣除已计入承诺的实付、已列未付应收及经确认的减免、抵充金额，仅补列差额。已列未付款项仍应清偿，超出最低承诺且未启用的月份不补收。供方原因、提前解除及依法应予退费的情形另行结算。\n\n六、履约保证金及责任\n履约保证金与订阅费分别核算。届满时，按合同约定以实际可用保证金抵付最低承诺项下欠付租金。符合保证金退还条件且车辆已交还的，无争议余额在相应结算确认后七个工作日内退还。\n对逾期欠付或迟还、拒不返还或隐匿车辆、擅自转租、危险驾驶等行为，应依合同约定的具体条件核实。构成严重违约且履行约定程序的，出租方有权依合同一次性扣收全部履约保证金并不予返还。同项已扣收金额不重复计收。具体情形、程序及责任以签署的合同为准。\n\n七、资料核验与联系\n请提供真实、必要的申请资料。阅读或确认本须知不构成对人工信用核验的授权。确需核验的，平台将另行说明并征得您的单独同意。请勿提供账户密码或验证码。您可通过申请详情或联系 like@ndacar.com 咨询及申请复核。"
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
