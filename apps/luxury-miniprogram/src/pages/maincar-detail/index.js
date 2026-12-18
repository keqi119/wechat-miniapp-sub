const service = require('../../services/index');
const {presentationFor,featureFor} = require('../../services/vehicle-presentation');
const { load, go } = require('../../utils/page');

Page({
  data: { loading: true, error: '', entry: null, selectedTerm:null, previewOnly:false },
  onLoad(options) { this.id = options.id; },
  onShow() { return this.reload(); },
  onUnload() { this._disposed = true; },
  reload() {
    return load(this, async () => {
      const offer = await service.getMainCarOffer(this.id);
      const definitions = new Map((offer.sceneModels || []).map(model => [model.id, model]));
      const sceneModelCards = (offer.sceneModelCards || []).map(card => {
        const model = definitions.get(card.id);
        const presentationModels = model ? [{...model,reference:card.coverImageUrl}] : [];
        return {...card, label:presentationFor(presentationModels)?.label || card.label, presentationModels};
      });
      const prices=offer.termPrices||[];
      const selectedTerm=prices.find(t=>t.months===this.data.selectedTerm?.months)||prices[0]||null;
      const previewOnly=!!(offer.segmented&&!offer.monthlyApplication&&(offer.canApply||prices.length===3));
      return {selectedTerm,previewOnly,entry: {...offer, feature:offer.album||featureFor(offer.models), fallback:offer.coverImageUrl, modelText:presentationFor(offer.models)?.label || offer.modelText, sceneModelCards}};
    }, {clearOnError: ['entry']});
  },
  chooseMonths(e) {
    if(this.data.loading||this.data.error)return;
    const selectedTerm=this.data.entry?.termPrices?.find(t=>t.months===Number(e.currentTarget.dataset.months));
    if(selectedTerm)this.setData({selectedTerm});
  },
  artError(e) {
    const {entry}=this.data;
    if (entry?.feature?.cover===e.currentTarget.dataset.src) {
      const local=featureFor(entry.models);
      const source=entry.feature.cover;
      const next=local&&source!==local.cover&&source!==local.detail?local:
       source!==entry.feature.detail?{...entry.feature,cover:entry.feature.detail,credits:{cover:entry.feature.credits?.detail||'AI 生成'}}:null;
      this.setData({'entry.feature':next});
    }
  },
  openProfile() { go('/pages/profile/index'); },
  openNotice() { go('/pages/legal/index?type=luxury-application'); },
  apply() {
    const {entry, loading, error} = this.data;
    if (entry && entry.id === this.id && (entry.directOrder || entry?.canApply || entry.firstUseDateCheck || this.data.previewOnly) && !loading && !error) {
      const months=this.data.selectedTerm?.months;
      go((entry.directOrder?'/pages/direct/confirm/index?id=':'/pages/maincar-application/index?id=')+encodeURIComponent(entry.id)+(months?'&months='+months:''));
    }
  }
});
