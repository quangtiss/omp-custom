#!/usr/bin/env node
// Unit tests for logic that does not need a browser. Zero dependencies.
//   node apps/omp-web/tests/unit.js
'use strict';
const fs = require('fs');
const path = require('path');
const assert = require('assert');

// marked is a browser global; load the vendored copy into global for node.
global.marked = (() => {
  const m = { exports: {} };
  const src = fs.readFileSync(path.join(__dirname, '../web/marked.min.js'), 'utf8');
  new Function('module', 'exports', src)(m, m.exports);
  return m.exports;
})();

const marked = global.marked;
const { blockEnd } = require('../web/stream-md.js');

let failed = 0;
function t(name, fn) {
  try {
    fn();
    console.log(`ok   ${name}`);
  } catch (e) {
    failed += 1;
    console.log(`FAIL ${name}\n     ${String(e.message).split('\n')[0]}`);
  }
}

const flat = (html) => html.replace(/\s+/g, ' ');

// The invariant: text that has been committed must render the same whether or not
// the rest of the reply has arrived yet. Every bug in this area breaks this.
function streamedHtml(doc) {
  let done = 0;
  let html = '';
  for (let cut = 1; cut <= doc.length; cut += 1) {
    const full = doc.slice(0, cut);
    const end = blockEnd(full);
    assert.ok(end >= 0, 'blockEnd must never return a negative offset');
    assert.ok(end <= full.length, 'blockEnd must stay inside the text');
    if (end > done) {
      html += marked.parse(full.slice(done, end));
      done = end;
    }
  }
  return html + marked.parse(doc.slice(done));
}

const CORPUS = {
  looseOrdered: '1. first\n\n2. second\n\n3. third\n\nAfter\n',
  looseBullets: '- a\n\n- b\n\n- c\n',
  nestedList: '- a\n  - a1\n\n- b\n',
  referenceLink: 'See [the docs][d].\n\n[d]: https://example.com\n\nTail.\n',
  footnote: 'Text[^1].\n\n[^1]: note\n',
  inlineLink: 'See [docs](https://e.com).\n\nAfter\n',
  bracketInCode: '`a[b]` and\n\nAfter\n',
  table: '|a|b|\n|-|-|\n|1|2|\n\nAfter\n',
  fence: '```js\nx\n\n```\n\nAfter\n',
  heading: '# T\n\nbody\n\n## U\n',
  quote: '> a\n>\n> b\n\nAfter\n',
  mixed: '# H\n\np\n\n- x\n- y\n\n1. p\n\n2. q\n',
  long: Array.from({ length: 60 }, (_, i) => `## S${i}\n\nBody ${i}.\n\n`).join(''),
};
for (const [name, doc] of Object.entries(CORPUS)) {
  t(`invariant: ${name}`, () => {
    assert.strictEqual(flat(streamedHtml(doc)), flat(marked.parse(doc)));
  });
}

// Regression: a blank line between items keeps one list, not one list per item.
t('loose ordered list stays a single <ol>', () => {
  const html = streamedHtml('1. first\n\n2. second\n\n3. third\n');
  assert.strictEqual((html.match(/<ol/g) || []).length, 1);
  assert.strictEqual((html.match(/<li/g) || []).length, 3);
});

// Regression: the link definition arriving last must still resolve.
t('reference link resolves when its definition streams in', () => {
  assert.match(streamedHtml('See [docs][d].\n\n[d]: https://example.com\n'), /href="https:\/\/example\.com"/);
});

t('single paragraph commits nothing', () => {
  assert.strictEqual(blockEnd('one paragraph only'), 0);
});
t('empty input commits nothing', () => {
  assert.strictEqual(blockEnd(''), 0);
});
t('unclosed fence keeps the tail', () => {
  assert.strictEqual(blockEnd('```js\nx\n\nunclosed'), 0);
});
t('trailing blank lines still commit the block above', () => {
  const doc = 'a\n\nb\n\n';
  assert.strictEqual(blockEnd(doc), 3);
});

