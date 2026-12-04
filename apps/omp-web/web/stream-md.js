// Boundaries for incremental markdown rendering. Separate file so node can test it:
// app.js is an IIFE that touches the DOM on load.
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.StreamMd = api;
})(typeof self !== 'undefined' ? self : this, () => {
  // Reference-style links and footnotes resolve against definitions that can arrive
  // later, so any block holding one must stay in the tail and be re-parsed.
  const REFERENCE = /\[[^\]]*\]\[[^\]]*\]|\[\^[^\]]*\]/;

  // End of the settled prefix: everything except the trailing run of top-level
  // blocks. Lists stay in the tail too: a later item after a blank line joins the
  // earlier one, so committing early would split one list into several.
  function blockEnd(text) {
    const toks = marked.lexer(text);
    let i = toks.length - 1;
    while (i >= 0 && toks[i].type === 'space') i -= 1;
    if (i < 0) return 0;
    while (i > 0) {
      let j = i - 1;
      while (j >= 0 && toks[j].type === 'space') j -= 1;
      if (j < 0 || toks[j].type !== 'list') break;
      i = j;
    }
    let pos = 0;
    for (let k = 0; k < i; k += 1) {
      const raw = toks[k].raw || '';
      if (toks[k].type === 'def' || REFERENCE.test(raw)) return 0;
      pos += raw.length;
    }
    return pos;
  }

  return { blockEnd };
});
