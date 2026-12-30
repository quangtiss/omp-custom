// Pure file-link parsing shared by the browser UI and node unit tests.
// Kept out of app.js (DOM-bound IIFE) so the link grammar is testable.
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.OmpFileLinks = api;
})(typeof self !== 'undefined' ? self : this, () => {
  function parseLineSuffix(text) {
    let path = String(text || '').trim();
    let line = 0;
    const m = /^(.+?):(\d+)(?::\d+)?(?:-(\d+)(?::\d+)?)?$/.exec(path);
    if (m && !path.includes('://')) {
      path = m[1];
      line = parseInt(m[2], 10) || 0;
    }
    path = path.replace(/^['"`]/, '').replace(/['"`]$/, '').replace(/\\/g, '/');
    return { path, line };
  }

  function bareCwd(opts) {
    return String(opts && opts.cwd || '').replace(/\\/g, '/').replace(/\/+$/, '');
  }

  function knownPath(path, opts) {
    if (!opts || typeof opts.knownFile !== 'function') return '';
    return opts.knownFile(path) || '';
  }

  function parseInline(raw, opts = {}) {
    const text = String(raw || '').trim();
    if (!text || /\s/.test(text) || /^(?:https?:\/\/|www\.|mailto:)/i.test(text)) return null;
    if (/^file:\/\//i.test(text)) return parseMarkdownHref(text, opts);
    const parsed = parseLineSuffix(text);
    const path = parsed.path;
    if (!path || path.startsWith('#') || path.startsWith('-') || path.startsWith('~') || path.includes('://')) return null;
    const known = knownPath(path, opts);
    if (known) return { path: known, line: parsed.line };
    const cwd = bareCwd(opts);
    if (cwd && path.startsWith(`${cwd}/`)) return { path: path.slice(cwd.length + 1), line: parsed.line };
    if (path.startsWith('/') || path.startsWith('../')) return null;
    const hasExt = /\.[A-Za-z0-9]{1,10}$/.test(path);
    if (!hasExt) return null;
    if (!path.includes('/') && !parsed.line) return null;
    return { path: path.replace(/^\.\//, ''), line: parsed.line };
  }

  function parseMarkdownHref(href, opts = {}) {
    let text = String(href || '').trim();
    if (!text || text.startsWith('#') || text.startsWith('//')) return null;
    if (text.startsWith('/local-image') || text.startsWith('/tool-image/') || text.startsWith('/api/')) return null;
    if (/^[a-z][a-z0-9+.-]*:/i.test(text) && !/^file:/i.test(text)) return null;
    let line = 0;
    const hash = /^(.*?)#L?(\d+)(?:-L?(\d+))?$/i.exec(text);
    if (hash) {
      line = parseInt(hash[2], 10) || 0;
      text = hash[1];
    }
    let path;
    if (/^file:/i.test(text)) {
      try { path = decodeURIComponent(new URL(text).pathname); } catch { return null; }
    } else {
      try { path = decodeURIComponent(text); } catch { path = text; }
    }
    const suffix = parseLineSuffix(path);
    if (!line) line = suffix.line;
    path = suffix.path.replace(/\\/g, '/');
    if (!path || path.startsWith('~') || path.includes('://')) return null;
    const known = knownPath(path, opts);
    if (known) return { path: known, line };
    const cwd = bareCwd(opts);
    if (cwd && path.startsWith(`${cwd}/`)) return { path: path.slice(cwd.length + 1), line };
    if (path.startsWith('/') || path.startsWith('../')) return null;
    return { path: path.replace(/^\.\//, ''), line };
  }

  return { parseLineSuffix, parseInline, parseMarkdownHref };
});
