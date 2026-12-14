const term=require('./draw-term');
const { sceneTransport } = require('./maincar');

const base = '/customer/luxury/blind-box/requests';
const pageSize = 20;
const labels = {
  SUBMITTED: '已提交', IN_REVIEW: '运营审核中', NEEDS_INFO: '待补充资料',
  REJECTED: '申请未通过', QUOTED: '待确认首段方案', CONFIRMED: '已确认首段方案', CANCELLED: '申请已取消',
};
const openStatuses = ['SUBMITTED', 'IN_REVIEW', 'NEEDS_INFO', 'QUOTED'];
const signingStatuses = ['PREPARED', 'SIGNING', 'SIGNED', 'FILING', 'ARCHIVING', 'ARCHIVED'];
const text = value => typeof value === 'string' && !!value.trim();
const id = value => text(value) && value.length <= 128;
const sha256 = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
const integer = value => Number.isSafeInteger(value) && value >= 0;
const positive = value => integer(value) && value > 0;
const date = value => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) &&
  Number.isFinite(Date.parse(value)) && new Date(value).toISOString().slice(0, 10) === value;
const timestamp = value => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}T/.test(value) &&
  date(value.slice(0, 10)) && Number.isFinite(Date.parse(value));
const amount = fen => '¥' + (fen / 100).toLocaleString('en-US', {minimumFractionDigits:2, maximumFractionDigits:2});
const shanghai = value => new Date(value + 8 * 3600000).toISOString().slice(0, 16).replace('T', ' ');

