Component({
  properties: {
    imageUrl: { type: String, value: '' },
    thumbnail: { type: Boolean, value: false },
  },
  data: { failedUrl: '' },
  observers: {
    imageUrl() {
      if (this.data.failedUrl) this.setData({ failedUrl: '' });
    },
  },
  methods: {
    coverFailed(event) {
      const { imageUrl } = event.currentTarget.dataset;
      if (imageUrl === this.data.imageUrl) this.setData({ failedUrl: imageUrl });
    },
  },
});
