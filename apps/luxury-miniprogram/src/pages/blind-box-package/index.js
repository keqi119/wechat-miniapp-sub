const service = require('../../services/index');
const {load, go} = require('../../utils/page');

Page({
  data: {entry: null, loading: true, error: ''},
  onLoad(options) { this.id = options?.id; },
  onShow() { return this.reload(); },
  onUnload() { this._disposed = true; },
  reload() {
    this.setData({entry: null});
    return load(this, async () => {
      const entry = await service.getBlindBoxPackage(this.id);
      const displayName = (entry.name || '').replace(/(?:随机)?盲盒/g, '随机抽卡');
      return {entry: {...entry, displayName}};
    }, {clearOnError: ['entry']});
  },
  coverFailed(event) {
    const {id,src}=event.currentTarget.dataset,entry=this.data.entry;
    if(entry?.id===id && src && entry?.editorial?.photo===src)this.setData({entry:{...entry,editorial:null}});
  },
  storyFailed(event) {
    const {id,slot,src}=event.currentTarget.dataset,entry=this.data.entry;
    if(!src||entry?.id!==id||!entry.album)return;
    if(slot==='detail'&&entry.album.detail===src)this.setData({'entry.album.detail':null});
    if(slot==='away'&&entry.album.away?.photo===src)this.setData({'entry.album.away.photo':null});
  },
  imageFailed(event) {
    const {key,src}=event.currentTarget.dataset;
    const index=this.data.entry?.models?.findIndex(item=>item.key===key && item.poster===src);
    if(index>=0)this.setData({['entry.models['+index+'].poster']:null});
  },
  apply() {
    const {entry, loading, error} = this.data;
    if (!loading && !error && entry?.id === this.id && entry.canApply && entry.packageHash) {
      go('/pages/blind-box-apply/index?id=' + encodeURIComponent(entry.id));
    }
  }
});
