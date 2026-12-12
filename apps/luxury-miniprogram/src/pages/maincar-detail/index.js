const service = require('../../services/index');
const {presentationFor} = require('../../services/vehicle-presentation');
const { load, go } = require('../../utils/page');

Page({
  data: { loading: true, error: '', entry: null },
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
      return {entry: {...offer, fallback:offer.coverImageUrl, modelText:presentationFor(offer.models)?.label || offer.modelText, sceneModelCards}};
    }, {clearOnError: ['entry']});
  },
  openProfile() { go('/pages/profile/index'); },
  apply() {
    const {entry, loading, error} = this.data;
    if (entry?.id === this.id && entry?.canApply && !loading && !error) {
      go('/pages/maincar-application/index?id=' + encodeURIComponent(entry.id));
    }
  }
});
