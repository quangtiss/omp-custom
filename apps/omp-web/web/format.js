// Paseo's compact turn duration: 12s, 2m 12s, 1h 5m. Seconds are kept under
// an hour so 1m 59s never reads as "1m"; hours replace days (26h 3m).
// Separate file so node can test it (app.js is a DOM-bound IIFE).
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.Format = api;
})(typeof self !== 'undefined' ? self : this, () => {
  function duration(ms) {
    const value = Number(ms);
    if (!Number.isFinite(value) || value < 0) return '0s';
    const totalSeconds = value / 1000;
    if (totalSeconds < 60) return `${Math.floor(totalSeconds)}s`;
    const totalMinutes = Math.floor(totalSeconds / 60);
    if (totalMinutes < 60) {
      const seconds = Math.floor(totalSeconds) % 60;
      return seconds === 0 ? `${totalMinutes}m` : `${totalMinutes}m ${seconds}s`;
    }
    const hours = Math.floor(totalMinutes / 60);
    const remMinutes = totalMinutes % 60;
    return remMinutes === 0 ? `${hours}h` : `${hours}h ${remMinutes}m`;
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

  function sessionUuid(path) {
    const base = String(path || '').replace(/\\/g, '/').split('/').pop() || '';
    const m = /_([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\.jsonl$/i.exec(base);
    return m ? m[1].toLowerCase() : '';
  }

  // Stable, readable identity for a chat. Real session filenames carry the
  // session UUID; anything else gets a short path-key hash. Used in the URL
  // fragment and to pair a live tab with its scanned row even when Windows
  // reports the same file through two path spellings.
  function chatId(path) {
    if (!path) return '';
    const uuid = sessionUuid(path);
    if (uuid) return uuid;
    let h = 0x811c9dc5;
    for (const ch of pathKey(path)) h = Math.imul(h ^ ch.codePointAt(0), 0x01000193);
    return `p${(h >>> 0).toString(16).padStart(8, '0')}`;
  }

  function samePath(a, b) {
    if (pathKey(a) === pathKey(b)) return true;
    const ua = sessionUuid(a), ub = sessionUuid(b);
    return !!ua && ua === ub;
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

  return { duration, lostAfterScan, pathKey, samePath, chatId, relativeAge };
});