// Turn duration (Paseo format): seconds under a minute, minutes keep seconds
// under an hour, hours keep minutes. No days unit.
const { duration, lostAfterScan, pathKey, samePath, chatId, relativeAge } = require('../web/format.js');
t('duration under a minute shows seconds', () => {
  assert.strictEqual(duration(0), '0s');
  assert.strictEqual(duration(-1), '0s');
  assert.strictEqual(duration(Number.NaN), '0s');
  assert.strictEqual(duration(999), '0s');
  assert.strictEqual(duration(1000), '1s');
  assert.strictEqual(duration(59_999), '59s');
});
t('duration keeps seconds under an hour and minutes under an hour+', () => {
  assert.strictEqual(duration(60_000), '1m');
  assert.strictEqual(duration(89_999), '1m 29s');
  assert.strictEqual(duration(3_599_000), '59m 59s');
  assert.strictEqual(duration(3_599_999), '59m 59s');
  assert.strictEqual(duration(3_600_000), '1h');
  assert.strictEqual(duration(3_660_000), '1h 1m');
  assert.strictEqual(duration(86_399_000), '23h 59m');
  assert.strictEqual(duration(86_400_000), '24h');
  assert.strictEqual(duration(1_000_000_000), '277h 46m');
});

// A live chat whose file vanished must still be reported, but an unreadable store
// knows nothing and must never mark every open chat as unsaved.
t('samePath matches Windows separators/drive casing but keeps Unix case', () => {
  assert.strictEqual(samePath('C:\\Users\\Me\\.omp\\s.jsonl', 'c:/users/me/.omp/s.jsonl'), true);
  assert.strictEqual(samePath('C:\\Users\\Me\\a.jsonl', 'C:\\Users\\Me\\b.jsonl'), false);
  assert.strictEqual(samePath('\\\\?\\C:\\Users\\Me\\.omp\\s.jsonl', 'C:\\Users\\Me\\.omp\\s.jsonl'), true);
  assert.strictEqual(samePath('\\\\?\\UNC\\Server\\Share\\s.jsonl', '//server/share/s.jsonl'), true);
  assert.notStrictEqual(pathKey('/Users/Me'), pathKey('/users/me'));
  assert.strictEqual(samePath('/Users/Me/a.jsonl', '/Users/Me/a.jsonl'), true);
});
t('chatId uses the session UUID and pairs mismatched Windows path spellings', () => {
  const a = 'C:\\Users\\Me\\.omp\\sessions\\proj\\2026-12-24T08-10-14-776Z_01a2a719-c978-7595-ad3a-6b43fda82430.jsonl';
  const b = 'c:/users/me/.omp/sessions/proj/2026-12-24T08-10-14-776Z_01A2A719-C978-7595-AD3A-6B43FDA82430.jsonl';
  assert.strictEqual(chatId(a), '01a2a719-c978-7595-ad3a-6b43fda82430');
  assert.strictEqual(chatId(b), chatId(a));
  assert.strictEqual(samePath(a, b), true);
  assert.strictEqual(samePath(a, a.replace('c978-7595', 'c978-7596')), false);
  assert.match(chatId('/tmp/plain.jsonl'), /^p[0-9a-f]{8}$/);
  assert.notStrictEqual(chatId('/tmp/a.jsonl'), chatId('/tmp/b.jsonl'));
  assert.strictEqual(chatId(''), '');
});
t('relativeAge reports time from last response completion', () => {
  const now = 1_800_000_000_000;
  assert.strictEqual(relativeAge(now - 20_000, now), 'now');
  assert.strictEqual(relativeAge(now - 5 * 60_000, now), '5m');
  assert.strictEqual(relativeAge(now - 3 * 3600_000, now), '3h');
  assert.strictEqual(relativeAge(now - 2 * 86400_000, now), '2d');
  assert.strictEqual(relativeAge(now - 10 * 604800_000, now), '10w');
  assert.strictEqual(relativeAge(0, now), '');
});
t('lostAfterScan flags only chats missing from a complete scan', () => {
  const items = [{ path: '/s/a.jsonl' }, { path: '/s/b.jsonl' }];
  assert.deepStrictEqual(lostAfterScan(['/s/a.jsonl', '/s/b.jsonl'], items, true), []);
  assert.deepStrictEqual(lostAfterScan(['/s/a.jsonl', '/s/gone.jsonl'], items, true), ['/s/gone.jsonl']);
  assert.deepStrictEqual(lostAfterScan(['/s/a.jsonl'], [], true), ['/s/a.jsonl']);
  assert.deepStrictEqual(lostAfterScan(['/s/a.jsonl'], [], false), []);
  assert.deepStrictEqual(lostAfterScan(['/s/a.jsonl'], items, undefined), []);
  assert.deepStrictEqual(lostAfterScan(null, items, true), []);
});

