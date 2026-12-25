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

  // Which open chats lost a file the store had already shown. A chat that has not
  // written its file yet is NOT lost: omp names the file when the turn starts, so
  // marking it early would flag every new chat and lock its composer.
  // `complete: false` means the directory could not be read at all, so nothing is
  // known and no chat may be flagged.
  function lostAfterScan(seen, items, complete) {
    if (complete === false) return [];
    const onDisk = new Set((items || []).map((s) => s && s.path));
    return (seen || []).filter((p) => p && !onDisk.has(p));
  }

  // Session paths come from Node (omp RPC) and Rust (store scan) on Windows;
  // one may use "/" or "\\" and drive casing can differ. Unix paths stay
  // case-sensitive, Windows drive paths compare case-insensitively.
  function pathKey(p) {
    let s = String(p || '').replace(/\\/g, '/');
    if (/^\/\/\?\/unc\//i.test(s)) s = `//${s.slice(8)}`;
    else if (s.startsWith('//?/')) s = s.slice(4);
    if (/^[A-Za-z]:\//.test(s) || s.startsWith('//')) s = s.toLowerCase();
    return s;
  }

  function samePath(a, b) {
    return pathKey(a) === pathKey(b);
  }

  // Relative age of a completed response, in the same compact units the rail
  // has always used. `now` means under a minute.
  function relativeAge(ms, now = Date.now()) {
    const value = Number(ms);
    if (!Number.isFinite(value) || value <= 0) return '';
    const m = Math.floor(Math.max(0, now - value) / 60000);
    if (m < 1) return 'now';
    if (m < 60) return `${m}m`;
    if (m < 1440) return `${Math.floor(m / 60)}h`;
    if (m < 10080) return `${Math.floor(m / 1440)}d`;
    return `${Math.floor(m / 10080)}w`;
  }

  return { duration, lostAfterScan, pathKey, samePath, relativeAge };
});