function failure(code, message) {
  return Object.assign(new Error(message), {code});
}
function check(condition) {
  if (!condition) throw failure('BLIND_BOX_RESPONSE_INVALID', '盲盒申请资料暂时无法核对，请重新读取。');
}
function pathId(value) {
  if (!id(value)) throw failure('VALIDATION', '申请编号无效，请重新进入。');
  return encodeURIComponent(value);
}
function documentView(document) {
  check(id(document?.id) && positive(document.version) && text(document.title) &&
    text(document.content) && sha256(document.contentHash));
  return {id:document.id, version:document.version, title:document.title,
    content:document.content, contentHash:document.contentHash};
}
function isBlindBoxSigningTask(task, orderId) {
  return id(task?.id) && id(orderId) && task.orderId === orderId && task.kind === 'SUBSCRIPTION' &&
    task.archive?.sourceKind === 'BLIND_BOX_SUBSCRIPTION' && id(task.archiveVersionId) &&
    integer(task.revision) && sha256(task.sourceSha256) && signingStatuses.includes(task.status);
}
function quoteView(quote, row) {
  const {segmentMonths} = row;
  const flex=row.ruleVersionId===term.rule;
  check(flex===(quote.ruleVersionId===term.rule));
  if(flex)check(term.validTier(quote.subscription,segmentMonths)&&quote.validityMonths===quote.subscription.validityMonths&&
    quote.minimumMonths===3&&quote.orderTerms?.totalMonths===segmentMonths&&Date.parse(quote.endsAt)-Date.parse(quote.startsAt)===2592000000);
  const {monthlyFen, depositFen, minimumMonths, minimumRentFen, validityMonths, kilometersPerMonth,
    excessMileageFen, segmentRentFen, totalFen, startsAt, endsAt, expiresAt} = quote;
  check(quote.requestId === row.id && quote.poolVersionId === row.poolVersionId && quote.packageHash === row.packageHash &&
    quote.packageKey === row.packageKey && quote.packageName === row.packageName && positive(quote.packageVersion) &&
    ['subscription', 'allocation', 'crossLessor', 'designated', 'return',...(flex?['drawRules','settlement','handoverRules']:[])].every(role => {
      const document = quote.documents?.[role];
      return id(document?.id) && text(document.type) && positive(document.version) && sha256(document.contentHash);
    }) && [monthlyFen, depositFen, minimumMonths, minimumRentFen, validityMonths, kilometersPerMonth, excessMileageFen,
    segmentRentFen, totalFen].every(positive) && quote.segmentMonths === segmentMonths &&
    depositFen === monthlyFen * 2 && minimumRentFen === monthlyFen * minimumMonths &&
    validityMonths >= Math.max(minimumMonths, segmentMonths) && segmentRentFen === monthlyFen * (flex?1:segmentMonths) &&
    totalFen === segmentRentFen + depositFen && [startsAt, endsAt, expiresAt].every(timestamp) &&
    Date.parse(expiresAt) <= Date.parse(startsAt) && Date.parse(startsAt) < Date.parse(endsAt) &&
    text(quote.lessorName) && text(quote.platformName));
  let orderTerms;
  if(flex||quote.ruleVersionId==='BLIND_BOX_R4'){
    const terms=quote.orderTerms;
    check(terms&&positive(terms.totalMonths)&&terms.totalMonths>=Math.max(segmentMonths,minimumMonths)&&terms.totalMonths<=validityMonths&&
      ['customerAddress','handoverLocation','payee','refundPayer','collectionAgent','refundAgent','channel','platformContact','authorityReference'].every(key=>text(terms[key])));
    orderTerms=terms;
  }
  return {
    orderTerms,monthlyFeeText:amount(monthlyFen), depositText:amount(depositFen),
    minimumMonths, minimumRentText:amount(minimumRentFen), validityMonths,
    kilometersPerMonth, excessText:amount(excessMileageFen),
    segmentMonths, segmentRentText:amount(segmentRentFen), totalText:amount(totalFen),
    startsAtText:shanghai(Date.parse(startsAt)), endsAtText:shanghai(Date.parse(endsAt)), expiresAtText:shanghai(Date.parse(expiresAt)),
    expiresAt:Date.parse(expiresAt), expired:Date.parse(expiresAt) <= Date.now(),
    lessorName:quote.lessorName, platformName:quote.platformName, subscriptionVersion:quote.documents.subscription.version,
    sharingNotice:documentView(quote.sharingNotice),
  };
}
function requestView(row) {
  check(row && id(row.id) && integer(row.revision) && Object.hasOwn(labels, row.status) &&
    ['PERFORMANCE', 'BUSINESS'].includes(row.packageKey) && text(row.packageName) &&
    id(row.poolVersionId) && sha256(row.packageHash) && date(row.requestedStartDate) &&
    positive(row.segmentMonths) && row.segmentMonths <= 12 && (row.ruleVersionId!==term.rule||term.months.includes(row.segmentMonths)) &&
    (row.note == null || typeof row.note === 'string') && timestamp(row.createdAt) && timestamp(row.updatedAt) &&
    (row.applicationId == null || id(row.applicationId)) && (row.orderId == null || id(row.orderId)) &&
    (row.status === 'CONFIRMED' ? id(row.orderId) : row.orderId == null));
  const actions = row.actions;
  check(typeof actions?.cancel === 'boolean' && typeof actions.confirm === 'boolean' &&
    (!actions.cancel || openStatuses.includes(row.status)) &&
    (!actions.confirm || row.status === 'QUOTED') &&
    (!actions.creditReview || actions.creditReview === true && openStatuses.includes(row.status) && id(row.applicationId)) &&
    (!actions.electronicWorkspace || actions.electronicWorkspace === true && row.status === 'CONFIRMED' && id(row.orderId)));
  check(row.quote == null ? row.quoteHash == null && !['QUOTED', 'CONFIRMED'].includes(row.status) : sha256(row.quoteHash));
  const quote = row.quote == null ? null : quoteView(row.quote, row);
  return {
    id:row.id, revision:row.revision, status:row.status,
    statusText:row.ruleVersionId===term.rule?labels[row.status].replace('首段方案','订阅方案'):labels[row.status],
    packageKey:row.packageKey, packageName:row.packageName, poolVersionId:row.poolVersionId, packageHash:row.packageHash,
    ...(row.ruleVersionId===term.rule?{flex:true,days:row.segmentMonths*30,validity:row.segmentMonths===12?15:12}:{}),
    requestedStartDate:row.requestedStartDate, segmentMonths:row.segmentMonths, note:row.note || '',
    createdAtText:shanghai(Date.parse(row.createdAt)), updatedAtText:shanghai(Date.parse(row.updatedAt)),
    quote, quoteHash:row.quoteHash ?? null, applicationId:row.applicationId ?? null, orderId:row.orderId ?? null,
    actions:{cancel:actions.cancel, confirm:actions.confirm && !quote.expired, creditReview:actions.creditReview === true,
      electronicWorkspace:actions.electronicWorkspace === true},
  };
}
function submitBody(input) {
  const consent = input?.consents?.[0];
  const flex=input?.ruleVersionId===term.rule;
  if (!id(input?.poolVersionId) || !sha256(input.packageHash) || !date(input.requestedStartDate) ||
      input.requestedStartDate < shanghai(Date.now()).slice(0, 10) ||
      (flex?(!term.months.includes(input.subscriptionMonths)||input.segmentMonths!==undefined):
        (!positive(input.segmentMonths)||input.segmentMonths>12||input.subscriptionMonths!==undefined||input.ruleVersionId!==undefined)) ||
      !Array.isArray(input.consents) || input.consents.length !== 1 || !id(consent?.documentId) || !positive(consent.version)) {
    throw failure('VALIDATION', flex?'请选择期望交车日期和订阅周期，并同意当前申请说明。':'请选择有效的起租日和首段月数，并同意当前申请说明。');
  }
  return {poolVersionId:input.poolVersionId, packageHash:input.packageHash, requestedStartDate:input.requestedStartDate,
    ...(flex?{ruleVersionId:term.rule,subscriptionMonths:input.subscriptionMonths}:{segmentMonths:input.segmentMonths}), consents:[{documentId:consent.documentId, version:consent.version}]};
}
function mutationBody(action, input) {
  if (!integer(input?.revision)) throw failure('VALIDATION', '请重新读取当前申请。');
  if (action === 'confirm') {
    if (!sha256(input.quoteHash) || input.ownerSharing?.accepted !== true || !sha256(input.ownerSharing.noticeHash)) {
      throw failure('VALIDATION', '请核对本版方案并同意信息共享告知。');
    }
    return {revision:input.revision, quoteHash:input.quoteHash,
      ownerSharing:{accepted:true, noticeHash:input.ownerSharing.noticeHash}};
  }
  if (!text(input.reason) || input.reason.trim().length > 1000) throw failure('VALIDATION', '请填写取消申请的原因。');
  return {revision:input.revision, reason:input.reason.trim()};
}
function matchesSubmission(row, body) {
  return row.poolVersionId === body.poolVersionId && row.packageHash === body.packageHash &&
    row.requestedStartDate === body.requestedStartDate && row.segmentMonths === (body.subscriptionMonths||body.segmentMonths) && !!row.flex===(body.ruleVersionId===term.rule);
}

