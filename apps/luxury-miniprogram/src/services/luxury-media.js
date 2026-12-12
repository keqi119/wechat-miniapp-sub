function catalogCoverUrl(path, apiBase) {
  if (typeof path !== 'string' || typeof apiBase !== 'string' || path.trim() !== path) return null;
  return /^\/api\/public\/media\/[A-Za-z0-9_-]{1,200}$/.test(path) ? apiBase + path : null;
}

module.exports = { catalogCoverUrl };
