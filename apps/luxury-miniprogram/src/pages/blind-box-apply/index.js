const service = require('../../services/index');
const { go, load, toastError } = require('../../utils/page');
const { openStatuses, shanghai } = require('../../services/blind-box-requests');

const disclosure = require('../../services/luxury-notice');
const noticeType=entry=>entry?.flex?'luxury-draw-application':undefined;
const empty = {
  entry:null, legal:null, monthOptions:[], monthIndex:0, subscriptionMonths:0, requestedStartDate:'', accepted:false,
  consentsCurrent:false, existing:null, pending:null, formError:'', authenticated:false,
};
const published = (document, type) => document?.type === type && document.status === 'PUBLISHED' &&
  document.id && Number.isSafeInteger(document.version) && document.version > 0 &&
  typeof document.title === 'string' && document.title.trim() &&
  typeof document.content === 'string' && document.content.trim();

Page({
  data:{...empty, today:'', busy:false, loading:true, error:''},
  onLoad(options) { this.id = options?.id; },
  onShow() { this.visible = true; return this.reload(); },
  onHide() { this.visible = false; this._loadRevision = (this._loadRevision || 0) + 1; },
  onUnload() { this.onHide(); this._disposed = true; },
  syncOwner() {
    const owner = service.blindBoxRequestOwner();
    if (owner !== this.owner) {
      this.owner = owner;
      this.setData({...empty, authenticated:!!owner});
    }
    return owner;
  },
  reload() {
    const owner = this.syncOwner();
    if (this.command) return;
    return load(this, async () => {
      const today = shanghai(Date.now()).slice(0, 10);
      if (!owner) return {...empty, today};
      const pending = service.blindBoxPending();
      if (pending && pending.phase !== 'refresh') return {...empty, pending, today, authenticated:true};
      const [entry, loginDocs, context, requests] = await Promise.all([
        service.getBlindBoxPackage(this.id),
        service.getLoginDocuments(), service.refreshContext(), service.getBlindBoxRequests(),
      ]);
      if (entry.id !== this.id) throw Error('套餐版本已变化，请返回订阅目录。');
      if (loginDocs?.length !== 2 || loginDocs.some((doc, i) => !published(doc, ['terms', 'privacy'][i]))) {
        throw Error('当前用户协议或隐私政策暂不可核对，请重新读取。');
      }
      const consentsCurrent = context.authenticated && loginDocs.every(doc =>
        context.consents.some(consent => consent.documentId === doc.id && consent.version === doc.version)
      );
      const legal=await disclosure.getNotice(service,noticeType(entry));
      const monthOptions = entry.flex?entry.tiers:Array.from({length:entry.validityMonths - entry.minimumSegmentMonths + 1},
        (_, i) => (i + entry.minimumSegmentMonths) + ' 个月');
      const accepted = !pending && this.data.accepted && this.data.entry?.packageHash === entry.packageHash &&
        disclosure.unchanged(this.data.legal,legal,noticeType(entry));
      const existing = requests.items.find(item => openStatuses.includes(item.status)) || null;
      const monthIndex=this.data.entry?.packageHash===entry.packageHash && this.data.monthIndex < monthOptions.length ? this.data.monthIndex : 0;
      return {entry, legal, monthOptions, accepted, today, consentsCurrent, existing, pending:null,
        monthIndex,subscriptionMonths:entry.flex?monthOptions[monthIndex]:0,
        authenticated:true, formError:''};
    }, {clearOnError:['entry', 'legal'], onLoaded: () => {
      if (owner && owner === service.blindBoxRequestOwner()) service.clearBlindBoxRefresh();
    }}).finally(() => { if (!this._disposed && this.visible) this.syncOwner(); });
  },
  canEdit() {
    return this.visible && this.owner && this.owner === service.blindBoxRequestOwner() &&
      !this.data.busy && !this.data.loading && !this.data.error && !this.data.pending && !this.data.existing &&
      this.data.entry?.canApply && this.data.consentsCurrent;
  },
  chooseDate(event) {
    if (this.canEdit()) this.setData({requestedStartDate:event.detail.value, formError:''});
  },
  chooseTier(event) {
    if(this.data.entry?.flex)this.chooseMonths({detail:{value:event.currentTarget.dataset.index}});
  },
  chooseMonths(event) {
    const monthIndex = Number(event.detail.value);
    if (this.canEdit() && Number.isInteger(monthIndex) && monthIndex >= 0 && monthIndex < this.data.monthOptions.length) {
      this.setData({monthIndex,subscriptionMonths:this.data.entry.flex?this.data.monthOptions[monthIndex]:0,accepted:false,formError:''});
    }
  },
  accept(event) {
    if (this.canEdit() && disclosure.published(this.data.legal,noticeType(this.data.entry))) this.setData({accepted:event.detail.value.includes('read'), formError:''});
  },
  openProfile() { go('/pages/profile/index'); },
  browse() { go('/pages/home/index'); },
  progress() {
    if (this.owner !== service.blindBoxRequestOwner()) return;
    const id = this.data.existing?.id;
    go('/pages/blind-box-progress/index' + (id ? '?id=' + encodeURIComponent(id) : ''));
  },
  openLegal() {
    if (!this.visible || !this.owner || this.owner!==service.blindBoxRequestOwner()) return;
    try { go(disclosure.reader(service,this.data.legal,noticeType(this.data.entry))); } catch (error) { toastError(error); }
  },
  async submit() {
    const owner = this.syncOwner();
    const {entry, legal, accepted, requestedStartDate, monthIndex, pending} = this.data;
    if (!owner || !this.visible || this.command || this.data.busy) return;
    if (pending ? pending.phase === 'refresh' : !this.canEdit() || !accepted || !requestedStartDate || !disclosure.published(legal,noticeType(entry))) return;
    this.command = true;
    this.setData({busy:true, formError:''});
    try {
      const result = await service.submitBlindBoxRequest(pending ? undefined : {
        poolVersionId:entry.id, packageHash:entry.packageHash, requestedStartDate,
        ...(entry.flex?{ruleVersionId:entry.ruleVersionId,subscriptionMonths:entry.tiers[monthIndex]}:
          {segmentMonths:entry.minimumSegmentMonths + monthIndex}),
        consents:[{documentId:legal.id, version:legal.version}],
      });
      if (!this._disposed && this.visible && owner === service.blindBoxRequestOwner()) {
        this.setData({existing:result, pending:null, accepted:false});
        go('/pages/blind-box-progress/index?id=' + encodeURIComponent(result.id));
      }
    } catch (error) {
      if (!this._disposed && this.visible && owner === service.blindBoxRequestOwner()) {
        const pending = service.blindBoxPending();
        this.setData({pending, formError:error.message, ...(pending?.phase === 'refresh' ? {accepted:false} : {})});
      }
    } finally {
      this.command = false;
      if (!this._disposed) {
        this.setData({busy:false});
        if (this.visible && this.syncOwner() !== owner) await this.reload();
      }
    }
  },
});
