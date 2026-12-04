// Compact one-unit duration for turn status: 12s, 4m, 3h, 2d.
// Separate file so node can test it (app.js is a DOM-bound IIFE).
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.Format = api;
})(typeof self !== 'undefined' ? self : this, () => {
  function duration(ms) {
    const s = Math.max(0, Math.floor(ms / 1000));
    if (s < 60) return `${s}s`;
    if (s < 3600) return `${Math.floor(s / 60)}m`;
    if (s < 86400) return `${Math.floor(s / 3600)}h`;
    return `${Math.floor(s / 86400)}d`;
  }

  return { duration };
});
