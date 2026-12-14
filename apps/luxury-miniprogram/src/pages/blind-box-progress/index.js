const service = require('../../services/index');
const { isBlindBoxSigningTask } = require('../../services/blind-box-requests');
const { confirm, go, load, toastError } = require('../../utils/page');

const privateData = {
  entry:null, items:[], page:1, total:0, pageSize:20, pending:null, submission:null,
  credit:null, creditAccepted:false, creditError:'', accepted:false, cancelReason:'', formError:'', handoffError:'',
};

Page({
  data:{...privateData, detail:false, authenticated:false, busy:false, loading:true, error:''},
  onLoad(options) { this.id = options?.id; this.setData({detail:!!this.id}); },
  onShow() { this.visible = true; return this.reload(); },
  onHide() { this.visible = false; this._loadRevision = (this._loadRevision || 0) + 1; },
  onUnload() { this.onHide(); this._disposed = true; },
  syncOwner() {
    const owner = service.blindBoxRequestOwner();
    if (owner !== this.owner) {
      this.owner = owner;
      this.setData({...privateData, authenticated:!!owner});
    }
    return owner;
  },
  canEdit() {
    return this.visible && !this._disposed && this.owner && this.owner === service.blindBoxRequestOwner() &&
      !this.data.busy && !this.data.loading && !this.data.error && !this.data.pending;
  },
  reload() {
    const owner = this.syncOwner();
    if (this.command) return;
    this.setData({formError:'', handoffError:''});
    return load(this, async () => {
      if (!owner) return {...privateData, authenticated:false};
      if (!this.id) {
        const submission = service.blindBoxPending();
        this.setData({submission});
        return {...await service.getBlindBoxRequests(this.data.page), submission, authenticated:true};
      }
      const pending = service.blindBoxPending(this.id);
      this.setData({pending});
      const entry = await service.getBlindBoxRequest(this.id);
      let credit = null, creditError = '';
      if (entry.actions.creditReview) {
        try {
          const result = await service.getCreditReview(entry.applicationId);
          if (result?.applicationId !== entry.applicationId) throw Error('信用核验来源无法确认，请重新读取。');
          credit = result;
        } catch (error) {
          if (error.statusCode === 401) throw error;
          creditError = error.message || '信用核验暂时无法读取。';
        }
      }
      const previous = this.data.entry;
      const accepted = !pending && this.data.accepted && previous?.revision === entry.revision &&
        previous?.quoteHash === entry.quoteHash && previous?.quote?.sharingNotice.contentHash === entry.quote?.sharingNotice.contentHash;
      const creditAccepted = !pending && this.data.creditAccepted && this.data.credit?.applicationId === credit?.applicationId &&
        this.data.credit?.creditRevision === credit?.creditRevision && this.data.credit?.document?.id === credit?.document?.id &&
        this.data.credit?.document?.version === credit?.document?.version;
      return {entry, credit, creditError, accepted, creditAccepted, authenticated:true,
        pending:pending?.phase === 'refresh' ? null : pending};
    }, {clearOnError:['entry', 'items', 'credit'], onLoaded: () => {
      if (this.id && owner && owner === service.blindBoxRequestOwner()) service.clearBlindBoxRefresh(this.id);
    }}).finally(() => { if (!this._disposed && this.visible) this.syncOwner(); });
  },
  previous() {
    if (this.canEdit() && this.data.page > 1) {
      this.setData({page:this.data.page - 1});
      return this.reload();
    }
  },
  next() {
    if (this.canEdit() && this.data.page * this.data.pageSize < this.data.total) {
      this.setData({page:this.data.page + 1});
      return this.reload();
    }
  },
  open(event) {
    const id = event.currentTarget.dataset.id;
    if (this.canEdit() && this.data.items?.some(item => item.id === id)) {
      go('/pages/blind-box-progress/index?id=' + encodeURIComponent(id));
    }
  },
  resumeSubmission() {
    if (this.owner && this.owner === service.blindBoxRequestOwner() && this.data.submission?.body?.poolVersionId) {
      go('/pages/blind-box-apply/index?id=' + encodeURIComponent(this.data.submission.body.poolVersionId));
    }
  },
  openProfile() { go('/pages/profile/index'); },
  openAllocation(event) {
    const id=event?.currentTarget?.dataset?.orderId;
    const rows=this.data.detail?[this.data.entry]:this.data.items;
    if(this.canEdit() && rows.some(row=>row && row.status==='CONFIRMED' && row.orderId===id)) {
      go('/pages/blind-box-allocation/index?orderId='+encodeURIComponent(id));
    }
  },
  browse() { go('/pages/home/index'); },
  async openElectronicWorkspace() {
    const {entry} = this.data;
    if (!this.canEdit() || !entry?.actions.electronicWorkspace) return;
    const owner = this.owner, current = () => !this._disposed && this.visible && owner === service.blindBoxRequestOwner();
    this.command = true;
    this.setData({busy:true, handoffError:''});
    try {
      const latest = await service.getBlindBoxRequest(this.id);
      if (!current()) return;
      if (latest.id !== this.id || latest.status !== 'CONFIRMED' || !latest.actions.electronicWorkspace ||
          latest.orderId !== entry.orderId || latest.quoteHash !== entry.quoteHash) {
        throw Error('本单电子合同办理条件已变化，请刷新进度。');
      }
      const orderId = latest.orderId;
      const [workspace, list] = await Promise.all([
        service.getElectronicWorkspace(orderId), service.getElectronicDocuments({orderId}),
      ]);
      if (!current()) return;
      if (workspace?.orderId !== orderId || workspace.contractMode !== 'ELECTRONIC' ||
          !workspace.readiness?.some(row => row.kind === 'SUBSCRIPTION' && row.resourceId === orderId && row.businessHash === latest.quoteHash) ||
          !Array.isArray(list?.items) || list.items.length !== list.total) {
        throw Error('本单电子合同来源暂时无法核对，请刷新进度。');
      }
      const candidates = list.items.filter(task => isBlindBoxSigningTask(task, orderId));
      if (!candidates.length) throw Error('等待运营准备本单电子合同，请稍后刷新。');
      if (candidates.length !== 1) throw Error('本单电子合同版本待核对，请联系运营。');
      const [candidate] = candidates;
      const task = await service.getElectronicDocument(candidate.id);
      if (!current()) return;
      if (!isBlindBoxSigningTask(task, orderId) || task.id !== candidate.id ||
          task.archiveVersionId !== candidate.archiveVersionId || task.sourceSha256 !== candidate.sourceSha256) {
        throw Error('本单电子合同版本已变化，请重新读取。');
      }
      go('/pages/electronic-contracts/index?orderId=' + encodeURIComponent(orderId) +
        '&taskId=' + encodeURIComponent(task.id) + '&blindBoxRequestId=' + encodeURIComponent(latest.id));
    } catch (error) {
      if (current()) this.setData({handoffError:error.message});
    } finally {
      this.command = false;
      if (!this._disposed) {
        this.setData({busy:false});
        if (this.visible && this.syncOwner() !== owner) await this.reload();
      }
    }
  },
  acceptOffer(event) {
    if (this.canEdit() && this.data.entry?.actions.confirm) this.setData({accepted:event.detail.value.includes('confirm')});
  },
  changeReason(event) {
    if (this.canEdit() && this.data.entry?.actions.cancel) this.setData({cancelReason:event.detail.value});
  },
  openSharing() { this.openDocument(this.data.entry?.quote?.sharingNotice); },
  openCreditDocument() { this.openDocument(this.data.credit?.document); },
  openDocument(document) {
    if (!this.canEdit() || !document) return;
    try { go(service.previewLegalDocument(document)); } catch (error) { toastError(error); }
  },
  async changeRequest(action) {
    const owner = this.syncOwner();
    const {entry, pending, accepted, cancelReason} = this.data;
    if (!owner || !this.visible || this.command || this.data.busy) return;
    if (pending) {
      if (pending.phase === 'refresh' || pending.action !== action) return;
    } else {
      if (!this.canEdit() || !entry?.actions[action]) return;
      if (action === 'confirm' && (!accepted || Date.now() >= entry.quote.expiresAt) ||
          action === 'cancel' && !cancelReason.trim()) return;
    }
    this.command = true;
    this.setData({busy:true, formError:''});
    try {
      if (!pending) {
        const confirmed = action === 'confirm' ?
          await confirm(entry.flex?'确认订阅方案？':'确认首段方案？', '确认后可查看本单后续签署及费用安排。') :
          await confirm('取消盲盒申请？', '如需订阅，请重新提交申请并核对新档期。');
        if (!confirmed || !this.visible || owner !== service.blindBoxRequestOwner()) return;
        if (action === 'confirm' && Date.now() >= entry.quote.expiresAt) throw Error('本方案已过期，请重新读取。');
      }
      const result = action === 'confirm'
        ? await service.confirmBlindBoxRequest(this.id, pending ? undefined : {
          revision:entry.revision, quoteHash:entry.quoteHash,
          ownerSharing:{accepted:true, noticeHash:entry.quote.sharingNotice.contentHash},
        })
        : await service.cancelBlindBoxRequest(this.id, pending ? undefined : {revision:entry.revision, reason:cancelReason});
      if (!this._disposed && this.visible && owner === service.blindBoxRequestOwner()) {
        this.setData({entry:result, pending:null, accepted:false, cancelReason:'', credit:null, creditAccepted:false, creditError:''});
      }
    } catch (error) {
      if (!this._disposed && this.visible && owner === service.blindBoxRequestOwner()) {
        this.setData({pending:service.blindBoxPending(this.id), formError:error.message, accepted:false});
      }
    } finally {
      this.command = false;
      if (!this._disposed) {
        this.setData({busy:false});
        if (this.visible && this.syncOwner() !== owner) await this.reload();
      }
    }
  },
  confirmOffer() { return this.changeRequest('confirm'); },
  cancelRequest() { return this.changeRequest('cancel'); },
  retry() { return this.changeRequest(this.data.pending?.action); },
  acceptCredit(event) {
    if (this.canEdit() && this.data.credit?.canConsent) this.setData({creditAccepted:event.detail.value.includes('credit')});
  },
  acceptCreditConsent() { return this.changeCredit('ACCEPT'); },
  declineCreditConsent() { return this.changeCredit('DECLINE'); },
  withdrawCreditConsent() { return this.changeCredit('WITHDRAW'); },
  async changeCredit(decision) {
    if (!this.canEdit()) return;
    const owner = this.owner;
    const {credit, entry, creditAccepted} = this.data;
    if (!entry?.actions.creditReview || !credit || credit.applicationId !== entry.applicationId) return;
    if (decision === 'ACCEPT' && (!credit.canConsent || credit.consentCurrent || !credit.document || !creditAccepted) ||
        decision === 'DECLINE' && (!credit.canDecline || !credit.document) ||
        decision === 'WITHDRAW' && (!credit.canWithdraw || !credit.consent?.id)) return;
    this.command = true;
    this.setData({busy:true, creditError:''});
    let errorMessage = '';
    try {
      if (decision === 'WITHDRAW') {
        if (!await confirm('撤回核验授权？', '平台将停止发起新的核验，未确认的方案需要重新人工核对。')) return;
        if (!this.visible || owner !== service.blindBoxRequestOwner()) return;
        await service.withdrawCreditConsent(credit.applicationId, {consentId:credit.consent.id});
      } else {
        await service.submitCreditConsent(credit.applicationId, {documentId:credit.document.id, version:credit.document.version, decision});
      }
    } catch (error) {
      errorMessage = error.message || '核验授权暂时无法核对。';
    } finally {
      this.command = false;
      if (!this._disposed) this.setData({busy:false, creditAccepted:false, accepted:false});
    }
    if (this._disposed || !this.visible) return;
    if (errorMessage && owner === service.blindBoxRequestOwner()) this.setData({creditError:errorMessage});
    else await this.reload();
  },
});