function createBlindBoxRequestApi(config, request, platform) {
  const transport = sceneTransport(config, request, platform, ':blind-box-requests');
  const keyFor = id => id ? 'request:' + id : 'submit';
  const pending = (id) => transport.journal().commands[keyFor(id)] || null;

  async function getBlindBoxRequests(page = 1) {
    if (!positive(page)) throw failure('VALIDATION', '申请列表页码无效。');
    const raw = await transport.call('GET', base, {page, pageSize});
    check(raw?.page === page && raw.pageSize === pageSize && integer(raw.total) &&
      Array.isArray(raw.items) && raw.items.length <= pageSize && raw.items.length <= raw.total);
    const items = raw.items.map(requestView);
    check(new Set(items.map(row => row.id)).size === items.length);
    return {items, total:raw.total, page, pageSize};
  }
  async function getBlindBoxRequest(id) {
    const row = requestView(await transport.call('GET', base + '/' + pathId(id)));
    check(row.id === id);
    return row;
  }

  async function command(action, id, input) {
    const owner = transport.owner();
    if (!owner) throw failure('AUTH_REQUIRED', '请先登录。');
    const key = keyFor(id);
    const url = id ? base + '/' + pathId(id) + '/' + action : base;
    const lock = JSON.stringify([owner, key]);
    if (transport.running.has(lock)) throw failure('BUSY', '请求正在处理，请稍候。');
    let saved = pending(id);
    if (saved?.phase === 'refresh') throw failure('REFRESH_REQUIRED', '业务资料已变化，请重新读取并核对。');
    if (saved && saved.action !== action) throw failure('BLIND_BOX_PENDING', '请先核对上次操作结果。');
    if (!saved) {
      const body = id ? mutationBody(action, input) : submitBody(input);
      const idempotencyKey = 'blind-box-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2);
      saved = {action, phase:'unknown', body:{...body, idempotencyKey}};
      transport.save(key, saved);
    }
    const matches = row => action === 'submit' ? matchesSubmission(row, saved.body) :
      row.id === id && row.revision > saved.body.revision && (action === 'cancel' ? row.status === 'CANCELLED' :
        row.status === 'CONFIRMED' && row.quoteHash === saved.body.quoteHash);

    transport.running.add(lock);
    try {
      if (saved.phase === 'unknown') {
        let raw;
        try {
          raw = await transport.call('POST', url, saved.body);
        } catch (error) {
          if (transport.owner() === owner && error.statusCode >= 400 && error.statusCode < 500 &&
              ![408, 429].includes(error.statusCode)) transport.save(key, {...saved, phase:'refresh'});
          throw error;
        }
        const receipt = requestView(raw);
        check(matches(receipt));
        saved = {...saved, phase:'readback', receipt:{id:receipt.id, revision:receipt.revision,
          poolVersionId:receipt.poolVersionId, packageHash:receipt.packageHash, orderId:receipt.orderId}};
        transport.save(key, saved);
      }
      const row = await getBlindBoxRequest(saved.receipt.id);
      const {receipt} = saved;
      transport.assertOwner(owner);
      check(matches(row) && row.revision >= receipt.revision && row.poolVersionId === receipt.poolVersionId &&
        row.packageHash === receipt.packageHash && (action !== 'confirm' || row.orderId === receipt.orderId));
      transport.save(key, null);
      return row;
    } finally {
      transport.running.delete(lock);
    }
  }
  return {
    blindBoxRequestOwner: transport.owner,
    blindBoxPending: pending,
    clearBlindBoxRefresh(id) {
      if (pending(id)?.phase === 'refresh') transport.save(keyFor(id), null);
    },
    getBlindBoxRequests, getBlindBoxRequest,
    submitBlindBoxRequest: input => command('submit', null, input),
    confirmBlindBoxRequest: (id, input) => command('confirm', id, input),
    cancelBlindBoxRequest: (id, input) => command('cancel', id, input),
  };
}

module.exports = { createBlindBoxRequestApi, isBlindBoxSigningTask, openStatuses, sha256, shanghai };