// Command catalog parity: web host commands are visible, UI duplicates hidden,
// skill entries sort after core commands, and TUI-only goal text parses cleanly.
const Cmd = require('../web/commands.js');
const FileLinks = require('../web/file-links.js');
t('file link parser: line suffixes, inline paths and markdown hrefs', () => {
  assert.deepStrictEqual(FileLinks.parseLineSuffix('src/app.js:42:7-50'), { path: 'src/app.js', line: 42 });
  assert.deepStrictEqual(FileLinks.parseLineSuffix("'a.txt'"), { path: 'a.txt', line: 0 });
  const opts = { cwd: '/repo', knownFile: (p) => (p === 'docs/guide.md' ? 'docs/guide.md' : '') };
  assert.deepStrictEqual(FileLinks.parseInline('src/app.js:42', opts), { path: 'src/app.js', line: 42 });
  assert.deepStrictEqual(FileLinks.parseInline('a.txt:2', {}), { path: 'a.txt', line: 2 });
  assert.deepStrictEqual(FileLinks.parseInline('./local.css', {}), { path: 'local.css', line: 0 });
  assert.deepStrictEqual(FileLinks.parseInline('/repo/src/app.js:7', opts), { path: 'src/app.js', line: 7 });
  assert.strictEqual(FileLinks.parseInline('https://example.com/a.js', opts), null);
  assert.strictEqual(FileLinks.parseInline('../outside.js', opts), null);
  assert.strictEqual(FileLinks.parseInline('/outside/a.js', opts), null);
  assert.deepStrictEqual(FileLinks.parseInline('src/app.js', {}), { path: 'src/app.js', line: 0 });
  assert.strictEqual(FileLinks.parseInline('app.js', {}), null);
  assert.deepStrictEqual(FileLinks.parseMarkdownHref('src/app.js#L42', opts), { path: 'src/app.js', line: 42 });
  assert.deepStrictEqual(FileLinks.parseMarkdownHref('docs/my%20file.md', opts), { path: 'docs/my file.md', line: 0 });
  assert.deepStrictEqual(FileLinks.parseMarkdownHref('/repo/docs/guide.md:9', opts), { path: 'docs/guide.md', line: 9 });
  assert.deepStrictEqual(FileLinks.parseMarkdownHref('file:///repo/docs/guide.md#L2', opts), { path: 'docs/guide.md', line: 2 });
  assert.strictEqual(FileLinks.parseMarkdownHref('https://example.com/a', opts), null);
  assert.strictEqual(FileLinks.parseMarkdownHref('#section', opts), null);
  assert.strictEqual(FileLinks.parseMarkdownHref('/api/files', opts), null);
  assert.strictEqual(FileLinks.parseMarkdownHref('/outside/x.md', opts), null);
});
t('command catalog hides UI-covered commands and keeps advanced ones', () => {
  const merged = Cmd.merge([
    { name: 'switch', source: 'builtin', description: 'Switch model' },
    { name: 'model', source: 'builtin', description: 'Show current model selection' },
    { name: 'effort', source: 'builtin', description: 'Set reasoning effort' },
    { name: 'fast', source: 'builtin', description: 'Toggle fast service' },
    { name: 'compact', source: 'builtin', description: 'Compact context' },
    { name: 'update', source: 'extension', description: 'Cập nhật omp-custom' },
    { name: 'security', source: 'builtin', description: 'Plan and compare scans' },
    { name: 'skill:foo', source: 'skill', description: 'A skill' },
  ]);
  const names = merged.map((c) => c.name);
  for (const hidden of ['switch', 'model', 'effort', 'fast', 'compact', 'update', 'goal', 'new', 'clear']) {
    assert.ok(!names.includes(hidden), hidden + ' should be hidden from the palette');
  }
  assert.ok(names.includes('security'));
  assert.ok(names.indexOf('security') < names.indexOf('skill:foo'));
});
t('command search matches descriptions, hints and subcommands', () => {
  const merged = Cmd.merge([
    { name: 'security', source: 'builtin', description: 'Plan and compare scans', subcommands: [{ name: 'compare', description: 'Diff scans' }] },
    { name: 'web', source: 'builtin', description: 'Advanced web tools', input: { hint: '[pause|resume]' } },
  ]);
  assert.ok(Cmd.search(merged, 'compare').some((c) => c.name === 'security'));
  assert.ok(Cmd.search(merged, 'pause').some((c) => c.name === 'web'));
});
t('goal command text maps to RPC actions', () => {
  assert.deepStrictEqual(Cmd.parseGoal('/goal'), { action: 'open' });
  assert.deepStrictEqual(Cmd.parseGoal('/goal ship the release'), { action: 'create', objective: 'ship the release' });
  assert.deepStrictEqual(Cmd.parseGoal('/goal pause'), { action: 'pause' });
  assert.deepStrictEqual(Cmd.parseGoal('/goal resume'), { action: 'resume' });
  assert.deepStrictEqual(Cmd.parseGoal('/goal drop'), { action: 'drop' });
  assert.deepStrictEqual(Cmd.parseGoal('/goals'), null);
});
t('local slash parsing handles new, clear and goal only', () => {
  assert.deepStrictEqual(Cmd.parseLocal('/new'), { kind: 'new' });
  assert.deepStrictEqual(Cmd.parseLocal('/clear'), { kind: 'clear' });
  assert.deepStrictEqual(Cmd.parseLocal('/goal resume'), { kind: 'goal', action: 'resume' });
  assert.strictEqual(Cmd.parseLocal('/new notes'), null);
});
t('background process helpers: scopes, states, durations and capability actions', () => {
  const Ps = require('../web/ps.js');
  const payload = {
    daemon: { pid: 1 },
    reports: [
      { scope: { kind: 'global' }, units: [
        { id: 'g', kind: 'agents', label: 'mesh', state: 'ready', pids: [], leases: 2, startedAt: 1000 },
        { id: 'r', kind: 'proc', key: 'relay', state: 'exited', pids: [], exitCode: 0, policy: { survive: 'detached' } },
      ] },
      { scope: { kind: 'project', dir: '/repo' }, units: [
        { id: 'd', kind: 'proc', label: 'dev', state: 'running', pids: [42], startedAt: 1000, policy: { hold: 'persist' } },
      ] },
      { scope: { kind: 'session', id: 's1' }, units: [] },
    ],
  };
  const groups = Ps.groups(payload);
  assert.strictEqual(groups.length, 2);
  assert.strictEqual(Ps.countTotal(payload), 3);
  assert.strictEqual(Ps.countActive(payload), 2);
  assert.strictEqual(Ps.scopeKey({ kind: 'project', dir: '/a' }), 'project:/a');
  assert.strictEqual(Ps.scopeKind({ kind: 'weird' }), 'other');
  assert.strictEqual(Ps.scopeDetail({ kind: 'project', dir: '/a' }), '/a');
  assert.strictEqual(Ps.unitLabel({ key: 'k' }), 'k');
  assert.strictEqual(Ps.stateLabel({ state: 'exited' }), 'Exited');
  assert.strictEqual(Ps.stateTone({ state: 'failed' }), 'bad');
  assert.strictEqual(Ps.stateTone({ state: 'running' }), 'ok');
  assert.strictEqual(Ps.stateTone({ state: 'exited' }), 'off');
  assert.strictEqual(Ps.isActive({ state: 'ready' }), true);
  assert.strictEqual(Ps.isActive({ state: 'exited', pids: [1] }), false);
  assert.strictEqual(Ps.duration(3 * 86400000 + 4 * 3600000), '3d 4h');
  assert.strictEqual(Ps.duration(2 * 3600000 + 5 * 60000), '2h 5m');
  assert.strictEqual(Ps.duration(9000), '9s');
  assert.strictEqual(Ps.bytes(2048), '2.0 KB');
  assert.strictEqual(Ps.normalizeLogs('a\r\nb\0\n\n'), 'a\nb');
  const meta = Ps.unitMeta(payload.reports[1].units[0], 1000 + 90000);
  assert.ok(meta.some((x) => x === 'PID 42') && meta.some((x) => /^1m 30s$/.test(x)) && meta.some((x) => x === 'persist'), JSON.stringify(meta));
  assert.strictEqual(Ps.actionAvailable(payload.reports[0].units[0], 'stop'), true);
  assert.strictEqual(Ps.actionAvailable(payload.reports[0].units[1], 'stop'), false);
  assert.strictEqual(Ps.actionAvailable(payload.reports[0].units[1], 'restart'), true);
});

t('goal objective carries attached file paths, including every continuation', () => {
  const out = Cmd.goalObjective('ship it', [
    { path: '/tmp/a.png', mime: 'image/png' },
    { path: '/tmp/b.pdf' },
    { name: 'no-path-yet' },
  ]);
  assert.strictEqual(out, 'ship it\n\nAttached files (read these with your tools):\n- /tmp/a.png (image/png)\n- /tmp/b.pdf');
  assert.strictEqual(Cmd.goalObjective('ship it', []), 'ship it');
  assert.strictEqual(Cmd.goalObjective('ship it', undefined), 'ship it');
});

if (failed) {
  console.error(`\n${failed} failed`);
  process.exit(1);
}
console.log('\nall unit tests passed');
