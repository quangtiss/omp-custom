#!/usr/bin/env node
// Browser end-to-end check: boots the real server against tests/fake-omp.js and
// asserts the rendered transcript. Playwright is not a repo dependency: when it
// cannot be resolved the check is skipped instead of failing.
//   node apps/omp-web/tests/e2e.js
'use strict';
const { execSync, spawn } = require('child_process');
const path = require('path');
const fs = require('fs');
const os = require('os');

function resolvePlaywright() {
  const attempt = (spec) => {
    try {
      return require(spec);
    } catch {
      return null;
    }
  };
  if (process.env.PLAYWRIGHT_PATH) return attempt(process.env.PLAYWRIGHT_PATH);
  const direct = attempt('playwright');
  if (direct) return direct;
  try {
    const globalRoot = execSync('npm root -g', { encoding: 'utf8' }).trim();
    const nested = attempt(path.join(globalRoot, 'playwright'));
    if (nested) return nested;
    // A global CLI can carry playwright as its own dependency;
    // without this the browser checks silently SKIP on a machine that has one.
    for (const dir of fs.readdirSync(globalRoot)) {
      if (dir.startsWith('.')) continue;
      const dep = attempt(path.join(globalRoot, dir, 'node_modules', 'playwright'));
      if (dep) return dep;
    }
    return null;
  } catch {
    return null;
  }
}

const pw = resolvePlaywright();
if (!pw) {
  console.log('SKIP e2e: playwright not available (it is not a dependency of this repo)');
  process.exit(0);
}

const ROOT = path.join(__dirname, '..');
// The rail only lists sessions under the real sessions root, so the test keeps
// its own subfolder there and deletes it afterwards.
const SESSION_DIR = path.join(os.homedir(), '.omp/agent/sessions', `omp-web-e2e-${process.pid}-${Date.now()}`);
const BIN = process.env.OMP_WEB_BIN || path.join(ROOT, 'target/release/omp-web');
// Integrations read the agent dir; keep the test hermetic with its own fixture.
const AGENT_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'omp-web-agent-'));
// Uploads, ~/.Trash and the restart helper stay inside a throwaway HOME so an
// e2e run never touches the reader's cache or installed commands.
const HOME_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'omp-web-home-'));
const TEST_BIN = path.join(HOME_DIR, 'bin');
fs.mkdirSync(TEST_BIN);
fs.writeFileSync(path.join(TEST_BIN, 'omp'), '#!/bin/sh\nsleep 0.25\nexit 0\n');
fs.chmodSync(path.join(TEST_BIN, 'omp'), 0o755);
// Same OMP_PROGRESS contract as the real updater, paced so the modal checks can
// observe the live percent, step and detail before update_result arrives.
fs.writeFileSync(path.join(TEST_BIN, 'omp-custom-update'), `#!/bin/sh
if [ "\${OMP_UPDATE_PROGRESS:-}" = 1 ]; then
  printf 'OMP_PROGRESS\\t8\\tprepare\\t\\n' >&2
  sleep 0.2
  printf 'OMP_PROGRESS\\t24\\tcustom\\tconfig, extensions, skills\\n' >&2
  sleep 0.2
  printf 'OMP_PROGRESS\\t50\\tweb_download\\tomp-web-darwin-arm64\\n' >&2
  sleep 0.8
  printf 'OMP_PROGRESS\\t86\\tengine\\t\\n' >&2
  sleep 0.8
fi
exit 0
`);
fs.chmodSync(path.join(TEST_BIN, 'omp-custom-update'), 0o755);
// The update restart shell looks for an omp-web wrapper on PATH; make it a no-op.
fs.writeFileSync(path.join(TEST_BIN, 'omp-web'), '#!/bin/sh\nexit 0\n');
fs.chmodSync(path.join(TEST_BIN, 'omp-web'), 0o755);
// update_check must not hit the network from an e2e run.
fs.writeFileSync(path.join(TEST_BIN, 'curl'), '#!/bin/sh\nexit 1\n');
fs.chmodSync(path.join(TEST_BIN, 'curl'), 0o755);
const sessionsRoot = path.join(os.homedir(), '.omp/agent/sessions');
// A tiny git project: the panel's Files/Diffs tabs need a real working folder.
const PROJECT_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'omp-web-proj-'));
fs.writeFileSync(path.join(PROJECT_DIR, 'a.txt'), 'one\n');
const LOCAL_IMG = path.join(os.tmpdir(), `omp-web-e2e shot ${Date.now()}.svg`);
fs.writeFileSync(LOCAL_IMG, '<svg xmlns="http://www.w3.org/2000/svg" width="320" height="120"><rect width="320" height="120" fill="#1b2233"/></svg>');
const UPLOAD_PNG = path.join(os.tmpdir(), `omp-web-e2e upload ${Date.now()}.png`);
fs.writeFileSync(UPLOAD_PNG, Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64'));
{
  const git = (args) => require('child_process').execFileSync('git', ['-C', PROJECT_DIR, ...args], { stdio: 'ignore' });
  git(['init', '-q']);
  git(['add', '.']);
  git(['-c', 'user.email=e2e@example.com', '-c', 'user.name=e2e', 'commit', '-qm', 'init']);
  fs.appendFileSync(path.join(PROJECT_DIR, 'a.txt'), 'two\n');
}
fs.mkdirSync(path.join(AGENT_DIR, 'skills', 'demo'), { recursive: true });
fs.mkdirSync(path.join(AGENT_DIR, 'skills', 'other'), { recursive: true });
fs.writeFileSync(path.join(AGENT_DIR, 'mcp.json'), JSON.stringify({
  mcpServers: { demo: { type: 'stdio', command: 'demo-mcp', args: ['--x'], env: { A: '1' } } },
}, null, 2));
fs.writeFileSync(path.join(AGENT_DIR, 'skills', 'demo', 'SKILL.md'), '---\nname: demo-skill\ndescription: >\n  A skill used by\n  the e2e run.\nlicense: MIT\nallowed-tools: Read, Write\nuser-invocable: true\n---\n\n# demo\n');
fs.writeFileSync(path.join(AGENT_DIR, 'skills', 'other', 'SKILL.md'), '---\nname: other-skill\ndescription: Another skill for search.\n---\n\n# other\n');

// Ask the OS for a free port: a fixed range collides with whatever else the
// machine has bound (an editor helper, an earlier test server) and fails to boot.
const net = require('net');
const freePort = () => new Promise((resolve, reject) => {
  const probe = net.createServer();
  probe.once('error', reject);
  probe.listen(0, '127.0.0.1', () => {
    const { port } = probe.address();
    probe.close(() => resolve(port));
  });
});
let PORT = 0;
const TOKEN = 'e2e-token-used-by-tests';

let failed = 0;
const check = (name, ok, detail) => {
  if (ok) console.log(`ok   ${name}`);
  else {
    failed += 1;
    console.log(`FAIL ${name}${detail ? `\n     ${detail}` : ''}`);
  }
};

(async () => {
  PORT = await freePort();
  const srv = spawn(BIN, ['--port', String(PORT), '--no-open', '--cwd', PROJECT_DIR], {
    env: {
      ...process.env,
      HOME: HOME_DIR,
      PATH: `${TEST_BIN}${path.delimiter}${process.env.PATH || ''}`,
      OMP_SESSIONS_DIR: sessionsRoot,
      OMP_BIN: path.join(__dirname, 'fake-omp.js'),
      OMP_E2E_SESSION_DIR: SESSION_DIR,
      OMP_AGENT_DIR: AGENT_DIR,
      OMP_FAKE_CWD: PROJECT_DIR,
      OMP_WEB_TOKEN: TOKEN,
    },
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  const url = `http://127.0.0.1:${PORT}/?token=${TOKEN}`;
  const browser = await pw.chromium.launch(process.env.PW_CHANNEL ? { channel: process.env.PW_CHANNEL } : {});
  try {
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('server did not start')), 15000);
      srv.stdout.on('data', (chunk) => {
        if (String(chunk).includes('OMP_WEB_URL=')) {
          clearTimeout(timer);
          resolve();
        }
      });
      srv.on('exit', (code) => reject(new Error(`server exited with ${code}`)));
    });

    const page = await browser.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));

    await page.goto(url);
    await page.waitForSelector('#input', { timeout: 15000 });
    check('page boots', true);

    await page.fill('#input', 'list markdown please');
    await page.click('#send');

    // While the reply streams, the list must already be one <ol>: a second one means
    // a committed block was re-parsed differently than the final render.
    await page.waitForTimeout(2500);
    const live = await page.evaluate(() => {
      const md = document.querySelector('.md');
      return md ? { ols: md.querySelectorAll('ol').length, lis: md.querySelectorAll('li').length } : null;
    });
    check('streaming list stays a single <ol>', live && live.ols === 1, JSON.stringify(live));

    await page.waitForTimeout(8000);
    const done = await page.evaluate(() => {
      const md = document.querySelector('.md');
      return {
        items: md ? md.querySelectorAll(':scope > ol > li').length : 0,
        link: md ? !!md.querySelector('a[href="https://example.com"]') : false,
        running: document.querySelectorAll('.tool.running, .thinking.live, .turn-status.live').length,
      };
    });
    check('final list keeps 3 items in one <ol>', done.items === 3, JSON.stringify(done));
    check('reference link resolved', done.link, JSON.stringify(done));
    check('no rows left running after the turn', done.running === 0, JSON.stringify(done));
    check('no page errors', errors.length === 0, errors.join('; '));

    // Session list label: a session without a title record must show the first user
    // message like the CLI does, not "Untitled".
    const rail = await page.evaluate(() => {
      const rows = [...document.querySelectorAll('.session .title, .session-title, .session')];
      return rows.map((r) => r.textContent.trim()).filter(Boolean).slice(0, 5);
    });
    check('session rail names the chat', rail.some((t) => /list markdown please/.test(t)), JSON.stringify(rail));

    // The rail must not claim "running" once the turn is over. Scope to this
    // test's own row: the store is global, so a chat the user has running in
    // another window is legitimately listed as running here.
    const railState = await page.evaluate(() => {
      const mine = [...document.querySelectorAll('.session')].filter((r) => /list markdown/.test(r.textContent));
      return {
        mine: mine.length,
        running: mine.filter((r) => r.classList.contains('running')).length,
        dots: mine.flatMap((r) => [...r.querySelectorAll('.status-dot')])
          .map((d) => getComputedStyle(d).animationName).filter((a) => a !== 'none').length,
      };
    });
    check('rail shows no running session after the turn', railState.mine > 0 && railState.running === 0 && railState.dots === 0, JSON.stringify(railState));

    // Sidebar age means "when the latest response completed" (stored as an epoch
    // timestamp), and the active chat row stays highlighted while the reader
    // scrolls the transcript.
    const railAge = await page.evaluate(() => {
      const row = [...document.querySelectorAll('.session')].find((r) => /list markdown please/.test(r.textContent));
      const sub = row?.querySelector('.session-sub');
      return {
        active: !!row?.classList.contains('active'),
        finished: Number(sub?.dataset.finished || 0),
        text: sub?.textContent || '',
      };
    });
    check('sidebar age records the last response completion',
      railAge.finished > Date.now() - 120000 && /vừa xong|now/.test(railAge.text),
      JSON.stringify({ age: railAge }));
    check('the active chat starts highlighted in the rail', railAge.active, JSON.stringify(railAge));
    await page.evaluate(() => {
      const tr = document.getElementById('transcript');
      tr.scrollTop = 0;
      tr.dispatchEvent(new Event('scroll'));
    });
    await page.waitForTimeout(200);
    const activeAfterScroll = await page.evaluate(() => {
      const row = [...document.querySelectorAll('.session')].find((r) => /list markdown please/.test(r.textContent));
      return !!row?.classList.contains('active');
    });
    check('scrolling up keeps the active chat highlighted', activeAfterScroll);

    // Segment cards: a running turn shows its newest card open and the rest folded.
    const cards = await page.evaluate(() => [...document.querySelectorAll('.turn-activity')].map(b => ({
      open: b.open,
      head: b.querySelector('.ta-head').textContent.trim().slice(0, 24),
      rows: b.querySelector('.ta-body').children.length,
    })));
    check('activity is split into closed segment cards', cards.length >= 1 && cards.every((c) => !c.open), JSON.stringify(cards));
    check('no empty segment cards', cards.every((c) => c.rows > 0), JSON.stringify(cards));

    // A card the reader opens stays open while a later card is live.
    await page.evaluate(() => {
      const boxes = [...document.querySelectorAll('.turn-activity')];
      const target = boxes[0];
      if (target && !target.open) target.querySelector('.ta-head').click();
    });
    await page.waitForTimeout(600);
    const pinned = await page.evaluate(() => {
      const b = document.querySelector('.turn-activity');
      return b ? b.open : false;
    });
    check('a card the reader opens stays open', pinned === true, JSON.stringify({ open: pinned }));

    // Rows must be distinguishable at a glance: a glyph per row kind, and a check
    // on the finished status instead of a bare dot.
    const glyphs = await page.evaluate(() => ({
      think: !!document.querySelector('.thinking .row-glyph svg'),
      tool: !!document.querySelector('.tool .tool-glyph svg'),
      done: !!document.querySelector('.turn-status.done .ts-mark svg'),
    }));
    check('rows carry an icon per kind', glyphs.think && glyphs.tool, JSON.stringify(glyphs));

    // Collapsing mid-turn must stick: nothing may reopen the card.
    await page.fill('#input', 'many tools please');
    await page.click('#send');
    await page.waitForTimeout(2500);
    const liveBefore = await page.evaluate(() => {
      const open = [...document.querySelectorAll('.turn-activity')].filter((b) => b.open).pop();
      return open ? open.querySelector('.ta-body').children.length : 0;
    });
    const headerGlyph = await page.evaluate(() => !!document.querySelector('.turn-status.live .ts-mark svg'));
    check('live header shows a glyph', headerGlyph, String(headerGlyph));
    await page.evaluate(() => {
      const open = [...document.querySelectorAll('.turn-activity')].filter((b) => b.open).pop();
      window._toggled = open || null;
      if (open) open.querySelector('.ta-head').click();
    });
    await page.waitForTimeout(1200);
    // The card that was collapsed must stay collapsed even while later rows land
    // in it; a fresh card for new activity is fine.
    const afterCollapse = await page.evaluate(() => {
      const box = window._toggled;
      return box ? { connected: box.isConnected, open: box.open } : null;
    });
    check('collapsing a live card sticks', !!afterCollapse && !afterCollapse.open, JSON.stringify({ liveBefore, ...afterCollapse }));

    // The reserved reply space must not become scrollable dead air once the
    // reader scrolls away from the pinned prompt.
    await page.mouse.move(600, 300);
    await page.mouse.wheel(0, 600);
    await page.waitForTimeout(400);
    await page.mouse.wheel(0, 600);
    await page.waitForTimeout(600);
    const scrolled = await page.evaluate(() => {
      const tr = document.getElementById('transcript');
      const spacer = document.getElementById('turnSpacer');
      return {
        spacerH: spacer ? Math.round(parseFloat(spacer.style.height) || 0) : 0,
        atBottom: tr.scrollHeight - tr.scrollTop - tr.clientHeight <= 1,
      };
    });
    check('no dead air after scrolling mid-turn', scrolled.atBottom === true, JSON.stringify(scrolled));

    // Expanded content is reachable and the header stays in the card, not floating.
    const body = await page.evaluate(() => {
      const card = [...document.querySelectorAll('.turn-activity')].filter((b) => b.open).pop()
        || document.querySelector('.turn-activity');
      const b = card.querySelector('.ta-body');
      return {
        overflowing: b.scrollHeight > b.clientHeight + 1,
        headerSticky: getComputedStyle(card.querySelector('.ta-head')).position === 'sticky',
      };
    });
    check('card body scrolls instead of a sticky header', body.headerSticky === false, JSON.stringify(body));

    // While a turn runs, the newest row must stay visible inside the card, and the
    // reader's own scroll must be respected (no yanking back to the bottom).
    await page.fill('#input', 'long many tools please');
    const longStarted = Date.now();
    await page.click('#send');
    await page.waitForTimeout(1700);

    // A wheel-down over the open live card must carry the transcript to the
    // bottom instead of consuming the gesture into the streaming card body.
    const sc = await page.evaluate(() => {
      const tr = document.getElementById('transcript').getBoundingClientRect();
      return { x: tr.left + 52, y: tr.top + tr.height / 2 };
    });
    await page.mouse.move(sc.x, sc.y);
    await page.mouse.wheel(0, -110);
    await page.waitForTimeout(150);
    const scrolledUp = await page.evaluate(() => {
      const tr = document.getElementById('transcript');
      const jump = document.getElementById('jump');
      const trr = tr.getBoundingClientRect();
      // A manually opened card from an earlier turn may still be open; target the
      // live card of the streaming turn that is visible inside the viewport.
      const liveBox = [...document.querySelectorAll('.turn-activity .turn-status.live')]
        .map((s) => s.closest('.turn-activity')).filter(Boolean).pop();
      const body = liveBox && liveBox.open ? liveBox.querySelector('.ta-body') : null;
      if (!body || body.clientHeight <= 40) return { done: false };
      const br = body.getBoundingClientRect();
      const top = Math.max(br.top, trr.top + 10);
      const bottom = Math.min(br.bottom, trr.bottom - 10);
      return {
        gap: Math.round(tr.scrollHeight - tr.scrollTop - tr.clientHeight),
        jumpShown: !jump.classList.contains('hidden'),
        // Stay left of the centered floating Latest pill; a wheel over the pill
        // itself belongs to the button, not the transcript.
        x: br.left + Math.min(br.width * 0.25, 180),
        y: bottom - top >= 30 ? (top + bottom) / 2 : null,
      };
    });
    if (scrolledUp.y != null) {
      await page.mouse.move(scrolledUp.x, scrolledUp.y);
      await page.mouse.wheel(0, 900);
      await page.waitForTimeout(220);
    }
    const afterCardDown = await page.evaluate(() => {
      const tr = document.getElementById('transcript');
      const jump = document.getElementById('jump');
      return {
        gap: Math.round(tr.scrollHeight - tr.scrollTop - tr.clientHeight),
        jumpHidden: jump.classList.contains('hidden'),
      };
    });
    check('wheel-down over the live activity card scrolls the transcript to the bottom',
      scrolledUp.y != null && scrolledUp.gap > 90 && scrolledUp.jumpShown
        && afterCardDown.gap <= 2 && afterCardDown.jumpHidden,
      JSON.stringify({ scrolledUp, afterCardDown }));

    await page.waitForTimeout(Math.max(100, 5200 - (Date.now() - longStarted)));
    const follow = await page.evaluate(() => {
      const card = [...document.querySelectorAll('.turn-activity')].filter((c) => c.open).pop();
      const body = card && card.querySelector('.ta-body');
      if (!body) return null;
      // An empty thinking placeholder is intentionally display:none; the row that
      // must stay in view is the last one actually rendered.
      const rows = [...body.children].filter((el) => el.getClientRects().length);
      const last = rows[rows.length - 1];
      if (!last) return null;
      const lr = last.getBoundingClientRect();
      const br = body.getBoundingClientRect();
      return { gap: Math.round(body.scrollHeight - body.clientHeight - body.scrollTop),
               lastRowVisible: lr.top >= br.top - 2 && lr.top < br.bottom,
               last: last.className };
    });
    check('card follows the newest row while running',
      !!follow && follow.lastRowVisible && follow.gap < 48, JSON.stringify(follow));

    // Follow is per-card and driven by the reader's gesture: up stops it, coming
    // back to the bottom resumes it. Pin the node so a later card cannot mask this.
    await page.evaluate(() => {
      const card = [...document.querySelectorAll('.turn-activity')].filter((c) => c.open).pop();
      window.__card = card || null;
    });
    const nudge = (top) => page.evaluate((t) => {
      const body = window.__card && window.__card.querySelector('.ta-body');
      if (!body) return;
      body._selfScroll = false;
      body.scrollTop = t === 'bottom' ? body.scrollHeight : 0;
      body.dispatchEvent(new Event('scroll'));
    }, top);

    await nudge('top');
    await page.waitForTimeout(1500);
    const held = await page.evaluate(() => {
      const body = window.__card && window.__card.querySelector('.ta-body');
      return body ? { follow: body._follow, scrollTop: Math.round(body.scrollTop) } : null;
    });
    check('scrolling up inside the card stops the follow',
      !!held && held.follow === false, JSON.stringify(held));

    await page.waitForTimeout(1500);
    const stillHeld = await page.evaluate(() => {
      const body = window.__card && window.__card.querySelector('.ta-body');
      return body ? { follow: body._follow, scrollTop: Math.round(body.scrollTop) } : null;
    });
    check('the freed follow stays put while new rows land',
      !!stillHeld && stillHeld.follow === false && stillHeld.scrollTop === (held && held.scrollTop),
      JSON.stringify({ held, stillHeld }));

    await nudge('bottom');
    await page.waitForTimeout(1500);
    const resumed = await page.evaluate(() => {
      const body = window.__card && window.__card.querySelector('.ta-body');
      return body ? { follow: body._follow, gap: Math.round(body.scrollHeight - body.clientHeight - body.scrollTop) } : null;
    });
    check('scrolling back to the bottom resumes the follow',
      !!resumed && resumed.follow === true && resumed.gap < 8, JSON.stringify(resumed));

    // A reload must not cancel the running turn: the server parks the child and the
    // page adopts it again, so the reply keeps streaming instead of dying.
    await page.waitForFunction(
      () => !document.getElementById('composer').classList.contains('busy'),
      { timeout: 40000 },
    ).catch(() => {});
    await page.waitForTimeout(250);
    // The composer grows as a draft wraps; the transcript viewport shrinks and
    // must stay at the newest row without waiting for the Latest pill.
    await page.evaluate(() => {
      const jump = document.getElementById('jump');
      if (!jump.classList.contains('hidden')) jump.click();
    });
    await page.waitForTimeout(150);
    const growBefore = await page.evaluate(() => {
      const tr = document.getElementById('transcript');
      return { gap: Math.round(tr.scrollHeight - tr.scrollTop - tr.clientHeight) };
    });
    await page.fill('#input', Array.from({ length: 10 }, (_, i) => `draft line ${i}`).join('\n'));
    await page.waitForTimeout(300);
    const growAfter = await page.evaluate(() => {
      const tr = document.getElementById('transcript');
      return {
        gap: Math.round(tr.scrollHeight - tr.scrollTop - tr.clientHeight),
        jumpHidden: document.getElementById('jump').classList.contains('hidden'),
        composerH: Math.round(document.querySelector('.composer').getBoundingClientRect().height),
      };
    });
    check('growing the composer keeps the transcript pinned to the bottom',
      growBefore.gap <= 2 && growAfter.gap <= 2 && growAfter.jumpHidden && growAfter.composerH >= 80,
      JSON.stringify({ growBefore, growAfter }));
    await page.fill('#input', '');
    await page.waitForTimeout(200);
    await page.fill('#input', 'long many tools please');
    await page.click('#send');
    await page.waitForTimeout(2200);
    const beforeReload = await page.evaluate(() => ({
      busy: document.getElementById('composer').classList.contains('busy'),
      rows: document.querySelectorAll('.turn-activity .ta-body > *').length,
      tools: [...document.querySelectorAll('.turn-activity .tool')].map((t) => ({
        name: t.querySelector('.name')?.textContent || '',
        detail: (t.querySelector('.detail')?.textContent || '').slice(0, 120),
      })),
    }));
    await page.reload();
    await page.waitForSelector('#input', { timeout: 15000 });
    await page.waitForTimeout(2200);
    const afterReload = await page.evaluate(() => ({
      busy: document.getElementById('composer').classList.contains('busy'),
      rows: document.querySelectorAll('.turn-activity .ta-body > *').length,
      tools: [...document.querySelectorAll('.turn-activity .tool')].map((t) => ({
        name: t.querySelector('.name')?.textContent || '',
        detail: (t.querySelector('.detail')?.textContent || '').slice(0, 120),
      })),
    }));
    check('reload keeps the running turn alive',
      beforeReload.busy && afterReload.busy, JSON.stringify({ beforeReload, afterReload }));
    check('reload replays the activity it missed',
      afterReload.rows > 0, JSON.stringify({ beforeReload, afterReload }));
    // Rows that ran before the refresh cannot be rebuilt from the disk history
    // (completed only at turn end) or the post-disconnect backlog; the live
    // snapshot must carry them over.
    const earlyBefore = beforeReload.tools.find((t) => /parallel-a|fake-b/.test(t.detail));
    check('reload keeps the actions from before the refresh',
      !!earlyBefore && afterReload.tools.some((t) => t.name === earlyBefore.name && t.detail === earlyBefore.detail),
      JSON.stringify({ before: beforeReload.tools, after: afterReload.tools }));

    // The adopted child never re-sends state on its own: without asking, the header
    // shows "default model" and no context for the whole chat after a reload.
    await page.waitForSelector('#modelText:not(:empty)', { timeout: 10000 }).catch(() => {});
    const headerAfterReload = await page.evaluate(() => ({
      model: document.getElementById('modelText').textContent.trim(),
      ctx: document.getElementById('ctxText').textContent.trim(),
    }));
    check('reload keeps the model and context in the header',
      headerAfterReload.model === 'Fake Model' && headerAfterReload.ctx.length > 0,
      JSON.stringify(headerAfterReload));

    // A refreshed transcript must be a picture of the live one, not a different
    // one: every card keeps a clickable header, and its label is the turn's own
    // duration instead of a clock that restarted at page load ("Worked for 1s").
    // Rows are not compared: the fake child writes only the head of the turn to
    // disk, so history legitimately holds fewer of them.
    await page.waitForFunction(
      () => !document.getElementById('composer').classList.contains('busy'),
      { timeout: 40000 },
    ).catch(() => {});
    await page.waitForTimeout(400);
    const snapshot = () => page.evaluate(() => {
      const cards = [...document.querySelectorAll('.turn-activity')];
      return {
        cards: cards.length,
        headless: cards.filter((c) => {
          const h = c.querySelector('.ta-head');
          return !h || !h.getClientRects().length || !h.querySelector('.turn-status');
        }).length,
        footers: [...document.querySelectorAll('.turn-footer')].map((f) => ({
          label: (f.querySelector('.ts-time')?.textContent || '').trim(),
          elapsedMs: Number(f.dataset.elapsedMs) || 0,
          success: f.classList.contains('done') && !f.classList.contains('failed') && !f.classList.contains('aborted'),
        })),
      };
    });
    const beforeLabels = await snapshot();
    await page.reload();
    await page.waitForSelector('#input', { timeout: 15000 });
    await page.waitForFunction(
      () => document.querySelectorAll('.turn-activity').length > 0,
      { timeout: 15000 },
    ).catch(() => {});
    await page.waitForTimeout(800);
    const afterLabels = await snapshot();
    check('every replayed card keeps a clickable header',
      afterLabels.cards > 0 && afterLabels.headless === 0, JSON.stringify(afterLabels));
    // Each card carries a real turn duration, never the page's own age. A wall clock
    // read at two moments may differ by a second; a reset clock shows 1s.
    const secsOf = (text) => {
      let total = 0;
      for (const m of String(text || '').matchAll(/(\d+)\s*([smhd])/g)) {
        total += Number(m[1]) * ({ s: 1, m: 60, h: 3600, d: 86400 }[m[2]] || 1);
      }
      return total;
    };
    check('every replayed turn keeps a footer with its own duration, not the page age',
      afterLabels.footers.length > 0
        && afterLabels.footers.every((f) => f.success && secsOf(f.label) >= 2 && f.elapsedMs >= 2000),
      JSON.stringify({ before: beforeLabels, after: afterLabels }));
    // A replayed card must still open on click: the user reloads and then reads
    // what the turn did, and a header that does nothing looks like lost detail.
    const cardBefore = await page.evaluate(() => {
      const cards = [...document.querySelectorAll('.turn-activity')];
      const c = cards[cards.length - 1];
      if (!c) return null;
      if (c.open) c.querySelector('.ta-head').click();
      return { open: c.open, rows: c.querySelectorAll('.ta-body > *').length };
    });
    await page.waitForTimeout(200);
    await page.evaluate(() => document.querySelectorAll('.turn-activity')[document.querySelectorAll('.turn-activity').length - 1]?.querySelector('.ta-head')?.click());
    await page.waitForTimeout(350);
    const cardAfter = await page.evaluate(() => {
      const cards = [...document.querySelectorAll('.turn-activity')];
      const c = cards[cards.length - 1];
      return c ? { open: c.open, rows: c.querySelectorAll('.ta-body > *').length } : null;
    });
    check('a replayed card opens when its header is clicked',
      !!cardAfter && cardAfter.open && cardAfter.rows > 0,
      JSON.stringify({ cardBefore, cardAfter }));

    // Closing eases over ~200ms. A click landing inside that window must re-open
    // the card, not be swallowed because the DOM still reads as open.
    await page.evaluate(() => document.querySelectorAll('.turn-activity')[document.querySelectorAll('.turn-activity').length - 1]?.querySelector('.ta-head')?.click());
    await page.waitForTimeout(40);
    await page.evaluate(() => document.querySelectorAll('.turn-activity')[document.querySelectorAll('.turn-activity').length - 1]?.querySelector('.ta-head')?.click());
    await page.waitForTimeout(450);
    const afterDouble = await page.evaluate(() => {
      const cards = [...document.querySelectorAll('.turn-activity')];
      const c = cards[cards.length - 1];
      return c ? { open: c.open, want: c._wantOpen, bodyH: c.querySelector('.ta-body').offsetHeight } : null;
    });
    check('a click during the fold animation still re-opens the card',
      !!afterDouble && afterDouble.open && afterDouble.bodyH > 0, JSON.stringify(afterDouble));

    check('a reload keeps the Worked-for footer labels it replays',
      afterLabels.footers.length > 0
        && beforeLabels.footers.slice(0, afterLabels.footers.length)
          .every((f, i) => f.label === afterLabels.footers[i].label),
      JSON.stringify({ before: beforeLabels.footers, after: afterLabels.footers }));
    // Clicking a replayed header really unfolds it.
    const toggled = await page.evaluate(async () => {
      const card = [...document.querySelectorAll('.turn-activity')].pop();
      if (!card || !card.querySelector('.ta-body').children.length) return null;
      if (card.open) card.querySelector('.ta-head').click();
      await new Promise((r) => setTimeout(r, 250));
      const before = card.open;
      card.querySelector('.ta-head').click();
      await new Promise((r) => setTimeout(r, 400));
      return { before, after: card.open, rows: card.querySelector('.ta-body').children.length };
    });
    check('a replayed card unfolds on click',
      !!toggled && toggled.before === false && toggled.after === true, JSON.stringify(toggled));

    // ...and the turn still finishes after that reload.
    await page.waitForFunction(
      () => !document.getElementById('composer').classList.contains('busy'),
      { timeout: 40000 },
    ).catch(() => {});
    const settledAfterReload = await page.evaluate(() => ({
      busy: document.getElementById('composer').classList.contains('busy'),
      md: (document.querySelector('.md')?.textContent || '').trim().length,
      users: [...document.querySelectorAll('.msg.user .bubble')].length,
    }));
    check('turn completes after a reload',
      !settledAfterReload.busy && settledAfterReload.md > 0, JSON.stringify(settledAfterReload));

    // Queueing must survive a UI refactor: the Send button passes no steer flag, so
    // a busy turn queues instead of steering, and Enter/click behave identically.
    // Wait for the previous turn to settle first, or its queue leaks into this one.
    // Settle: no queued chips and no running turn, or the next prompt gets queued
    // instead of started and this block tests the wrong thing.
    await page.waitForFunction(
      () => document.querySelectorAll('.queue-chip').length === 0 && !document.getElementById('composer').classList.contains('busy'),
      { timeout: 30000 },
    ).catch(() => {});
    // A long turn: the default reply settles in a couple of seconds, which leaves
    // nothing busy to queue into.
    await page.fill('#input', 'long many tools please');
    await page.click('#send');
    await page.waitForTimeout(2500);
    for (const label of ['queued-a', 'queued-b']) {
      await page.fill('#input', label);
      await page.click('#send');
      await page.waitForTimeout(300);
    }
    const queued = await page.evaluate(() => ({
      chips: [...document.querySelectorAll('.queue-chip')].map((c) => c.textContent.trim()),
      steered: document.querySelectorAll('.queue-chip.steering').length,
      inTranscript: [...document.querySelectorAll('.msg.user .bubble')].map((b) => b.textContent.trim()),
    }));
    check('send button queues while busy', queued.chips.length === 2 && queued.steered === 0,
      JSON.stringify(queued));
    check('queued text stays out of the transcript', !queued.inTranscript.includes('queued-a'),
      JSON.stringify(queued.inTranscript));

    // A reload while prompts sit in the queue must not lose them. The queue is keyed
    // by the session's path, which only exists once the chat has been written.
    const queuedBeforeReload = await page.evaluate(() => document.querySelectorAll('.queue-chip').length);
    await page.reload();
    await page.waitForSelector('#input', { timeout: 15000 });
    // The restored queue may drain as soon as the adopted turn finishes, so look for
    // it right after boot rather than after an arbitrary wait.
    const restored = await page.waitForFunction(
      () => document.querySelectorAll('.queue-chip').length === 2,
      { timeout: 4000 },
    ).then(() => true).catch(() => false);
    check('queued prompts survive a reload', queuedBeforeReload === 2 && restored,
      JSON.stringify({ queuedBeforeReload, restored }));

    // Removing a queued message drops it.
    await page.evaluate(() => {
      const chip = document.querySelector('.queue-chip');
      if (chip) chip.querySelector('button:last-child').click();
    });
    await page.waitForTimeout(300);
    const afterRemove = await page.evaluate(() => document.querySelectorAll('.queue-chip').length);
    check('queued message can be removed', afterRemove === 1, String(afterRemove));

    // Alt+Enter steers into the running turn instead of queueing.
    await page.fill('#input', 'steer-now');
    await page.keyboard.press('Alt+Enter');
    await page.waitForTimeout(600);
    const steered = await page.evaluate(() => ({
      chips: document.querySelectorAll('.queue-chip').length,
      inTranscript: [...document.querySelectorAll('.msg.user .bubble')].map((b) => b.textContent.trim()),
    }));
    check('alt+enter steers', steered.chips === 1 && steered.inTranscript.includes('steer-now'),
      JSON.stringify(steered));

    // Paseo queue track Send now: promote the remaining queued chip into the
    // running turn without touching the composer draft.
    await page.fill('#input', 'draft stays here');
    const sendNow = await page.evaluate(() => {
      const chip = document.querySelector('.queue-chip');
      const btn = chip?.querySelector('.queue-send');
      if (!btn) return { clicked: false, chip: chip?.textContent || '' };
      btn.click();
      return { clicked: true, chip: chip.textContent.trim() };
    });
    await page.waitForTimeout(350);
    const afterSendNow = await page.evaluate(() => ({
      chips: document.querySelectorAll('.queue-chip').length,
      inTranscript: [...document.querySelectorAll('.msg.user .bubble')].map((b) => b.textContent.trim()),
      draft: document.getElementById('input').value,
    }));
    check('queued message can be sent now as steer without touching the draft',
      sendNow.clicked && afterSendNow.chips === 0 && afterSendNow.inTranscript.includes('queued-b') && afterSendNow.draft === 'draft stays here',
      JSON.stringify({ sendNow, afterSendNow }));
    await page.fill('#input', '');

    // A single long thinking row that grows in place is the hardest follow case:
    // no new row is appended, only the existing one expands.
    await page.waitForFunction(
      () => document.querySelectorAll('.queue-chip').length === 0 && !document.getElementById('composer').classList.contains('busy'),
      { timeout: 40000 },
    ).catch(() => {});
    await page.fill('#input', 'think hard please');
    await page.click('#send');
    // Sample while a card is actually open: once the turn ends the card folds, and a
    // folded card has no scroll to follow.
    const growing = [];
    for (let i = 0; i < 8; i += 1) {
      await page.waitForTimeout(600);
      const sample = await page.evaluate(() => {
        const card = [...document.querySelectorAll('.turn-activity')].filter((c) => c.open).pop();
        const body = card && card.querySelector('.ta-body');
        const think = body && body.querySelector('.thinking .think-body');
        // An easing open/close clamps the body height; that is not a follow failure.
        if (card && card._openTimer) return null;
        return body ? {
          gap: Math.round(body.scrollHeight - body.clientHeight - body.scrollTop),
          follow: body._follow,
          thinkH: think ? Math.round(think.getBoundingClientRect().height) : 0,
        } : null;
      });
      if (sample) growing.push(sample);
    }
    check('a growing thinking row stays in view',
      growing.length >= 3 && growing.every((g) => g.follow !== false && g.gap < 40), JSON.stringify(growing));

    // A card the reader left open must still stop saying "working" once the turn
    // ends: pinned means "keep the body expanded", not "keep the live clock".
    await page.waitForFunction(
      () => document.querySelectorAll('.queue-chip').length === 0 && !document.getElementById('composer').classList.contains('busy'),
      { timeout: 40000 },
    ).catch(() => {});
    // A reload in the middle of a thinking row must bring the already streamed
    // reasoning back, not an empty "working" shell that only fills on the next
    // tool event.
    await page.fill('#input', 'think hard please');
    await page.click('#send');
    await page.waitForFunction(() => {
      const el = [...document.querySelectorAll('.thinking.live .think-body')].pop();
      return !!el && /Thought line 6:/i.test(el.textContent || '');
    }, null, { timeout: 12000 }).catch(() => {});
    const thinkBefore = await page.evaluate(() => ({
      text: document.querySelector('.thinking.live .think-body')?.textContent || '',
      live: !!document.querySelector('.thinking.live'),
    }));
    await page.reload();
    await page.waitForSelector('#input', { timeout: 15000 });
    const thinkRestored = await page.waitForFunction((prefix) => {
      const el = [...document.querySelectorAll('.thinking .think-body')].pop();
      return !!el && prefix && (el.textContent || '').includes(prefix);
    }, thinkBefore.text.slice(0, Math.min(80, thinkBefore.text.length)), { timeout: 5000 })
      .then(() => true).catch(() => false);
    const thinkAfter = await page.evaluate(() => ({
      text: [...document.querySelectorAll('.thinking .think-body')].pop()?.textContent || '',
      busy: document.getElementById('composer').classList.contains('busy'),
    }));
    check('a reload during thinking keeps the reasoning text',
      thinkBefore.live && thinkBefore.text.length > 20 && thinkRestored && thinkAfter.busy,
      JSON.stringify({ before: thinkBefore.text.slice(0, 80), after: thinkAfter.text.slice(0, 80), live: thinkBefore.live, busy: thinkAfter.busy }));
    await page.waitForFunction(
      () => document.querySelectorAll('.queue-chip').length === 0 && !document.getElementById('composer').classList.contains('busy'),
      { timeout: 30000 },
    ).catch(() => {});
    await page.fill('#input', 'many tools please');
    await page.click('#send');
    await page.waitForFunction(() => {
      const card = [...document.querySelectorAll('.turn-activity')].filter((c) => c.open).pop();
      return !!card && card.querySelector('.ta-body')?.children.length > 0
        && document.getElementById('composer')?.classList.contains('busy');
    }, null, { timeout: 10000 }).catch(() => {});
    await page.evaluate(() => {
      const card = [...document.querySelectorAll('.turn-activity')].filter((c) => c.open).pop();
      window.__pinned = card || null;
      if (card) { card.querySelector('.ta-head').click(); }
    });
    await page.waitForTimeout(300);
    await page.evaluate(() => { window.__pinned?.querySelector('.ta-head').click(); });
    await page.waitForTimeout(200);
    const pinState = await page.evaluate(() => ({
      open: !!window.__pinned?.open,
      cls: window.__pinned?.querySelector('.turn-status')?.className,
    }));
    await page.waitForFunction(
      () => document.querySelectorAll('.queue-chip').length === 0 && !document.getElementById('composer').classList.contains('busy'),
      { timeout: 40000 },
    ).catch(() => {});
    await page.waitForTimeout(800);
    // Query the live document, not the pinned handle: the transcript may re-render.
    const afterPin = await page.evaluate(() => ({
      anyOpen: [...document.querySelectorAll('.turn-activity')].filter((c) => c.open).length,
      liveCards: document.querySelectorAll('.turn-status.live').length,
      busy: document.getElementById('composer').classList.contains('busy'),
      doneHeaders: [...document.querySelectorAll('.turn-status.done .ts-time')].map((n) => n.textContent),
    }));
    check('an opened card stays open after the turn', afterPin.anyOpen >= 1, JSON.stringify(afterPin));
    // The reported bug was a finished card still saying "Đang làm việc". A queued
    // prompt may legitimately start the next turn, but a `done` header never may.
    const staleWorking = await page.evaluate(() => [...document.querySelectorAll('.turn-status.done .ts-time')]
      .map((n) => n.textContent)
      .filter((t) => /Đang làm việc|Working for/.test(t)));
    check('a finished card never says "working"', staleWorking.length === 0, JSON.stringify(staleWorking));
    check('finished cards carry a completed label',
      afterPin.doneHeaders.some((t) => /\d/.test(t)), JSON.stringify(afterPin.doneHeaders));

    const worked = await page.evaluate(() => {
      const el = document.querySelector('.turn-footer.done .ts-time');
      return el ? el.textContent : '';
    });
    // Paseo-style compact duration: 3s, 2m 12s, 1h 5m. The whole label ends in one.
    check('worked label ends with a duration',
      /(?:^|\s)\d+(?:s|m(?:\s+\d+s)?|h(?:\s+\d+m)?)$/.test(worked.trim()) || /^Done$/.test(worked.trim()),
      JSON.stringify(worked));

    // A turn can end with an error instead of an answer (provider timeout, omp's
    // own abort). Presenting that as a normal completion is what made the chat look
    // like it "stopped by itself"; the page must say what happened.
    await page.fill('#input', 'turnfail please');
    await page.click('#send');
    await page.waitForFunction(
      () => document.querySelectorAll('.queue-chip').length === 0 && !document.getElementById('composer').classList.contains('busy'),
      { timeout: 20000 },
    ).catch(() => {});
    await page.waitForTimeout(300);
    const failNotice = await page.evaluate(() => [...document.querySelectorAll('.notice')]
      .map((n) => n.textContent.trim()));
    check('an error turn says why it ended',
      failNotice.some((t) => /stream closed/.test(t)), JSON.stringify(failNotice));
    const failFooter = await page.evaluate(() => {
      const el = [...document.querySelectorAll('.turn-footer.failed .ts-time')].pop();
      return el ? el.textContent.trim() : '';
    });
    check('an error turn footer uses the failed state and label',
      /Lỗi sau|Error after/i.test(failFooter), JSON.stringify(failFooter));

    // Stopping a turn must also read as "stopped", not as a finished reply.
    await page.fill('#input', 'long stopme please');
    await page.click('#send');
    await page.waitForSelector('#stop:not(.hidden)', { timeout: 10000 }).catch(() => {});
    await page.waitForTimeout(500);
    await page.click('#stop');
    await page.waitForFunction(
      () => document.querySelectorAll('.queue-chip').length === 0 && !document.getElementById('composer').classList.contains('busy'),
      { timeout: 20000 },
    ).catch(() => {});
    await page.waitForTimeout(300);
    const stopNotice = await page.evaluate(() => [...document.querySelectorAll('.notice')]
      .map((n) => n.textContent.trim()));
    check('a stopped turn says it was interrupted',
      stopNotice.some((t) => /bị ngắt|interrupted/.test(t)), JSON.stringify(stopNotice));
    const stopFooter = await page.evaluate(() => {
      const el = [...document.querySelectorAll('.turn-footer.aborted .ts-time')].pop();
      return el ? el.textContent.trim() : '';
    });
    check('a stopped turn footer uses the aborted state and label',
      /Dừng sau|Stopped after/i.test(stopFooter), JSON.stringify(stopFooter));

    // A prompt taller than the viewport used to pin its own top and push the live
    // "Working" card below the fold for the whole turn. The status must be visible
    // from the first frame instead.
    await page.waitForFunction(
      () => document.querySelectorAll('.queue-chip').length === 0 && !document.getElementById('composer').classList.contains('busy'),
      { timeout: 30000 },
    ).catch(() => {});
    const tall = Array.from({ length: 60 }, (_, i) => `Line ${i + 1} of a pasted prompt.`).join('\n');
    await page.fill('#input', `${tall}\n\nmany tools please`);
    await page.click('#send');
    await page.waitForTimeout(700);
    const tallStart = await page.evaluate(() => {
      const tr = document.getElementById('transcript');
      const user = [...document.querySelectorAll('.msg.user')].pop();
      const card = [...document.querySelectorAll('.turn-activity')].pop();
      const head = card && card.querySelector('.ta-head');
      const toggle = user && user.querySelector('.bubble-toggle');
      const uh = user ? user.getBoundingClientRect().height : 0;
      const r = head && head.getBoundingClientRect();
      return {
        folded: !!user?.querySelector('.user-col.collapsed') && !!toggle && !toggle.hidden,
        promptTallerThanView: uh > tr.clientHeight,
        statusVisible: !!r && r.top >= 0 && r.top < innerHeight - 40,
        spacer: document.getElementById('turnSpacer')?.style.height || '0px',
      };
    });
    check('a long pasted prompt folds so the live status stays visible',
      tallStart.folded && !tallStart.promptTallerThanView && tallStart.statusVisible,
      JSON.stringify(tallStart));
    check('a folded long prompt pins with room for the reply', parseFloat(tallStart.spacer) > 0,
      JSON.stringify(tallStart));
    // A short prompt must still pin at its top with room reserved below it.
    await page.waitForFunction(
      () => document.querySelectorAll('.queue-chip').length === 0 && !document.getElementById('composer').classList.contains('busy'),
      { timeout: 40000 },
    ).catch(() => {});
    await page.fill('#input', 'short pin check');
    await page.click('#send');
    await page.waitForFunction(
      () => parseFloat(document.getElementById('turnSpacer')?.style.height || '0') > 0,
      null,
      { timeout: 3000 },
    ).catch(() => {});
    const shortStart = await page.evaluate(() => {
      const tr = document.getElementById('transcript');
      const user = [...document.querySelectorAll('.msg.user')].pop();
      const spacer = document.getElementById('turnSpacer');
      const ur = user.getBoundingClientRect();
      const trr = tr.getBoundingClientRect();
      return {
        userNearTop: ur.top - trr.top < tr.clientHeight * 0.35,
        spacer: parseFloat(spacer?.style.height || '0'),
      };
    });
    check('a short prompt still pins at the top and reserves space',
      shortStart.userNearTop && shortStart.spacer > 0, JSON.stringify(shortStart));

    // A tool approval is a blocking `select`: omp sends nothing else until the
    // host answers. Before the fix the page ignored it and the turn deadlocked.
    await page.waitForFunction(
      () => document.querySelectorAll('.queue-chip').length === 0 && !document.getElementById('composer').classList.contains('busy'),
      { timeout: 30000 },
    ).catch(() => {});
    await page.fill('#input', 'approve please');
    await page.click('#send');
    await page.waitForSelector('.ui-prompt', { timeout: 15000 }).catch(() => {});
    const prompt = await page.evaluate(() => {
      const el = document.querySelector('.ui-prompt');
      return el ? {
        title: el.querySelector('h2')?.textContent || '',
        buttons: [...el.querySelectorAll('.ui-options .btn')].map((b) => b.textContent.trim()),
      } : null;
    });
    check('a tool approval opens an answerable dialog',
      !!prompt && /bash/.test(prompt.title) && prompt.buttons.includes('Approve'), JSON.stringify(prompt));
    const answered = await page.evaluate(() => {
      const el = document.querySelector('.ui-prompt');
      const b = el && [...el.querySelectorAll('.btn')].find((x) => x.textContent.trim() === 'Approve');
      if (!b) return false;
      b.click();
      return true;
    });
    check('the approval dialog has an Approve action', answered === true, String(answered));
    await page.waitForFunction(
      () => !document.getElementById('composer').classList.contains('busy'),
      { timeout: 30000 },
    ).catch(() => {});
    const settled = await page.evaluate(() => ({
      busy: document.getElementById('composer').classList.contains('busy'),
      gone: !document.querySelector('.ui-prompt'),
      text: document.querySelector('.md')?.textContent || '',
    }));
    check('answering the approval finishes the turn', !settled.busy && settled.gone, JSON.stringify(settled));

    // Dismissing the dialog must answer omp. Hiding the node without a reply
    // leaves the engine blocked forever; this used to require a page reload.
    await page.fill('#input', 'approve please');
    await page.click('#send');
    await page.waitForSelector('.ui-prompt', { timeout: 15000 }).catch(() => {});
    await page.keyboard.press('Escape');
    await page.waitForTimeout(400);
    const esc = await page.evaluate(() => ({
      gone: !document.querySelector('.ui-prompt'),
      scrim: !document.getElementById('scrim').classList.contains('hidden'),
    }));
    check('Esc dismisses the engine dialog', esc.gone && !esc.scrim, JSON.stringify(esc));
    await page.waitForFunction(
      () => document.querySelectorAll('.queue-chip').length === 0 && !document.getElementById('composer').classList.contains('busy'),
      { timeout: 15000 },
    ).catch(() => {});
    const escSettled = await page.evaluate(() => ({
      busy: document.getElementById('composer').classList.contains('busy'),
      text: [...document.querySelectorAll('.md')].map((m) => m.textContent).join(' '),
    }));
    check('Esc on the dialog still answers omp',
      !escSettled.busy && /denied/i.test(escSettled.text), JSON.stringify(escSettled));

    // Opening another modal replaces the modal root: the pending dialog must be
    // cancelled first, not just wiped from the DOM.
    await page.fill('#input', 'approve again');
    await page.click('#send');
    await page.waitForSelector('.ui-prompt', { timeout: 15000 }).catch(() => {});
    await page.evaluate(() => document.dispatchEvent(new KeyboardEvent('keydown', { key: ',', code: 'Comma', altKey: true, bubbles: true })));
    await page.waitForTimeout(500);
    const modalOver = await page.evaluate(() => ({
      dialogs: document.querySelectorAll('.ui-prompt').length,
      settings: !document.getElementById('settingsPage').classList.contains('hidden'),
    }));
    check('a modal opened over the dialog cancels it',
      modalOver.dialogs === 0 && modalOver.settings, JSON.stringify(modalOver));
    await page.keyboard.press('Escape');
    await page.waitForFunction(
      () => document.querySelectorAll('.queue-chip').length === 0 && !document.getElementById('composer').classList.contains('busy'),
      { timeout: 15000 },
    ).catch(() => {});
    const cancelSettled = await page.evaluate(() => ({
      busy: document.getElementById('composer').classList.contains('busy'),
    }));
    check('a cancelled dialog does not hang the turn', !cancelSettled.busy, JSON.stringify(cancelSettled));

    // An `editor` request is multi-line: the dialog must host a textarea and send
    // the whole answer, not the first line.
    const beforeEditor = await page.evaluate(() => ({
      settings: !document.getElementById('settingsPage').classList.contains('hidden'),
      scrim: !document.getElementById('scrim').classList.contains('hidden'),
      sendDisabled: document.getElementById('send').disabled,
      busy: document.getElementById('composer').classList.contains('busy'),
      input: document.getElementById('input').value,
    }));
    check('editor step starts clean', !beforeEditor.settings && !beforeEditor.scrim, JSON.stringify(beforeEditor));
    await page.fill('#input', 'editor please');
    await page.click('#send');
    await page.waitForSelector('.ui-prompt textarea', { timeout: 8000 }).catch(() => {});
    const editorState = await page.evaluate(() => ({
      prompts: document.querySelectorAll('.ui-prompt').length,
      textareas: document.querySelectorAll('.ui-prompt textarea').length,
      busy: document.getElementById('composer').classList.contains('busy'),
      queued: document.querySelectorAll('.queue-chip').length,
      input: document.getElementById('input').value,
    }));
    check('the editor dialog appears', editorState.textareas === 1, JSON.stringify(editorState));
    const editor = await page.evaluate(() => {
      const el = document.querySelector('.ui-prompt textarea');
      if (!el) return null;
      el.value = 'line one\nline two';
      el.dispatchEvent(new Event('input', { bubbles: true }));
      // The buttons are localized; the commit action is the primary one.
      const send = document.querySelector('.ui-prompt .btn.primary');
      if (send) send.click();
      return { has: true, sent: !!send };
    });
    check('an editor dialog hosts a textarea', !!editor && editor.has && editor.sent, JSON.stringify(editor));
    await page.waitForFunction(
      () => document.querySelectorAll('.queue-chip').length === 0 && !document.getElementById('composer').classList.contains('busy'),
      { timeout: 15000 },
    ).catch(() => {});
    const editorSettled = await page.evaluate(() => ({
      busy: document.getElementById('composer').classList.contains('busy'),
      text: [...document.querySelectorAll('.md')].map((m) => m.textContent).join(' '),
    }));
    check('the editor answer arrives whole',
      !editorSettled.busy && /line one\s*line two/.test(editorSettled.text), JSON.stringify(editorSettled));

    // Web-first affordances: `/` lists omp commands, answers can be copied, and
    // the light theme is a real preference, not a class toggled by hand.
    await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
    await page.click('#input');
    await page.fill('#input', '/');
    await page.waitForTimeout(400);
    const palette = await page.evaluate(() => ({
      open: !document.getElementById('palette').classList.contains('hidden'),
      items: [...document.querySelectorAll('.palette-item code')].map((c) => c.textContent),
    }));
    check('typing / lists omp commands', palette.open && palette.items.includes('/demo'), JSON.stringify(palette));
    await page.keyboard.press('Tab');
    const completed = await page.evaluate(() => document.getElementById('input').value);
    check('Tab completes the selected command', completed === '/demo', completed);
    await page.fill('#input', '');

    const copied = await page.evaluate(async () => {
      const msgs = [...document.querySelectorAll('.msg.assistant')];
      const btn = msgs[msgs.length - 1]?.querySelector('.msg-action');
      if (!btn) return null;
      btn.click();
      await new Promise((r) => setTimeout(r, 200));
      const text = await navigator.clipboard.readText().catch(() => '');
      return { label: btn.textContent.trim(), text };
    });
    check('assistant answers offer Copy', !!copied && /sao chép|copied/i.test(copied.label), JSON.stringify(copied));
    check('Copy puts the answer on the clipboard', !!copied && copied.text.length > 20, (copied?.text || '').slice(0, 60));

    // A long code line scrolls horizontally; the copy button must stay on the
    // visible edge instead of riding the scroll out of view.
    const copyPinned = await page.evaluate(async () => {
      const pre = [...document.querySelectorAll('.md pre')].find((p) => p.querySelector('code'));
      const wrap = pre?.parentElement;
      const btn = wrap?.querySelector('.code-head .copy-code');
      if (!pre || !btn) return { found: false };
      const code = pre.querySelector('code');
      const original = code.textContent;
      code.textContent = `const long = "${'x'.repeat(600)}";`;
      pre.scrollLeft = pre.scrollWidth;
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
      const button = btn.getBoundingClientRect();
      const viewport = wrap.getBoundingClientRect();
      const out = {
        found: true,
        scroll: pre.scrollLeft,
        insidePre: !!pre.querySelector('.copy-code'),
        wrapped: pre.parentElement.classList.contains('code-wrap'),
        inHead: !!wrap.querySelector('.code-head .copy-code'),
        buttonRight: Math.round(button.right),
        preRight: Math.round(viewport.right),
      };
      code.textContent = original;
      pre.scrollLeft = 0;
      return out;
    });
    check('the code copy button stays pinned while the block scrolls',
      copyPinned.found && copyPinned.scroll > 0 && copyPinned.wrapped && copyPinned.inHead
        && !copyPinned.insidePre
        && Math.abs(copyPinned.buttonRight - copyPinned.preRight) <= 16,
      JSON.stringify(copyPinned));

    // The button must not sit on the code until the reader is on the block.
    await page.mouse.move(4, 4);
    await page.waitForTimeout(200);
    const idleOpacity = await page.evaluate(
      () => getComputedStyle(document.querySelector('.code-head .copy-code')).opacity,
    );
    await page.hover('.md .code-wrap');
    await page.waitForTimeout(200);
    const hoverOpacity = await page.evaluate(
      () => getComputedStyle(document.querySelector('.code-head .copy-code')).opacity,
    );
    check('the code copy button sits in the block header',
      idleOpacity === '1' && hoverOpacity === '1',
      JSON.stringify({ idle: idleOpacity, hover: hoverOpacity }));

    // The picker opens on the session's model, and each provider refreshes its
    // own catalog instead of the whole picker re-reading a cached snapshot.
    await page.evaluate(() => document.getElementById('modelBtn').click());
    await page.waitForSelector('.model-row.current', { timeout: 8000 });
    const pickerFocus = await page.evaluate(() => {
      const rows = [...document.querySelectorAll('.model-row')];
      const active = document.querySelector('.model-row.active');
      const list = document.querySelector('.popover-list')?.getBoundingClientRect();
      const currentRow = document.querySelector('.model-row.current')?.getBoundingClientRect();
      return {
        active: active?.querySelector('.m-name')?.textContent || '',
        current: !!active?.classList.contains('current'),
        refreshButtons: document.querySelectorAll('.model-provider .model-refresh').length,
        // A tick must mean "this chat uses it", never "the cursor is here".
        ticks: rows.filter((r) => r.querySelector('.model-check svg'))
          .map((r) => r.querySelector('.m-name')?.textContent),
        rowHeight: Math.round(rows[0]?.getBoundingClientRect().height || 0),
        popoverWidth: Math.round(document.querySelector('.model-popover')?.getBoundingClientRect().width || 0),
        currentVisible: !!(list && currentRow && currentRow.top >= list.top - 1 && currentRow.bottom <= list.bottom + 1),
      };
    });
    check('the model picker opens on the current model',
      pickerFocus.current && pickerFocus.active === 'Fake Model', JSON.stringify(pickerFocus));
    check('only the model in use carries a tick',
      pickerFocus.ticks.length === 1 && pickerFocus.ticks[0] === 'Fake Model', JSON.stringify(pickerFocus.ticks));
    check('the current model is scrolled into view', pickerFocus.currentVisible, JSON.stringify(pickerFocus));
    check('rows are tall and the popover wide enough to read',
      pickerFocus.rowHeight >= 56 && pickerFocus.popoverWidth >= 640, JSON.stringify(pickerFocus));
    check('each provider has its own refresh control',
      pickerFocus.refreshButtons === 2, JSON.stringify(pickerFocus));
    await page.evaluate(() => document.querySelector('.model-refresh[data-provider="fake"]')?.click());
    const refreshedModel = await page.waitForFunction(
      () => [...document.querySelectorAll('.m-name')].some((n) => n.textContent === 'Refreshed Model'),
      { timeout: 8000 },
    ).then(() => true).catch(() => false);
    check('a provider refresh re-reads the picker', refreshedModel);
    await page.keyboard.press('Escape');

    await page.evaluate(() => document.dispatchEvent(new KeyboardEvent('keydown', { key: ',', code: 'Comma', altKey: true, bubbles: true })));
    await page.waitForSelector('#setTheme', { state: 'attached' });
    await page.click('[data-settings-tab="appearance"]');
    await page.selectOption('#setTheme', 'light');
    await page.waitForTimeout(250);
    const light = await page.evaluate(() => {
      const cs = getComputedStyle(document.body);
      const rgb = (v) => v.match(/\d+/g).slice(0, 3).map(Number);
      const lum = (c) => { const [r, g, b] = rgb(c).map((x) => x / 255).map((x) => (x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4)); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
      const ratio = (a, b) => { const l1 = lum(a), l2 = lum(b); return +(((Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05)).toFixed(2)); };
      return { attr: document.documentElement.dataset.theme, contrast: ratio(cs.color, cs.backgroundColor), bg: cs.backgroundColor };
    });
    check('the light theme applies and stays readable',
      light.attr === 'light' && light.contrast >= 7, JSON.stringify(light));
    await page.keyboard.press('Escape');
    await page.reload();
    await page.waitForSelector('#input', { timeout: 15000 });
    const persistedTheme = await page.evaluate(() => document.documentElement.dataset.theme);
    check('the theme choice survives a reload', persistedTheme === 'light', persistedTheme);
    await page.evaluate(() => document.dispatchEvent(new KeyboardEvent('keydown', { key: ',', code: 'Comma', altKey: true, bubbles: true })));
    await page.waitForSelector('#setTheme', { state: 'attached' });
    await page.click('[data-settings-tab="appearance"]');
    await page.selectOption('#setTheme', 'dark');
    await page.keyboard.press('Escape');

    // Browser-tab affordances: a served favicon, and unread replies numbered in
    // the title so they are visible from any other tab.
    const favicon = await page.evaluate(async () => {
      const svg = await fetch('/icon.svg');
      const png = await fetch('/icon-180.png');
      const svgText = await svg.text();
      const pngBody = await png.arrayBuffer();
      return {
        link: !!document.querySelector('link[rel="icon"][href="/icon.svg"]'),
        apple: !!document.querySelector('link[rel="apple-touch-icon"][href="/icon-180.png"]'),
        svg: [svg.status, svg.headers.get('content-type'), svgText.length],
        png: [png.status, png.headers.get('content-type'), pngBody.byteLength],
      };
    });
    check('the browser tab has a favicon',
      favicon.link && favicon.apple && favicon.svg[0] === 200 && /svg/.test(favicon.svg[1])
        && favicon.svg[2] > 300 && favicon.png[0] === 200 && favicon.png[2] > 1000,
      JSON.stringify(favicon));

    /* Attachments by local path: the server stats the target, the page uploads
          nothing, and the prompt carries the path for omp's own tools. */
    const attachRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'omp-web-e2e-attach-'));
    const attachFolder = path.join(attachRoot, 'data folder');
    fs.mkdirSync(attachFolder);
    const attachZip = path.join(attachRoot, 'data.zip');
    fs.writeFileSync(attachZip, Buffer.from('PK\x05\x06' + '\0'.repeat(18)));
    const pngB64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
    const attachPng = path.join(attachRoot, 'pixel.png');
    fs.writeFileSync(attachPng, Buffer.from(pngB64, 'base64'));

    const chipNamed = (name) => page.evaluate(
      (n) => {
        const row = [...document.querySelectorAll('.attachment')]
          .find((r) => r.querySelector('.attachment-name')?.textContent === n);
        return row ? {
          sub: row.querySelector('.attachment-sub')?.textContent || '',
          kind: row.className,
        } : null;
      },
      name,
    );

    await page.click('#pathBtn');
    await page.fill('#pathInput', attachFolder);
    await page.click('#pathGo');
    await page.waitForFunction(
      (name) => [...document.querySelectorAll('.attachment-name')].some((n) => n.textContent === name),
      'data folder',
      { timeout: 8000 },
    ).catch(() => {});
    const folderChip = await chipNamed('data folder');
    check('a folder attaches by path as a folder',
      !!folderChip && /thư mục|folder/i.test(folderChip.sub), JSON.stringify(folderChip));

    await page.click('#pathBtn');
    await page.fill('#pathInput', attachZip);
    await page.click('#pathGo');
    await page.waitForFunction(
      (name) => [...document.querySelectorAll('.attachment-name')].some((n) => n.textContent === name),
      'data.zip',
      { timeout: 8000 },
    ).catch(() => {});
    const zipChip = await chipNamed('data.zip');
    check('a ZIP attaches by path with its size',
      !!zipChip && /KB|MB/.test(zipChip.sub), JSON.stringify(zipChip));

    await page.click('#pathBtn');
    await page.fill('#pathInput', path.join(attachRoot, 'missing.bin'));
    await page.click('#pathGo');
    await page.waitForFunction(
      () => /Không tìm thấy|not found/i.test(document.getElementById('pathHint')?.textContent || ''),
      { timeout: 8000 },
    ).catch(() => {});
    const badPath = await page.evaluate(() => ({
      hint: document.getElementById('pathHint')?.textContent || '',
      chips: document.querySelectorAll('.attachment').length,
    }));
    check('a bad path explains the failure and adds nothing',
      badPath.chips === 2 && /Không tìm thấy|not found/i.test(badPath.hint), JSON.stringify(badPath));
    await page.click('#pathCancel');

    // A folder dropped from the OS cannot carry a path; it must not upload a
    // 0-byte file, and the hint must point at the path picker.
    const folderDrop = await page.evaluate(() => {
      const before = document.querySelectorAll('.attachment').length;
      const proto = DataTransferItem.prototype;
      const original = proto.webkitGetAsEntry;
      proto.webkitGetAsEntry = function () { return { isDirectory: true }; };
      const dt = new DataTransfer();
      dt.items.add(new File(['x'], 'ignored.txt', { type: 'text/plain' }));
      document.getElementById('composerWrap').dispatchEvent(
        new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true }),
      );
      proto.webkitGetAsEntry = original;
      return {
        before,
        after: document.querySelectorAll('.attachment').length,
        ghost: document.getElementById('ghost')?.textContent || '',
      };
    });
    check('a folder drop is refused with the path hint',
      folderDrop.after === folderDrop.before && /thư mục|folder/i.test(folderDrop.ghost),
      JSON.stringify(folderDrop));

    // Small images keep their original bytes; omp downsizes them itself.
    await page.setInputFiles('#fileInput', attachPng);
    await page.waitForSelector('.attachment.image img', { timeout: 8000 }).catch(() => {});
    const pngSrc = await page.evaluate(
      () => document.querySelector('.attachment.image img')?.src || '',
    );
    check('a small PNG is attached without re-encoding',
      pngSrc.split(',')[1] === pngB64, pngSrc.slice(0, 40));
    const accept = await page.evaluate(() => document.getElementById('fileInput').accept);
    check('the file picker accepts archives', accept === '', accept);
    await page.waitForFunction(() => !!document.querySelector('.attachment.image img')?.dataset.path, null, { timeout: 8000 }).catch(() => {});
    const uploadedCachePath = await page.evaluate(
      () => document.querySelector('.attachment.image img')?.dataset.path || '',
    );
    await page.evaluate(() => document.querySelector('.attachment.image .attachment-remove')?.click());
    let cacheRemoved = false;
    for (let i = 0; i < 50; i += 1) {
      if (uploadedCachePath && !fs.existsSync(uploadedCachePath)) { cacheRemoved = true; break; }
      await page.waitForTimeout(100);
    }
    check('removing an uploaded attachment clears its cache file', cacheRemoved, uploadedCachePath);
    await page.fill('#input', 'inspect the attachments');
    await page.click('#send');
    const echoedPaths = await page.waitForFunction(
      (paths) => {
        const text = [...document.querySelectorAll('.md')].map((m) => m.textContent).join(' ');
        return paths.every((p) => text.includes(p));
      },
      [attachFolder, attachZip],
      { timeout: 20000 },
    ).then(() => true).catch(() => false);
    check('the prompt carries both local paths to omp', echoedPaths);
    const userCopy = await page.evaluate(async () => {
      const rows = [...document.querySelectorAll('.msg.user')];
      const row = rows[rows.length - 1];
      const button = row?.querySelector('.user-actions .msg-action');
      if (!button) return { found: false };
      button.click();
      await new Promise((r) => setTimeout(r, 200));
      return {
        found: true,
        text: await navigator.clipboard.readText().catch(() => ''),
        hasAttachments: !!row.querySelector('.bubble-attachments'),
      };
    });
    check('a user prompt copies its text without attached files',
      userCopy.found && userCopy.hasAttachments && userCopy.text === 'inspect the attachments',
      JSON.stringify(userCopy));

    fs.rmSync(attachRoot, { recursive: true, force: true });

    // One update entry: what it covers, one action, and a rail progress bar.
    await page.evaluate(() => document.getElementById('railUpdateBtn').click());
    await page.waitForSelector('#modalRoot [data-update-run="all"]', { timeout: 8000 });
    const updateRows = await page.evaluate(() => ({
      title: document.querySelector('#modalRoot h2')?.textContent,
      buttons: document.querySelectorAll('#modalRoot [data-update-run]').length,
      all: !!document.querySelector('#modalRoot [data-update-run="all"]'),
      covers: /engine/i.test(document.querySelector('#modalRoot .update-all')?.textContent || '')
        && /omp-web/i.test(document.querySelector('#modalRoot .update-all')?.textContent || ''),
    }));
    check('the update dialog is one entry covering every layer',
      updateRows.title === 'Cập nhật' && updateRows.buttons === 1 && updateRows.all && updateRows.covers,
      JSON.stringify(updateRows));
    await page.evaluate(() => document.querySelector('#modalRoot [data-update-run="all"]').click());
    const sawProgress = await page.waitForFunction(
      () => {
        const bar = document.getElementById('railUpdateBar');
        const fill = document.getElementById('railUpdateFill');
        const modal = document.querySelector('#modalRoot [data-updating="1"]');
        const pct = document.getElementById('updatePct');
        return bar && !bar.classList.contains('hidden') && parseInt(fill.style.width, 10) > 0
          && modal && pct && parseInt(pct.textContent, 10) >= 24;
      },
      null,
      { timeout: 4000 },
    ).then(() => true).catch(() => false);
    const progressUi = await page.evaluate(() => ({
      pct: document.getElementById('railUpdateFill').style.width,
      bar: document.getElementById('railUpdateBar').getAttribute('aria-valuenow'),
      note: document.getElementById('railUpdateNote').textContent,
    }));
    check('the rail shows update progress', sawProgress && parseInt(progressUi.bar, 10) > 0, JSON.stringify(progressUi));
    const runningModal = await page.waitForFunction(
      () => {
        const modal = document.querySelector('#modalRoot [data-updating="1"]');
        const pct = document.getElementById('updatePct');
        const step = document.getElementById('updateStep');
        const detail = document.getElementById('updateDetail');
        if (!modal || !pct || parseInt(pct.textContent, 10) < 50) return null;
        return {
          pct: pct.textContent,
          step: step?.textContent || '',
          detail: detail?.textContent || '',
          buttons: document.querySelectorAll('#modalRoot [data-update-run]').length,
          checkDisabled: document.getElementById('updateCheck')?.disabled === true,
          checkOpacity: getComputedStyle(document.getElementById('updateCheck')).opacity,
        };
      },
      null,
      { timeout: 4000 },
    ).then(() => true).catch(() => false);
    const modalProgress = await page.evaluate(() => ({
      open: !document.getElementById('scrim').classList.contains('hidden'),
      pct: document.getElementById('updatePct')?.textContent || '',
      step: document.getElementById('updateStep')?.textContent || '',
      detail: document.getElementById('updateDetail')?.textContent || '',
      buttons: document.querySelectorAll('#modalRoot [data-update-run]').length,
      checkDisabled: document.getElementById('updateCheck')?.disabled === true,
      checkOpacity: getComputedStyle(document.getElementById('updateCheck')).opacity,
    }));
    check('the update dialog shows live percent, step and detail',
      runningModal && modalProgress.open && parseInt(modalProgress.pct, 10) >= 24
        && /Đang (cài|cập nhật|tải|build|khởi động)/.test(modalProgress.step)
        && /omp-web|omp-custom|engine|tool/.test(modalProgress.detail)
        && modalProgress.buttons === 0 && modalProgress.checkDisabled
        && parseFloat(modalProgress.checkOpacity) < 1,
      JSON.stringify(modalProgress));

    // Closing the dialog keeps the update running; clicking the rail entry again
    // must reopen the live progress view, never the old update-request form.
    await page.evaluate(() => document.getElementById('updateClose').click());
    await page.waitForFunction(() => document.getElementById('scrim').classList.contains('hidden'), null, { timeout: 2000 });
    await page.evaluate(() => document.getElementById('railUpdateBtn').click());
    await page.waitForSelector('#modalRoot [data-updating="1"]', { timeout: 2000 });
    const reopenedModal = await page.evaluate(() => ({
      pct: document.getElementById('updatePct')?.textContent || '',
      step: document.getElementById('updateStep')?.textContent || '',
      buttons: document.querySelectorAll('#modalRoot [data-update-run]').length,
      checkDisabled: document.getElementById('updateCheck')?.disabled === true,
    }));
    check('clicking progress while updating reopens the live progress dialog',
      parseInt(reopenedModal.pct, 10) > 0 && !!reopenedModal.step
        && reopenedModal.buttons === 0 && reopenedModal.checkDisabled,
      JSON.stringify(reopenedModal));
    const updateHidden = await page.waitForFunction(
      () => document.getElementById('updateBadge').classList.contains('hidden')
        && document.getElementById('railUpdateBtn').classList.contains('hidden')
        && document.getElementById('scrim').classList.contains('hidden'),
      null,
      { timeout: 6000 },
    ).then(() => true).catch(() => false);
    check('the update entry disappears once the update finishes', updateHidden);

    // While another chat has a running turn, the automatic restart is skipped;
    // keep a visible Restart button, refuse it until the turn ends, then apply it.
    {
      const busyPage = await browser.newPage();
      await busyPage.goto(url);
      await busyPage.waitForSelector('#input', { timeout: 15000 });
      await busyPage.fill('#input', 'approve please');
      await busyPage.click('#send');
      await busyPage.waitForSelector('.ui-prompt', { timeout: 15000 });
      const updPage = await browser.newPage();
      await updPage.goto(url);
      await updPage.waitForSelector('#input', { timeout: 15000 });
      await updPage.evaluate(() => document.getElementById('railUpdateBtn').click());
      await updPage.waitForSelector('#modalRoot [data-update-run="all"]', { timeout: 8000 });
      await updPage.evaluate(() => document.querySelector('#modalRoot [data-update-run="all"]').click());
      const restartShown = await updPage.waitForFunction(
        () => {
          const b = document.getElementById('railUpdateBtn');
          return b && !b.classList.contains('hidden')
            && /Restart|Khởi động lại/.test(document.getElementById('railUpdateText').textContent || '');
        },
        null,
        { timeout: 8000 },
      ).then(() => true).catch(() => false);
      const restartUi = await updPage.evaluate(() => ({
        rail: document.getElementById('railUpdateText')?.textContent || '',
        badge: document.getElementById('updateBadge')?.textContent || '',
      }));
      check('a skipped restart shows a restart button',
        restartShown && /Khởi động lại|Restart/.test(restartUi.rail) && /Khởi động lại|Restart/.test(restartUi.badge),
        JSON.stringify(restartUi));
      await updPage.evaluate(() => document.getElementById('railUpdateBtn').click());
      await updPage.waitForTimeout(300);
      const refused = await updPage.evaluate(() => ({
        visible: !document.getElementById('railUpdateBtn').classList.contains('hidden'),
        text: document.getElementById('railUpdateText')?.textContent || '',
      }));
      check('restart is refused while a session is running',
        refused.visible && /Khởi động lại|Restart/.test(refused.text), JSON.stringify(refused));
      await busyPage.evaluate(() => {
        const el = document.querySelector('.ui-prompt');
        const b = el && [...el.querySelectorAll('.btn')].find((x) => x.textContent.trim() === 'Approve');
        b?.click();
      });
      await busyPage.waitForFunction(
        () => !document.getElementById('composer').classList.contains('busy'), null, { timeout: 30000 },
      ).catch(() => {});
      await busyPage.close();
      await updPage.waitForTimeout(300);
      await updPage.evaluate(() => document.getElementById('railUpdateBtn').click());
      const restartHidden = await updPage.waitForFunction(
        () => document.getElementById('railUpdateBtn').classList.contains('hidden')
          && document.getElementById('updateBadge').classList.contains('hidden'),
        null,
        { timeout: 3000 },
      ).then(() => true).catch(() => false);
      check('the restart button applies the update once idle', restartHidden);
      await updPage.close();
    }

    await page.evaluate(() => document.getElementById('newBtn').click());
    await page.waitForTimeout(400);
    await page.fill('#input', 'long many tools please');
    await page.click('#send');
    await page.waitForTimeout(300);
    // Only one chat is on screen at a time: open another while this one replies,
    // so its reply lands in the background and the browser title must count it.
    await page.evaluate(() => document.getElementById('newBtn').click());
    const unreadTitle = await page.waitForFunction(
      () => document.title.startsWith('(1) '),
      { timeout: 40000 },
    ).then(() => page.evaluate(() => document.title)).catch(() => null);
    check('an unread reply numbers the tab title', !!unreadTitle, unreadTitle || 'timeout');
    // The stub writes its jsonl when the turn ends, so the rail row lands on the
    // `list` that follows `prompt_result`, not before it. Real omp writes as it
    // streams; waiting for the row tests the rail, not the stub's write timing.
    await page.waitForFunction(
      () => [...document.querySelectorAll('.session')].some((r) => /long many tools/.test(r.textContent || '')),
      { timeout: 15000 },
    ).catch(() => {});
    const reopened = await page.evaluate(() => {
      const rows = [...document.querySelectorAll('.session')];
      const row = rows.find((r) => /long many tools/.test(r.textContent || ''));
      if (!row) return { ok: false, rows: rows.map((r) => (r.textContent || '').trim().slice(0, 40)) };
      row.querySelector('.session-main')?.click();
      return { ok: true, rows: [] };
    });
    await page.waitForTimeout(600);
    const readState = await page.evaluate(() => ({
      title: document.title,
      text: [...document.querySelectorAll('.msg.user .bubble')].map((m) => m.textContent).join(' '),
    }));
    check('the rail row brings the background chat back',
      reopened.ok && /long many tools please/.test(readState.text),
      JSON.stringify({ reopened, readState }));
    check('reading the chat clears the number', !readState.title.startsWith('('), readState.title);

    // The rail must not reshuffle when a chat is opened: rows are ordered by when
    // each chat started, not by the file mtime that resuming rewrites.
    const railOrder = async () => page.evaluate(() => [...document.querySelectorAll('#sessionList .session .session-title')]
      .map((n) => n.textContent));
    const orderBefore = await railOrder();
    const targetRow = await page.evaluate(() => {
      const rows = [...document.querySelectorAll('#sessionList .session')];
      const row = rows[rows.length - 1];
      row?.querySelector('.session-main')?.click();
      return row ? row.querySelector('.session-title')?.textContent : null;
    });
    await page.waitForTimeout(1200);
    const orderAfter = await railOrder();
    check('the rail keeps its order when a chat is opened',
      orderBefore.length > 1 && JSON.stringify(orderBefore) === JSON.stringify(orderAfter),
      JSON.stringify({ targetRow, orderBefore, orderAfter }));

    // A steered continuation: the engine settles the first turn with
    // `sessionSettled:false` and only reports idle with `session_settled`. Reading
    // `prompt_result` as the end left the page saying "replying" after the chat had
    // finished, which is the reported "it is done but still shows working".
    await page.evaluate(() => { location.hash = ''; });
    await page.click('#newChat, #new, [data-action="new"]').catch(() => {});
    await page.waitForTimeout(300);
    const idleBefore = await page.evaluate(() => ({
      live: !document.getElementById('liveStatus')?.classList.contains('hidden'),
    }));
    await page.fill('#input', '/steer');
    await page.click('#send');
    await page.waitForTimeout(200);
    const midTurn = await page.evaluate(() => ({
      live: !document.getElementById('liveStatus')?.classList.contains('hidden'),
      text: document.getElementById('liveText')?.textContent || '',
    }));
    await page.waitForTimeout(1600);
    const afterSettle = await page.evaluate(() => ({
      live: !document.getElementById('liveStatus')?.classList.contains('hidden'),
      state: document.getElementById('factState')?.textContent || '',
      running: document.querySelectorAll('.session.running').length,
    }));
    check('a steered continuation still shows as replying', midTurn.live, JSON.stringify({ idleBefore, midTurn }));
    check('the page leaves "replying" once the engine settles',
      !afterSettle.live && afterSettle.running === 0, JSON.stringify(afterSettle));

    // The plan card must show where the run is, not just where it started: the
    // engine reports per-task status in `todoPhases` on every get_state, so a
    // status change repaints the open card in place instead of leaving step 1
    // marked active for the whole turn.
    await page.click('#newBtn');
    await page.waitForTimeout(300);
    await page.fill('#input', '/plan');
    await page.click('#send');
    const planState = async () => page.evaluate(() => {
      const card = document.querySelector('.plan-card');
      return {
        cards: document.querySelectorAll('.plan-card').length,
        done: card ? card.querySelectorAll('.plan-task.done').length : 0,
        active: card ? card.querySelectorAll('.plan-task.active').length : 0,
        open: card ? card.open : false,
      };
    });
    await page.waitForTimeout(400);
    const planMid = await planState();
    await page.waitForTimeout(1200);
    const planEnd = await planState();
    check('the plan card marks the running task', planMid.cards === 1 && planMid.active === 1 && planMid.done === 1,
      JSON.stringify(planMid));
    check('the plan card advances in place to the next step',
      planEnd.cards === 1 && planEnd.done === 2 && planEnd.active === 1, JSON.stringify(planEnd));

    // A second turn must take the plan card over: one card, under the newest
    // prompt. Leaving it under turn 1 made turn 2 look like it repainted the
    // previous turn's plan, and a reload (which rebuilds it under the last prompt)
    // then disagreed with what was on screen.
    // One card per turn, each directly under that turn's prompt.
    const placement = () => page.evaluate(() => {
      const root = document.querySelector('.transcript-inner');
      if (!root) return null;
      const kids = [...root.children];
      const cards = kids.map((k, i) => ({ k, i })).filter(({ k }) => k.classList.contains('plan-card'))
        .map(({ k, i }) => {
          let sib = k.nextElementSibling;
          while (sib && (sib.id === 'turnSpacer' || sib.classList.contains('turn-status'))) sib = sib.nextElementSibling;
          return {
            idx: i,
            prevIsUser: !!k.previousElementSibling?.classList.contains('user'),
            atBottom: !sib || sib.classList.contains('user'),
            done: k.querySelectorAll('.plan-task.done').length,
            active: k.querySelectorAll('.plan-task.active').length,
          };
        });
      return { cards, users: kids.filter((k) => k.classList.contains('user')).length };
    });
    await page.waitForFunction(() => !document.getElementById('composer').classList.contains('busy'), null, { timeout: 30000 }).catch(() => {});
    await page.fill('#input', '/plan');
    await page.click('#send');
    await page.waitForFunction(() => !document.getElementById('composer').classList.contains('busy'), null, { timeout: 30000 }).catch(() => {});
    await page.waitForTimeout(600);
    const placedLive = await placement();
    // Each turn keeps its own card at the bottom of that turn, after its working
    // rows / answer (not directly under the prompt).
    check('each turn keeps its own plan card at the turn bottom',
      !!placedLive && placedLive.cards.length === 2
        && placedLive.cards.every((c) => c.atBottom && !c.prevIsUser)
        && placedLive.cards[0].done === 2 && placedLive.cards[1].done === 3,
      JSON.stringify(placedLive));
    await page.reload();
    await page.waitForSelector('#input', { timeout: 15000 });
    await page.waitForFunction(() => document.querySelectorAll('.plan-card').length > 0, null, { timeout: 15000 }).catch(() => {});
    await page.waitForTimeout(800);
    const placedReload = await placement();
    // The right panel reads the working folder from the host: files, then diffs.
    await page.click('.side-tab[data-side="files"]');
    await page.waitForFunction(() => document.querySelectorAll('#fileList .file-entry').length > 0, null, { timeout: 8000 }).catch(() => {});
    const panelFiles = await page.evaluate(() => ({
      n: document.querySelectorAll('#fileList .file-entry').length,
      shown: !document.getElementById('sideFiles').classList.contains('hidden'),
    }));
    check('the files tab lists the workspace', panelFiles.shown && panelFiles.n > 0, JSON.stringify(panelFiles));
    await page.evaluate(() => {
      const el = [...document.querySelectorAll('#fileList .file-entry')].find((e) => e.textContent === 'a.txt');
      el?.click();
    });
    await page.waitForFunction(
      () => !document.getElementById('fileView').classList.contains('hidden')
        && /one/.test(document.getElementById('fileView').textContent || ''),
      null,
      { timeout: 8000 },
    ).catch(() => {});
    const filePreview = await page.evaluate(() => ({
      bar: !document.getElementById('fileBar').classList.contains('hidden'),
      name: document.getElementById('fileName')?.textContent || '',
      text: document.getElementById('fileView')?.textContent || '',
    }));
    check('clicking a file previews its contents',
      filePreview.bar && filePreview.name === 'a.txt' && /one/.test(filePreview.text),
      JSON.stringify(filePreview));
    await page.click('.side-tab[data-side="diff"]');
    await page.waitForTimeout(600);
    const panelDiff = await page.evaluate(() => ({
      shown: !document.getElementById('sideDiff').classList.contains('hidden'),
      stat: document.getElementById('diffStat').textContent.trim(),
    }));
    check('the diff tab reports the folder state', panelDiff.shown && panelDiff.stat.length > 0, JSON.stringify(panelDiff));
    await page.waitForFunction(() => document.querySelectorAll('#diffPatch .diff-file').length > 0, null, { timeout: 8000 }).catch(() => {});
    const diffFiles = await page.evaluate(() => ({
      n: document.querySelectorAll('#diffPatch .diff-file').length,
      name: document.querySelector('#diffPatch .diff-name')?.textContent || '',
    }));

    check('the diff is split per file', diffFiles.n > 0 && diffFiles.name === 'a.txt', JSON.stringify(diffFiles));
    await page.click('.side-tab[data-side="session"]');

    // A turn that writes no todo of its own gets no carried plan card.
    await page.fill('#input', '/carry');
    await page.click('#send');
    await page.waitForFunction(() => !document.getElementById('composer').classList.contains('busy'), null, { timeout: 30000 }).catch(() => {});
    await page.waitForTimeout(500);
    const carried = await placement();
    check('a turn without its own plan gets no plan card',
      !!carried && carried.cards.length === 2 && carried.users === 3
        && carried.cards.every((c) => c.atBottom && !c.prevIsUser),
      JSON.stringify(carried));
    await page.reload();
    await page.waitForSelector('#input', { timeout: 15000 });
    await page.waitForTimeout(1200);
    const carriedReload = await placement();
    check('a reload keeps plans only in the turns that produced them',
      !!carriedReload && carriedReload.cards.length === 2
        && carriedReload.cards.every((c, i) => c.atBottom
          && c.done === carried.cards[i].done && c.active === carried.cards[i].active),
      JSON.stringify({ carried, carriedReload }));

    // A running turn that already has rows and a plan: the reloaded page must keep
    // the live "working" clock on the card that holds those rows. Drawing the plan
    // used to reset the activity group, so the clock landed on a new empty card and
    // clicking the working bar unfolded nothing.
    await page.click('#newBtn');
    await page.waitForTimeout(300);
    await page.fill('#input', '/planturn');
    await page.click('#send');
    await page.waitForTimeout(3500);
    const clockBefore = await page.evaluate(() => {
      const c = [...document.querySelectorAll('.turn-activity')].pop();
      return c?.querySelector('.ts-time')?.textContent || '';
    });
    await page.reload();
    await page.waitForSelector('#input', { timeout: 15000 });
    await page.waitForTimeout(2000);
    const liveCard = await page.evaluate(() => {
      const cards = [...document.querySelectorAll('.turn-activity')];
      const c = cards[cards.length - 1];
      return {
        cards: cards.length,
        busy: document.getElementById('composer').classList.contains('busy'),
        rows: c ? c.querySelectorAll('.ta-body > *').length : 0,
        head: c ? (c.querySelector('.ta-head')?.textContent || '').slice(0, 24) : '',
        clock: c ? (c.querySelector('.ts-time')?.textContent || '') : '',
        bodyH: c ? c.querySelector('.ta-body').offsetHeight : 0,
      };
    });
    check('the live clock stays on the card that holds the rows',
      liveCard.busy && liveCard.rows > 0 && /\d/.test(liveCard.head),
      JSON.stringify(liveCard));
    check('a reload keeps the running clock instead of restarting at zero',
      secsOf(clockBefore) >= 2 && secsOf(liveCard.clock) >= secsOf(clockBefore) + 1,
      JSON.stringify({ before: clockBefore, after: liveCard.clock }));

    // The reload rebuilds the same cards from the `todo` rows in history.
    // Before the first row arrives the working card has nothing inside; clicking it
    // must not unfold an empty box, and the first row must open it.
    await page.click('#newBtn');
    await page.waitForTimeout(300);
    await page.fill('#input', '/gap');
    await page.click('#send');
    await page.waitForTimeout(600);
    const emptyCard = await page.evaluate(() => {
      const c = [...document.querySelectorAll('.turn-activity')].pop();
      return c ? { open: c.open, rows: c.querySelectorAll('.ta-body > *').length } : null;
    });
    check('the working card is on screen before the first row',
      !!emptyCard && emptyCard.rows === 0, JSON.stringify(emptyCard));
    await page.evaluate(() => [...document.querySelectorAll('.turn-activity')].pop()?.querySelector('.ta-head')?.click());
    await page.waitForTimeout(200);
    const afterEmptyClick = await page.evaluate(() => {
      const c = [...document.querySelectorAll('.turn-activity')].pop();
      return c ? { open: c.open, rows: c.querySelectorAll('.ta-body > *').length } : null;
    });
    check('clicking an empty working card does not hide the live turn',
      !!afterEmptyClick && afterEmptyClick.open, JSON.stringify(afterEmptyClick));
    await page.waitForFunction(() => {
      const c = [...document.querySelectorAll('.turn-activity')].pop();
      return !!c && c.querySelectorAll('.ta-body > *').length > 0;
    }, null, { timeout: 6000 }).catch(() => {});
    const filledCard = await page.evaluate(() => {
      const cards = [...document.querySelectorAll('.turn-activity')];
      const withRows = cards.filter((c) => c.querySelectorAll('.ta-body > *').length > 0).pop();
      return withRows ? {
        open: withRows.open,
        rows: withRows.querySelectorAll('.ta-body > *').length,
        bodyH: withRows.querySelector('.ta-body').offsetHeight,
      } : null;
    });
    check('the first row opens the working card',
      !!filledCard && filledCard.open && filledCard.rows > 0 && filledCard.bodyH > 0, JSON.stringify(filledCard));

    // A brand-new chat must appear in the rail at once, named after its prompt, and
    // be renameable before omp has written the session file. The session menu must
    // close when the rename dialog opens instead of sitting on top of it.
    await page.click('#newBtn');
    await page.waitForTimeout(200);
    await page.fill('#input', 'rail name please');
    await page.click('#send');
    await page.waitForTimeout(300);
    const railNew = await page.evaluate(() => ({
      active: document.querySelector('#sessionList .session.active .session-title')?.textContent,
      header: document.getElementById('chatTitle')?.textContent,
    }));
    check('a new chat is listed at once under its prompt',
      railNew.active === 'rail name please' && railNew.header === 'rail name please',
      JSON.stringify(railNew));
    await page.evaluate(() => {
      const row = document.querySelector('#sessionList .session.active');
      const btn = row && [...row.querySelectorAll('button')].find((b) => !b.classList.contains('session-main'));
      if (btn) btn.click();
    });
    await page.waitForTimeout(150);
    await page.click('#menuRoot .menu-item');
    await page.waitForTimeout(250);
    const renameOpen = await page.evaluate(() => ({
      menu: document.getElementById('menuRoot')?.children.length || 0,
      modal: !!document.getElementById('renameInput'),
    }));
    check('the session menu closes for the rename dialog',
      renameOpen.menu === 0 && renameOpen.modal, JSON.stringify(renameOpen));
    await page.fill('#renameInput', 'Renamed straight away');
    await page.click('#renameSave');
    await page.waitForTimeout(300);
    const renamed = await page.evaluate(() => ({
      menu: document.getElementById('menuRoot')?.children.length || 0,
      modal: !!document.getElementById('modalRoot')?.children.length,
      active: document.querySelector('#sessionList .session.active .session-title')?.textContent,
      header: document.getElementById('chatTitle')?.textContent,
    }));
    check('a chat can be renamed before its file exists',
      renamed.menu === 0 && !renamed.modal && renamed.active === 'Renamed straight away'
        && renamed.header === 'Renamed straight away', JSON.stringify(renamed));

    // Sound is the completion signal and always plays. The banner is only for a
    // finish the page is not being looked at. A fresh page keeps background chats
    // from chiming into the counters.
    {
      const noticePage = await browser.newPage();
      await noticePage.addInitScript(() => {
        window.__notes = 0;
        window.__osc = 0;
        window.Notification = class {
          static permission = 'granted';
          static requestPermission() { return Promise.resolve('granted'); }
          constructor() { window.__notes += 1; }
        };
      });
      await noticePage.goto(url);
      await noticePage.waitForSelector('#input', { timeout: 15000 });
      await noticePage.evaluate(() => {
        const Ctx = window.AudioContext || window.webkitAudioContext;
        if (Ctx) {
          const orig = Ctx.prototype.createOscillator;
          Ctx.prototype.createOscillator = function patched() { window.__osc += 1; return orig.call(this); };
        }
      });
      const finish = () => noticePage.waitForFunction(
        () => !document.getElementById('composer').classList.contains('busy'), null, { timeout: 40000 },
      ).catch(() => {});
      await noticePage.fill('#input', 'list markdown please');
      await noticePage.click('#send');
      await finish();
      await noticePage.waitForTimeout(500);
      const watched = await noticePage.evaluate(() => ({ notes: window.__notes, osc: window.__osc }));
      check('a watched turn chimes but raises no banner',
        watched.notes === 0 && watched.osc > 0, JSON.stringify(watched));

      await noticePage.evaluate(() => {
        Object.defineProperty(document, 'hasFocus', { value: () => false, configurable: true });
        window.__notes = 0;
        window.__osc = 0;
      });
      await noticePage.fill('#input', 'list markdown please');
      await noticePage.click('#send');
      await finish();
      await noticePage.waitForTimeout(500);
      const away = await noticePage.evaluate(() => ({ notes: window.__notes, osc: window.__osc }));
      check('a turn finishing off-screen rings and raises a banner',
        away.notes > 0 && away.osc > 0, JSON.stringify(away));
      await noticePage.close();
    }

    // Reading the chat itself clears its unread mark: no rail round-trip just to
    // dismiss the "(1)" title the off-screen finish left behind.
    {
      const readPage = await browser.newPage();
      await readPage.goto(url);
      await readPage.waitForSelector('#input', { timeout: 15000 });
      await readPage.evaluate(() => {
        Object.defineProperty(document, 'hasFocus', { value: () => false, configurable: true });
      });
      await readPage.fill('#input', 'list markdown please');
      await readPage.click('#send');
      await readPage.waitForFunction(() => !document.getElementById('composer').classList.contains('busy'), null, { timeout: 40000 }).catch(() => {});
      await readPage.waitForTimeout(400);
      const before = await readPage.title();
      check('an off-screen finish marks the chat unread', /^\(\d+\)/.test(before), JSON.stringify({ before }));
      await readPage.evaluate(() => { delete document.hasFocus; });
      await readPage.click('#input');
      await readPage.waitForTimeout(200);
      const after = await readPage.title();
      check('touching the chat clears its unread mark', !/^\(\d+\)/.test(after), JSON.stringify({ before, after }));
      await readPage.close();
    }

    // Each chat has its own short link: the fragment carries its session UUID
    // (or a short path hash for a fake session), never the filesystem path.
    const link1 = await page.evaluate(() => ({
      hash: location.hash,
      users: document.querySelectorAll('.msg.user').length,
    }));
    const compactHash = /^#chat=(?:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|p[0-9a-f]{8})$/i;
    check('a chat is linked in the url with a short chat code',
      compactHash.test(link1.hash) && link1.users > 0, JSON.stringify(link1));
    await page.reload();
    await page.waitForSelector('#input', { timeout: 15000 });
    await page.waitForTimeout(1200);
    const reopenedLink = await page.evaluate(() => ({ hash: location.hash, users: document.querySelectorAll('.msg.user').length }));
    check('a reload opens the chat named in the link',
      reopenedLink.hash === link1.hash && reopenedLink.users === link1.users, JSON.stringify({ link1, reopened: reopenedLink }));
    // omp reports the new session file right away, so a fresh chat already has its
    // own link rather than sharing the previous one.
    await page.click('#newBtn');
    await page.waitForFunction((prev) => location.hash && location.hash !== prev, link1.hash, { timeout: 8000 }).catch(() => {});
    const fresh = await page.evaluate(() => location.hash);
    check('a new chat gets its own link',
      /^#chat=/.test(fresh) && fresh !== link1.hash, JSON.stringify({ link1: link1.hash, fresh }));
    // A pasted link opens that chat directly.
    await page.goto(url + link1.hash);
    await page.waitForSelector('#input', { timeout: 15000 });
    await page.waitForTimeout(1200);
    const linked = await page.evaluate(() => ({ hash: location.hash, users: document.querySelectorAll('.msg.user').length }));
    check('a pasted link opens that chat',
      linked.hash === link1.hash && linked.users === link1.users, JSON.stringify({ link1, linked }));
    // A fresh browser has no saved tabs: the first scan must resolve the hash code.
    // Release the original tab's session lease first; two windows cannot own the
    // same live child at once.
    await page.click('#newBtn');
    await page.waitForTimeout(600);
    const freshLinkPage = await browser.newPage();
    await freshLinkPage.goto(url + link1.hash);
    await freshLinkPage.waitForSelector('#input', { timeout: 15000 });
    await freshLinkPage.waitForFunction(
      (n) => document.querySelectorAll('.msg.user').length === n, link1.users, { timeout: 15000 },
    ).catch(() => {});
    const freshLinked = await freshLinkPage.evaluate(() => ({ hash: location.hash, users: document.querySelectorAll('.msg.user').length }));
    check('a pasted short link opens that chat in a fresh browser',
      freshLinked.hash === link1.hash && freshLinked.users === link1.users, JSON.stringify({ link1, freshLinked }));
    await freshLinkPage.close();
    await page.goto(url + link1.hash);
    await page.waitForSelector('#input', { timeout: 15000 });
    await page.waitForFunction(
      (n) => document.querySelectorAll('.msg.user').length === n, link1.users, { timeout: 15000 },
    ).catch(() => {});

    check('a reload rebuilds one plan card per turn at the same turn bottom',
      !!placedReload && placedReload.cards.length === placedLive.cards.length
        && placedReload.cards.every((c, i) => c.atBottom && !c.prevIsUser
          && c.done === placedLive.cards[i].done && c.active === placedLive.cards[i].active),
      JSON.stringify({ placedLive, placedReload }));

    // Settings → Integrations reads the machine: MCP servers and skills.
    await page.keyboard.press('Control+k');
    await page.waitForTimeout(200);
    await page.fill('.cmd-input', 'settings');
    await page.keyboard.press('Enter');
    await page.waitForTimeout(300);
    const settingsPage = await page.evaluate(() => ({
      open: !document.getElementById('settingsPage').classList.contains('hidden'),
      modal: !!document.querySelector('.modal.settings'),
      back: !!document.getElementById('settingsBack'),
      head: document.getElementById('settingsTitle')?.textContent || '',
    }));
    check('settings opens as a full page with a back button',
      settingsPage.open && !settingsPage.modal && settingsPage.back && settingsPage.head,
      JSON.stringify(settingsPage));
    await page.selectOption('#setSteering', 'all');
    await page.waitForTimeout(200);
    await page.click('[data-settings-tab="appearance"]');
    const previewBefore = await page.evaluate(() => {
      const shell = document.getElementById('previewShell');
      return {
        exists: !!shell,
        label: document.getElementById('previewSizeLabel')?.textContent || '',
        rail: shell?.style.getPropertyValue('--pv-rail') || '',
      };
    });
    check('appearance settings include a live preview',
      previewBefore.exists && /%/.test(previewBefore.label) && !!previewBefore.rail,
      JSON.stringify(previewBefore));
    await page.evaluate(() => {
      const font = document.getElementById('setFont');
      font.value = '1.2';
      font.dispatchEvent(new Event('input', { bubbles: true }));
      const rail = document.getElementById('setRail');
      rail.value = '340';
      rail.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await page.uncheck('#setShowRail');
    const previewAfter = await page.evaluate(() => {
      const shell = document.getElementById('previewShell');
      return {
        label: document.getElementById('previewSizeLabel')?.textContent || '',
        rail: shell?.style.getPropertyValue('--pv-rail') || '',
        noRail: !!shell?.classList.contains('no-rail'),
      };
    });
    check('the appearance preview reflects font, rail width and visibility',
      /120%/.test(previewAfter.label) && previewAfter.rail !== previewBefore.rail && previewAfter.noRail,
      JSON.stringify({ previewBefore, previewAfter }));
    await page.click('#setReset');
    await page.waitForTimeout(200);
    await page.click('[data-settings-tab="models"]');
    await page.waitForFunction(() => document.querySelectorAll('#providerList .settings-item').length > 0, null, { timeout: 8000 }).catch(() => {});
    const providerRows = await page.evaluate(() => document.querySelectorAll('#providerList .settings-item').length);
    check('settings lists providers and their models', providerRows > 0, JSON.stringify({ providerRows }));
    await page.click('[data-settings-tab="integrations"]');
    await page.waitForFunction(
      () => /demo-mcp/.test(document.getElementById('mcpList')?.textContent || '')
        && /demo-skill/.test(document.getElementById('skillList')?.textContent || ''),
      null,
      { timeout: 8000 },
    ).catch(() => {});
    const integrations = await page.evaluate(() => ({
      mcp: document.getElementById('mcpList')?.textContent || '',
      skills: document.getElementById('skillList')?.textContent || '',
      skillCount: document.getElementById('skillCount')?.textContent || '',
      copyPaths: document.querySelectorAll('#skillList [data-copy-path]').length,
      hasSkillPath: /SKILL\.md/.test(document.getElementById('skillList')?.textContent || ''),
    }));
    check('settings lists MCP servers and skills',
      integrations.mcp.includes('demo-mcp') && integrations.skills.includes('demo-skill'),
      JSON.stringify(integrations).slice(0, 240));
    check('MCP servers show endpoint and env details',
      /demo-mcp/.test(integrations.mcp) && /--x/.test(integrations.mcp) && /env vars|biến môi trường/.test(integrations.mcp),
      integrations.mcp);
    check('skill cards show folded description, metadata, path and copy buttons',
      /A skill used by the e2e run\./.test(integrations.skills)
        && /MIT/.test(integrations.skills)
        && /Read, Write/.test(integrations.skills)
        && /SKILL\.md/.test(integrations.skills)
        && integrations.copyPaths === 2
        && integrations.skillCount === '2/2',
      JSON.stringify(integrations).slice(0, 400));
    await page.fill('#skillSearch', 'other');
    await page.waitForFunction(
      () => /other-skill/.test(document.getElementById('skillList')?.textContent || '')
        && !/demo-skill/.test(document.getElementById('skillList')?.textContent || ''),
      null,
      { timeout: 5000 },
    ).catch(() => {});
    const filteredSkills = await page.evaluate(() => ({
      text: document.getElementById('skillList')?.textContent || '',
      count: document.getElementById('skillCount')?.textContent || '',
    }));
    check('skill search filters the installed skills', /other-skill/.test(filteredSkills.text)
      && filteredSkills.count === '1/2', JSON.stringify(filteredSkills));
    await page.fill('#skillSearch', '');
    await page.click('[data-settings-tab="commands"]');
    await page.waitForSelector('#settingsCommands .settings-command', { timeout: 5000 }).catch(() => {});
    const actionRows = await page.evaluate(() => ({
      text: document.getElementById('settingsCommands')?.textContent || '',
      n: document.querySelectorAll('#settingsCommands .settings-command').length,
    }));
    check('Actions lists interface controls for hidden commands',
      actionRows.n > 0
        && /Interface controls|Điều khiển giao diện/.test(actionRows.text)
        && /\/goal/.test(actionRows.text)
        && /\/switch/.test(actionRows.text)
        && /\/compact/.test(actionRows.text)
        && /\/rename/.test(actionRows.text)
        && /\/update/.test(actionRows.text),
      JSON.stringify(actionRows).slice(0, 300));
    await page.keyboard.press('Escape');
    await page.waitForTimeout(200);
    const closedByEsc = await page.evaluate(() => document.getElementById('settingsPage').classList.contains('hidden'));
    check('Esc closes the settings page', closedByEsc);
    await page.evaluate(() => document.dispatchEvent(new KeyboardEvent('keydown', { key: ',', code: 'Comma', altKey: true, bubbles: true })));
    await page.waitForSelector('#setSteering', { state: 'attached' }).catch(() => {});
    const persistedMode = await page.evaluate(() => document.getElementById('setSteering')?.value || '');
    check('the queue behavior control persists through state', persistedMode === 'all', persistedMode);
    await page.click('#settingsBack');
    const closedByBack = await page.evaluate(() => document.getElementById('settingsPage').classList.contains('hidden'));
    check('the Back button returns to the chat', closedByBack);

    // Everything that is not prose is a surface you can copy; links stay links.
    await page.click('#newBtn');
    await page.waitForTimeout(200);
    await page.fill('#input', '/rich');
    await page.click('#send');
    await page.waitForFunction(() => !document.getElementById('composer').classList.contains('busy'), null, { timeout: 40000 }).catch(() => {});
    await page.waitForTimeout(500);
    const rich = await page.evaluate(() => ({
      tables: document.querySelectorAll('.md-card .md-card-copy').length,
      codeHeads: document.querySelectorAll('.code-wrap .code-head .copy-code').length,
      paths: document.querySelectorAll('.path-chip').length,
      inline: document.querySelectorAll('.inline-chip').length,
      linkBlank: document.querySelector('a[href="https://example.com/rich"]')?.target || '',
      proseChip: [...document.querySelectorAll('.path-chip')].some((c) => c.textContent.includes('phóng')),
    }));
    check('tables, code and paths are copyable surfaces',
      rich.tables > 0 && rich.codeHeads > 0 && rich.paths >= 1 && rich.inline >= 2,
      JSON.stringify(rich));
    const tableCopy = await page.evaluate(async () => {
      const btn = document.querySelector('.md-card .md-card-copy');
      if (!btn) return null;
      btn.click();
      await new Promise((r) => setTimeout(r, 300));
      let html = '';
      let plain = '';
      try {
        const items = await navigator.clipboard.read();
        for (const item of items) {
          if (item.types.includes('text/html')) html = await (await item.getType('text/html')).text();
          if (item.types.includes('text/plain')) plain = await (await item.getType('text/plain')).text();
        }
      } catch {
        try { plain = await navigator.clipboard.readText(); } catch {}
      }
      return { html: html.slice(0, 160), plain: plain.slice(0, 160) };
    });
    check('copying a table writes table HTML and TSV text',
      !!tableCopy && /<table/i.test(tableCopy.html) && /\t/.test(tableCopy.plain),
      JSON.stringify(tableCopy));
    check('links stay links and open a new tab', rich.linkBlank === '_blank', JSON.stringify(rich));
    check('a slash inside prose is not chipped as a path', rich.proseChip === false, JSON.stringify(rich));
    const pathCopied = await page.evaluate(async () => {
      const chip = document.querySelector('.path-chip');
      if (!chip) return false;
      chip.click();
      await new Promise((r) => setTimeout(r, 200));
      return chip.classList.contains('copied');
    });
    check('a path chip copies on click', pathCopied === true);

    // Composer: ArrowUp recalls this chat's last prompt, the quote action drops a
    // blockquote into it, and @ opens the working folder's file picker.
    await page.fill('#input', '');
    await page.keyboard.press('ArrowUp');
    const recalled = await page.inputValue('#input');
    check('ArrowUp recalls the last prompt', recalled.length > 0, JSON.stringify({ recalled: recalled.slice(0, 40) }));
    await page.fill('#input', '');
    await page.hover('.msg.assistant');
    await page.click('.msg.assistant .msg-action:last-child');
    const quoted = await page.inputValue('#input');
    check('the quote action inserts a blockquote', quoted.startsWith('> '), JSON.stringify({ quoted: quoted.slice(0, 40) }));
    await page.fill('#input', '@');
    await page.waitForFunction(() => document.querySelectorAll('#fileMenu .palette-item').length > 0, null, { timeout: 8000 }).catch(() => {});
    const fileItems = await page.evaluate(() => ({
      n: document.querySelectorAll('#fileMenu .palette-item').length,
      cls: document.getElementById('fileMenu').className,
      val: document.getElementById('input').value,
      html: document.getElementById('fileMenu').innerHTML.slice(0, 60),
    }));
    check('@ opens the file picker', fileItems.n > 0, JSON.stringify(fileItems));
    await page.keyboard.press('Escape');
    await page.fill('#input', '');

    // Pin keeps a chat at the top of the rail; snooze parks it until later.
    const pinTitle = await page.evaluate(() => {
      const row = [...document.querySelectorAll('#sessionList .session')].find((r) => r.querySelector('.session-title'));
      if (!row) return '';
      const btn = [...row.querySelectorAll('button')].find((b) => !b.classList.contains('session-main'));
      if (btn) btn.click();
      return row.querySelector('.session-title')?.textContent || '';
    });
    await page.waitForTimeout(200);
    await page.evaluate(() => {
      const item = [...document.querySelectorAll('#menuRoot .menu-item')].find((b) => /^(Pin|Ghim)$/.test(b.textContent.trim()));
      if (item) item.click();
    });
    await page.waitForTimeout(300);
    const e2ePinResult = await page.evaluate(() => {
      const first = document.querySelector('#sessionList .session');
      return { title: first?.querySelector('.session-title')?.textContent || '', mark: !!first?.querySelector('.pin-mark') };
    });
    check('a pinned chat moves to the top', !!e2ePinResult.mark && e2ePinResult.title === pinTitle, JSON.stringify({ pinTitle, e2ePinResult }));

    await page.evaluate(() => {
      const row = document.querySelector('#sessionList .session');
      const btn = [...row.querySelectorAll('button')].find((b) => !b.classList.contains('session-main'));
      if (btn) btn.click();
    });
    await page.waitForTimeout(200);
    await page.evaluate(() => {
      const item = [...document.querySelectorAll('#menuRoot .menu-item')].find((b) => /Snooze|Hoãn/.test(b.textContent));
      if (item) item.click();
    });
    await page.waitForTimeout(400);
    const e2eSnoozeResult = await page.evaluate(() => ({
      visible: [...document.querySelectorAll('#sessionList .session .session-title')].some((n) => n.textContent === ''),
      toggle: [...document.querySelectorAll('#sessionList .archived-toggle')].map((b) => b.textContent.trim()),
    }));
    check('snoozing a chat parks it in its own group',
      e2eSnoozeResult.toggle.some((t) => /Snoozed|Đang hoãn/.test(t)), JSON.stringify(e2eSnoozeResult));
    await page.evaluate(() => {
      const t = [...document.querySelectorAll('#sessionList .archived-toggle')].find((b) => /Snoozed|Đang hoãn/.test(b.textContent));
      if (t) t.click();
    });
    await page.waitForTimeout(300);
    const e2eRestoredRows = await page.evaluate(() => [...document.querySelectorAll('#sessionList .session .session-title')].length);
    check('opening the snoozed group shows the chat again', restored > 0, JSON.stringify({ e2eRestoredRows }));

    // Files drop anywhere on the page, not just the composer, and images open
    // full size from their thumbnail.
    await page.evaluate(() => {
      const dt = new DataTransfer();
      dt.items.add(new File(['hi'], 'note.txt', { type: 'text/plain' }));
      window.dispatchEvent(new DragEvent('dragenter', { dataTransfer: dt, bubbles: true }));
    });
    await page.waitForTimeout(150);
    const dropShown = await page.evaluate(() => !document.getElementById('dropOverlay').classList.contains('hidden'));
    check('dragging files shows the drop overlay', dropShown, JSON.stringify({ dropShown }));
    await page.evaluate(() => {
      const dt = new DataTransfer();
      dt.items.add(new File(['hi'], 'note.txt', { type: 'text/plain' }));
      window.dispatchEvent(new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true }));
    });
    await page.waitForTimeout(400);
    const chips = await page.evaluate(() => ({
      hidden: document.getElementById('attachments').classList.contains('hidden'),
      names: [...document.querySelectorAll('#attachments .attachment-name')].map((n) => n.textContent),
    }));
    check('a dropped file becomes an attachment', !chips.hidden && chips.names.includes('note.txt'), JSON.stringify(chips));
    await page.evaluate(() => {
      const png = Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=='), (c) => c.charCodeAt(0));
      const dt = new DataTransfer();
      dt.items.add(new File([png], 'dot.png', { type: 'image/png' }));
      window.dispatchEvent(new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true }));
    });
    await page.waitForTimeout(600);
    await page.click('#attachments .attachment.image img');
    await page.waitForTimeout(200);
    const lightbox = await page.evaluate(() => !document.getElementById('lightbox').classList.contains('hidden'));
    check('an image attachment opens a preview', lightbox, JSON.stringify({ lightbox }));
    const previewControls = await page.evaluate(() => ({
      zoomIn: !!document.getElementById('lightboxZoomIn'),
      revealHidden: document.getElementById('lightboxReveal')?.classList.contains('hidden'),
    }));
    await page.click('#lightboxZoomIn');
    await page.waitForTimeout(150);
    const zoomedLabel = await page.evaluate(() => document.getElementById('lightboxZoomReset')?.textContent);
    check('an image preview has zoom and reveal controls',
      previewControls.zoomIn && !previewControls.revealHidden && zoomedLabel === '125%',
      JSON.stringify({ previewControls, zoomedLabel }));
    await page.keyboard.press('Escape');
    await page.waitForTimeout(150);
    const lightboxClosed = await page.evaluate(() => document.getElementById('lightbox').classList.contains('hidden'));
    check('the image preview closes on Escape', lightboxClosed);
    await page.evaluate(() => document.querySelectorAll('#attachments .attachment-remove').forEach((b) => b.click()));

    // A local markdown image (Downloads/temp output, path with spaces) must load
    // through the authenticated local-image route, not render as alt text.
    await page.fill('#input', `/showimage ${LOCAL_IMG}`);
    await page.click('#send');
    await page.waitForTimeout(800);
    const localImage = await page.evaluate(() => {
      const imgs = [...document.querySelectorAll('.md img')];
      const img = imgs[imgs.length - 1];
      return img ? { src: img.getAttribute('src') || '', w: img.naturalWidth } : null;
    });
    check('a local markdown image renders through local-image',
      !!localImage && localImage.src.startsWith('/local-image?') && localImage.w > 0,
      JSON.stringify(localImage));

    // Command palette: ⌘K / Ctrl+K opens it, typing filters, Enter runs.
    await page.keyboard.press('Control+k');
    await page.waitForTimeout(250);
    const cmdPalette = await page.evaluate(() => ({
      open: !!document.querySelector('.cmd-overlay'),
      items: document.querySelectorAll('.cmd-item').length,
    }));
    check('the command palette opens', cmdPalette.open && cmdPalette.items > 0, JSON.stringify(cmdPalette));
    await page.fill('.cmd-input', 'files');
    await page.waitForTimeout(200);
    await page.keyboard.press('Enter');
    await page.waitForTimeout(400);
    const ran = await page.evaluate(() => ({
      overlay: !!document.querySelector('.cmd-overlay'),
      filesShown: !document.getElementById('sideFiles').classList.contains('hidden'),
    }));
    check('a palette command runs and closes it', !ran.overlay && ran.filesShown, JSON.stringify(ran));
    await page.click('.side-tab[data-side="session"]');

    // Upload cache cleanup on chat deletion, plus goal controls through the UI.
    await page.click('#newBtn');
    await page.waitForSelector('#input', { timeout: 8000 });
    await page.waitForTimeout(400);
    await page.fill('#input', 'delete cache check');
    await page.setInputFiles('#fileInput', UPLOAD_PNG);
    await page.waitForFunction(() => !!document.querySelector('.attachment.image img')?.dataset.path, null, { timeout: 8000 }).catch(() => {});
    const deleteCachePath = await page.evaluate(() => document.querySelector('.attachment.image img')?.dataset.path || '');
    check('an uploaded image lands in the cache', !!deleteCachePath && fs.existsSync(deleteCachePath), deleteCachePath);
    await page.click('#send');
    await page.waitForFunction(() => [...document.querySelectorAll('.md')].some((m) => m.textContent.includes('Fake response')), null, { timeout: 20000 }).catch(() => {});
    await page.waitForFunction(() => [...document.querySelectorAll('.session')].some((r) => /delete cache check/.test(r.textContent)), null, { timeout: 8000 }).catch(() => {});
    await page.evaluate(() => {
      const row = [...document.querySelectorAll('.session')].find((r) => /delete cache check/.test(r.textContent));
      row?.querySelector('.session-more')?.click();
    });
    await page.waitForSelector('#menuRoot .menu-item', { timeout: 5000 }).catch(() => {});
    await page.evaluate(() => {
      const items = [...document.querySelectorAll('#menuRoot .menu-item')];
      (items.find((x) => x.classList.contains('danger')) || items[items.length - 1])?.click();
    });
    await page.waitForSelector('#trashOk', { timeout: 5000 }).catch(() => {});
    await page.click('#trashOk').catch(() => {});
    let deleteCacheGone = false;
    for (let i = 0; i < 60; i += 1) {
      if (deleteCachePath && !fs.existsSync(deleteCachePath)) { deleteCacheGone = true; break; }
      await page.waitForTimeout(100);
    }
    check('deleting a chat clears its upload cache', deleteCacheGone, deleteCachePath);
    const deleteRowGone = await page.waitForFunction(
      () => ![...document.querySelectorAll('.session')].some((r) => /delete cache check/.test(r.textContent)),
      null,
      { timeout: 8000 },
    ).then(() => true).catch(() => false);
    check('deleting a chat removes its rail row', deleteRowGone);

    await page.click('#newBtn');
    await page.waitForSelector('#input', { timeout: 8000 });
    await page.waitForTimeout(500);
    // A turn with a plan first: the goal lifecycle card that follows must sit
    // below that finished turn's plan, never above it.
    await page.fill('#input', 'turns before goal');
    await page.click('#send');
    await page.waitForFunction(() => !document.getElementById('composer').classList.contains('busy'), null, { timeout: 30000 }).catch(() => {});
    await page.waitForSelector('.plan-card', { timeout: 8000 }).catch(() => {});
    await page.click('#plusBtn');
    await page.waitForSelector('#menuRoot .menu-item', { timeout: 5000 }).catch(() => {});
    const quickMenu = await page.evaluate(() => [...document.querySelectorAll('#menuRoot .menu-item')].map((x) => x.textContent.trim()));
    const menuFits = await page.evaluate(() => {
      const menu = document.querySelector('#menuRoot .menu')?.getBoundingClientRect();
      const plus = document.getElementById('plusBtn')?.getBoundingClientRect();
      return !!menu && !!plus && menu.top >= 0 && menu.bottom <= innerHeight && menu.bottom <= plus.top + 1;
    });
    check('the plus menu opens upward and fits above the composer', menuFits, JSON.stringify(quickMenu));
    check('the plus menu lists quick chat actions',
      quickMenu.some((x) => /Goal|Mục tiêu/.test(x))
        && quickMenu.some((x) => /Compact|Nén/.test(x))
        && quickMenu.some((x) => /Retry|Thử lại/.test(x))
        && quickMenu.some((x) => /Clear context|Xoá ngữ cảnh/.test(x))
        && quickMenu.some((x) => /All actions|Tất cả hành động/.test(x)),
      JSON.stringify(quickMenu));
    await page.evaluate(() => {
      const item = [...document.querySelectorAll('#menuRoot .menu-item')].find((x) => /Goal|Mục tiêu/.test(x.textContent));
      item?.click();
    });
    const goalModeUi = await page.waitForFunction(
      () => !document.getElementById('goalModeChip')?.classList.contains('hidden')
        && document.getElementById('plusBtn')?.classList.contains('hidden')
        && /goal|mục tiêu/i.test(document.getElementById('input')?.placeholder || ''),
      null,
      { timeout: 5000 },
    ).then(() => true).catch(() => false);
    check('Goal quick action arms inline goal mode in the composer', goalModeUi);
    await page.fill('#input', 'ship the audit');
    await page.keyboard.press('Enter');
    const goalShown = await page.waitForFunction(
      () => !document.getElementById('goalBar')?.classList.contains('hidden')
        && /ship the audit/.test(document.getElementById('goalObjective')?.textContent || ''),
      null,
      { timeout: 8000 },
    ).then(() => true).catch(() => false);
    check('typing the goal in the composer starts it', goalShown);
    const goalOrder = await page.evaluate(() => {
      const plan = [...document.querySelectorAll('.plan-card')].pop();
      const goal = [...document.querySelectorAll('.msg.goal')].pop();
      // The completed-turn footer sits between the previous turn's plan and a
      // goal set that happened after it; the plan must still come first.
      const prev = goal?.previousElementSibling;
      const planBeforeGoal = !!(prev?.classList.contains('plan-card')
        || (prev?.classList.contains('turn-footer') && prev.previousElementSibling?.classList.contains('plan-card')));
      return {
        planBeforeGoal: !!(plan && goal && (plan.compareDocumentPosition(goal) & Node.DOCUMENT_POSITION_FOLLOWING)),
        setCards: document.querySelectorAll('.msg.goal.goal-set').length,
        previousPlanNeeds: planBeforeGoal,
      };
    });
    check('a goal set sits below the previous turn plan, not above it',
      goalOrder.planBeforeGoal && goalOrder.setCards === 1 && goalOrder.previousPlanNeeds,
      JSON.stringify(goalOrder));
    const goalStatusUi = await page.evaluate(() => ({
      message: [...document.querySelectorAll('.msg.goal .goal-msg-meta')].pop()?.textContent || '',
      bar: document.getElementById('goalMeta')?.textContent || '',
    }));
    check('goal status is translated in the transcript and goal bar',
      !/\bactive\b/.test(goalStatusUi.message + ' ' + goalStatusUi.bar)
        && /Đang chạy/.test(goalStatusUi.message) && /Đang chạy/.test(goalStatusUi.bar),
      JSON.stringify(goalStatusUi));
    await page.click('#goalManage');
    await page.waitForSelector('#goalDrop', { timeout: 5000 }).catch(() => {});
    const goalModalStatus = await page.evaluate(
      () => document.querySelector('.goal-modal-status')?.textContent || '',
    );
    check('the goal dialog translates its status', goalModalStatus === 'Đang chạy', goalModalStatus);
    await page.click('#goalDrop').catch(() => {});
    const goalDropped = await page.waitForFunction(
      () => document.getElementById('goalBar')?.classList.contains('hidden'),
      null,
      { timeout: 8000 },
    ).then(() => true).catch(() => false);
    check('dropping a goal clears the goal bar', goalDropped);
    const goalMsgs = await page.evaluate(() => document.querySelectorAll('.msg.goal').length);
    check('goal events appear as transcript messages', goalMsgs >= 2, goalMsgs);
    const plusRestored = await page.evaluate(() => !document.getElementById('plusBtn').classList.contains('hidden')
      && document.getElementById('goalModeChip').classList.contains('hidden')
      && document.getElementById('goalComposeBar').classList.contains('hidden'));
    check('goal mode clears from the composer after creating the goal', plusRestored);
    await page.click('#plusBtn');
    await page.waitForSelector('#menuRoot .menu-item', { timeout: 5000 }).catch(() => {});
    await page.evaluate(() => {
      const item = [...document.querySelectorAll('#menuRoot .menu-item')].find((x) => /Manage goal|Quản lý mục tiêu|^Goal$|^Mục tiêu$/.test(x.textContent.trim()));
      item?.click();
    });
    await page.waitForFunction(
      () => !document.getElementById('goalModeChip')?.classList.contains('hidden'),
      null,
      { timeout: 5000 },
    ).catch(() => {});
    await page.click('#goalModeCancel');
    const goalCancelled = await page.waitForFunction(
      () => !document.getElementById('plusBtn')?.classList.contains('hidden')
        && document.getElementById('goalModeChip')?.classList.contains('hidden')
        && document.getElementById('goalComposeBar')?.classList.contains('hidden'),
      null,
      { timeout: 5000 },
    ).then(() => true).catch(() => false);
    check('cancelling goal mode restores the plus button', goalCancelled);

    // A chat that has not reported a session path yet still has a per-tab queue
    // key and a live descriptor: queueing there must survive reload too.
    const NO_PATH = path.join(SESSION_DIR, '.no-session-file');
    fs.writeFileSync(NO_PATH, '1');
    const unsavedCtx = await browser.newContext();
    const unsavedPage = await unsavedCtx.newPage();
    const unsavedErrors = [];
    unsavedPage.on('pageerror', (e) => unsavedErrors.push(e.message));
    await unsavedPage.goto(url);
    await unsavedPage.waitForSelector('#input', { timeout: 15000 });
    await unsavedPage.waitForTimeout(600);
    await unsavedPage.fill('#input', 'long many tools please');
    await unsavedPage.click('#send');
    await unsavedPage.waitForTimeout(1200);
    for (const label of ['unsaved-a', 'unsaved-b']) {
      await unsavedPage.fill('#input', label);
      await unsavedPage.click('#send');
      await unsavedPage.waitForTimeout(250);
    }
    const unsavedQueued = await unsavedPage.evaluate(() => {
      const q = JSON.parse(sessionStorage.getItem('omp-web-queue-v1') || '{}');
      const live = JSON.parse(sessionStorage.getItem('omp-web-live-tabs-v1') || '[]');
      return { keys: Object.keys(q), live: live.map((d) => ({ key: d.key, active: d.active })) };
    });
    const unsavedKey = unsavedQueued.keys.find((k) => !k.startsWith('/'));
    check('unsaved chat queue is stored under its tab key',
      !!unsavedKey && unsavedQueued.live.some((d) => d.active && d.key === unsavedKey),
      JSON.stringify(unsavedQueued));
    await unsavedPage.reload();
    await unsavedPage.waitForSelector('#input', { timeout: 15000 });
    const unsavedRestored = await unsavedPage.waitForFunction(
      () => document.querySelectorAll('.queue-chip').length === 2,
      { timeout: 4000 },
    ).then(() => true).catch(() => false);
    check('unsaved queued prompts survive a reload', unsavedRestored);
    const unsavedRan = await unsavedPage.waitForFunction(
      () => [...document.querySelectorAll('.msg.user .bubble')].some((b) => /unsaved-a/.test(b.textContent)),
      { timeout: 30000 },
    ).then(() => true).catch(() => false);
    check('unsaved queued prompt runs after the replayed turn', unsavedRan);
    check('no page errors on the unsaved queue reload', unsavedErrors.length === 0, unsavedErrors.join('; '));
    await unsavedCtx.close();

    // Restoring an unsaved queue with no parked child must not be wiped by the
    // fresh session_started reset; the ready event drains it instead.
    const seedCtx = await browser.newContext();
    const seedPage = await seedCtx.newPage();
    await seedPage.addInitScript(() => {
      try {
        sessionStorage.setItem('omp-web-live-tabs-v1', JSON.stringify([{
          key: 'u-seed', cwd: '/tmp', title: '', serverId: null, active: true, flags: [], draft: '',
        }]));
        sessionStorage.setItem('omp-web-queue-v1', JSON.stringify({
          'u-seed': [{ id: 'q-seed', text: 'seeded-unsaved', attachments: [] }],
        }));
      } catch {}
    });
    await seedPage.goto(url);
    await seedPage.waitForSelector('#input', { timeout: 15000 });
    const seededRan = await seedPage.waitForFunction(
      () => [...document.querySelectorAll('.msg.user .bubble')].some((b) => /seeded-unsaved/.test(b.textContent)),
      { timeout: 15000 },
    ).then(() => true).catch(() => false);
    check('a fresh session does not clear or strand a restored queue', seededRan);
    await seedCtx.close();
    fs.rmSync(NO_PATH, { force: true });

    // Long prompts fold with an always-reachable sticky collapse control; the
    // Latest pill lives inside the transcript viewport so a growing composer
    // never shares its space.
    const uiCtx = await browser.newContext();
    const uiPage = await uiCtx.newPage();
    const uiErrors = [];
    uiPage.on('pageerror', (e) => uiErrors.push(e.message));
    await uiPage.goto(url);
    await uiPage.waitForSelector('#input', { timeout: 15000 });
    const longPrompt = Array.from(
      { length: 90 },
      (_, i) => `Line ${String(i + 1).padStart(2, '0')}: ${'long prompt text '.repeat(5)}`,
    ).join('\n');
    await uiPage.fill('#input', longPrompt);
    await uiPage.click('#send');
    await uiPage.waitForSelector('.msg.user .bubble-text', { timeout: 15000 });
    await uiPage.waitForFunction(
      () => !document.getElementById('composer').classList.contains('busy'), null, { timeout: 30000 },
    ).catch(() => {});
    const folded = await uiPage.evaluate(() => {
      const col = document.querySelector('.msg.user .user-col');
      const text = col?.querySelector('.bubble-text');
      const toggle = col?.querySelector('.bubble-toggle');
      return {
        collapsed: !!col?.classList.contains('collapsed'),
        height: Math.round(text?.getBoundingClientRect().height || 0),
        natural: Math.round(text?.scrollHeight || 0),
        toggleHidden: !!toggle?.hidden,
        label: toggle?.textContent.trim() || '',
      };
    });
    check('a long prompt starts folded with an expand control',
      folded.collapsed && folded.natural > 600 && folded.height <= 140 && !folded.toggleHidden
        && /Mở rộng|Show more/.test(folded.label),
      JSON.stringify(folded));
    await uiPage.click('.msg.user .bubble-toggle');
    const expanded = await uiPage.evaluate(() => {
      const col = document.querySelector('.msg.user .user-col');
      const text = col?.querySelector('.bubble-text');
      const toggle = col?.querySelector('.bubble-toggle');
      return {
        collapsed: !!col?.classList.contains('collapsed'),
        height: Math.round(text?.getBoundingClientRect().height || 0),
        expanded: toggle?.getAttribute('aria-expanded') || '',
        label: toggle?.textContent.trim() || '',
      };
    });
    check('the expand control opens the full prompt',
      !expanded.collapsed && expanded.height > 600 && expanded.expanded === 'true'
        && /Thu gọn|Show less/.test(expanded.label),
      JSON.stringify(expanded));
    await uiPage.evaluate(() => {
      const tr = document.getElementById('transcript');
      const msg = document.querySelector('.msg.user');
      const top = msg.getBoundingClientRect().top - tr.getBoundingClientRect().top + tr.scrollTop;
      tr.scrollTop = top + 500;
      tr.dispatchEvent(new Event('scroll'));
    });
    await uiPage.waitForTimeout(150);
    const pinnedState = await uiPage.evaluate(() => {
      const tr = document.getElementById('transcript');
      const msg = document.querySelector('.msg.user');
      const toggle = document.querySelector('.msg.user .bubble-toggle');
      const trr = tr.getBoundingClientRect();
      const mr = msg.getBoundingClientRect();
      const br = toggle.getBoundingClientRect();
      return {
        scrolledIntoMessage: mr.top < trr.top - 100,
        pinnedNearTop: br.top >= trr.top - 1 && br.top <= trr.top + 40 && br.bottom > trr.top,
        toggleText: toggle.textContent.trim(),
        rects: {
          trTop: Math.round(trr.top), trScroll: Math.round(tr.scrollTop),
          msgTop: Math.round(mr.top), msgH: Math.round(mr.height),
          toggleTop: Math.round(br.top), toggleBottom: Math.round(br.bottom),
          colH: Math.round(document.querySelector('.msg.user .user-col')?.getBoundingClientRect().height || 0),
        },
      };
    });
    check('the collapse control stays pinned while scrolling an expanded prompt',
      pinnedState.scrolledIntoMessage && pinnedState.pinnedNearTop && /Thu gọn|Show less/.test(pinnedState.toggleText),
      JSON.stringify(pinnedState));
    const scrollBeforeCollapse = pinnedState.rects.trScroll;
    await uiPage.click('.msg.user .bubble-toggle');
    await uiPage.waitForTimeout(200);
    const compactAgain = await uiPage.evaluate(() => {
      const tr = document.getElementById('transcript');
      const msg = document.querySelector('.msg.user');
      const text = msg?.querySelector('.bubble-text');
      const toggle = msg?.querySelector('.bubble-toggle');
      return {
        collapsed: !!msg?.querySelector('.user-col')?.classList.contains('collapsed'),
        height: Math.round(text?.getBoundingClientRect().height || 0),
        label: toggle?.textContent.trim() || '',
        scroll: Math.round(tr.scrollTop),
      };
    });
    check('collapsing keeps the scroll position instead of jumping to the message top',
      compactAgain.collapsed && compactAgain.height <= 140
        && Math.abs(compactAgain.scroll - scrollBeforeCollapse) <= 1
        && /Mở rộng|Show more/.test(compactAgain.label),
      JSON.stringify({ scrollBeforeCollapse, compactAgain }));
    await uiPage.click('.msg.user .bubble-toggle');
    await uiPage.fill('#input', Array.from({ length: 26 }, (_, i) => `composer line ${i + 1}`).join('\n'));
    await uiPage.evaluate(() => {
      const tr = document.getElementById('transcript');
      tr.scrollTop = 0;
      tr.dispatchEvent(new WheelEvent('wheel', { deltaY: -120, bubbles: true }));
    });
    await uiPage.waitForTimeout(120);
    const jumpLayout = await uiPage.evaluate(() => {
      const jump = document.getElementById('jump');
      const composer = document.getElementById('composer');
      const wrap = document.getElementById('composerWrap');
      const jr = jump.getBoundingClientRect();
      const cr = composer.getBoundingClientRect();
      const wr = wrap.getBoundingClientRect();
      return {
        hidden: jump.classList.contains('hidden'),
        jumpBottom: Math.round(jr.bottom),
        composerTop: Math.round(cr.top),
        composerHeight: Math.round(cr.height),
        wrapTop: Math.round(wr.top),
      };
    });
    check('the Latest pill stays above a grown composer',
      !jumpLayout.hidden && jumpLayout.composerHeight > 200
        && jumpLayout.jumpBottom <= jumpLayout.composerTop + 1,
      JSON.stringify(jumpLayout));
    await uiPage.reload();
    await uiPage.waitForSelector('.msg.user .bubble-text', { timeout: 20000 });
    await uiPage.waitForTimeout(300);
    const reloadFold = await uiPage.evaluate(() => {
      const col = document.querySelector('.msg.user .user-col');
      const text = col?.querySelector('.bubble-text');
      const toggle = col?.querySelector('.bubble-toggle');
      return {
        collapsed: !!col?.classList.contains('collapsed'),
        height: Math.round(text?.getBoundingClientRect().height || 0),
        toggleHidden: !!toggle?.hidden,
      };
    });
    check('a reloaded history prompt uses the same fold rule',
      reloadFold.collapsed && reloadFold.height <= 140 && !reloadFold.toggleHidden,
      JSON.stringify(reloadFold));
    check('no page errors in the long-message and Latest layout pass', uiErrors.length === 0, uiErrors.join('; '));
    await uiCtx.close();

    // Paseo-style timeline: engine control events (model/effort/tier/TTSR/custom/
    // unknown) stay out of the transcript; only compaction is an event marker.
    // Visible custom messages become tool rows, system notices become plain
    // notification banners, hidden custom messages are dropped, and a refresh
    // reproduces the live transcript.
    const evCtx = await browser.newContext();
    const evPage = await evCtx.newPage();
    const evErrors = [];
    evPage.on('pageerror', (e) => evErrors.push(e.message));
    await evPage.goto(url);
    await evPage.waitForSelector('#input', { timeout: 15000 });
    await evPage.fill('#input', '/events');
    await evPage.click('#send');
    await evPage.waitForFunction(
      () => !document.getElementById('composer').classList.contains('busy'), null, { timeout: 15000 },
    ).catch(() => {});
    await evPage.waitForTimeout(400);
    const eventSnapshot = () => evPage.evaluate(() => {
      const rows = [...document.querySelectorAll('.msg.event')];
      return {
        events: rows.map((row) => ({
          kind: row.dataset.kind || '',
          name: row.dataset.name || '',
          text: (row.querySelector('.event-label')?.textContent || '').trim(),
          detail: (row.querySelector('.event-detail')?.textContent || '').trim(),
          collapsible: !!row.querySelector('button.event-pill'),
          color: getComputedStyle(row).getPropertyValue('--ev-rgb').trim(),
          glow: getComputedStyle(row.querySelector('.event-line')).boxShadow !== 'none',
        })),
        notifications: [...document.querySelectorAll('.msg.notification')].map((row) => ({
          level: row.classList.contains('error') ? 'error' : row.classList.contains('warning') ? 'warning' : 'info',
          text: (row.querySelector('.notification-text')?.textContent || '').trim(),
          glyph: !!row.querySelector('.notification-glyph svg'),
          hasToggle: !!row.querySelector('button'),
        })),
        tools: [...document.querySelectorAll('.turn-activity .ta-body .tool')].map((row) => ({
          name: (row.querySelector('.name')?.textContent || '').trim(),
          glyph: row.querySelector('.tool-glyph')?.dataset.kind || '',
          detail: (row.querySelector('.detail')?.textContent || '').trim(),
        })),
        transcript: document.getElementById('transcript')?.textContent || '',
      };
    });
    const liveView = await eventSnapshot();
    check('engine control events stay out of the transcript; compaction is the only event row',
      liveView.events.length === 1
        && liveView.events[0].kind === 'compaction'
        && /Context compacted|Đã nén ngữ cảnh/.test(liveView.events[0].text)
        && liveView.events[0].detail.includes('Archived earlier turns')
        && liveView.events[0].color === '245, 190, 66'
        && liveView.events[0].glow
        && liveView.events[0].collapsible,
      JSON.stringify(liveView.events));
    const toolNames = liveView.tools.map((t) => t.name);
    check('visible custom messages become tool rows and hidden/unknown ones are dropped',
      JSON.stringify(toolNames) === JSON.stringify([
        'Demo note for user',
        'Advisor · 2 notes · 1 blocker',
        'Supervised process test8797 exited with exit code 0.',
      ])
        && liveView.tools[0].glyph === 'spark'
        && liveView.tools[1].glyph === 'brain'
        && liveView.tools[1].detail.includes('[blocker] [security] Add an authorization check.')
        && liveView.tools[1].detail.includes('[concern] Exercise the failure path.')
        && !/Should not show|demo_unknown_event|demo-event|fake\/fake-1|fake\/fake-2|rule-a|priority|model_change|thinking_level_change|ttsr_injection/i.test(liveView.transcript),
      JSON.stringify({ tools: liveView.tools }));
    check('system-notice custom messages become plain info/error notification banners',
      liveView.notifications.length === 2
        && liveView.notifications[0].level === 'info'
        && liveView.notifications[0].text === 'Background job job-1 completed'
        && liveView.notifications[1].level === 'error'
        && liveView.notifications[1].text === 'Job failed without a result tag.'
        && liveView.notifications.every((n) => n.glyph && !n.hasToggle)
        && !/<system-notice/i.test(liveView.transcript),
      JSON.stringify(liveView.notifications));
    const compactionRow = evPage.locator('.msg.event[data-kind="compaction"]');
    const compactionPill = await compactionRow.locator('button.event-pill').textContent();
    check('compaction toggle renders a real chevron icon, not literal svg markup',
      !/<svg|event-chevron/i.test(compactionPill || '')
        && (await compactionRow.locator('button.event-pill svg.event-chevron').count()) === 1,
      JSON.stringify({ compactionPill }));
    check('compaction detail is collapsed by default',
      (await compactionRow.locator('.event-detail').isVisible()) === false
        && (await compactionRow.locator('button.event-pill').getAttribute('aria-expanded')) === 'false');
    await compactionRow.locator('button.event-pill').click();
    const openedCompaction = await compactionRow.evaluate((row) => ({
      open: !row.querySelector('.event-detail')?.hidden,
      expanded: row.querySelector('button.event-pill')?.getAttribute('aria-expanded'),
      text: row.querySelector('.event-detail')?.textContent || '',
    }));
    check('compaction expands its readable summary',
      openedCompaction.open && openedCompaction.expanded === 'true'
        && openedCompaction.text.includes('Archived earlier turns'),
      JSON.stringify(openedCompaction));
    await compactionRow.locator('button.event-pill').click();
    check('compaction collapses again',
      (await compactionRow.locator('.event-detail').isVisible()) === false);
    await evPage.reload();
    await evPage.waitForSelector('.msg.event', { timeout: 20000 });
    await evPage.waitForTimeout(300);
    const reloadView = await eventSnapshot();
    check('reduced timeline survives refresh identically (events, notification, tool rows)',
      JSON.stringify({ ...reloadView, transcript: '' }) === JSON.stringify({ ...liveView, transcript: '' }),
      JSON.stringify({ liveView, reloadView }));
    check('compaction detail starts collapsed again after refresh',
      (await evPage.locator('.msg.event[data-kind="compaction"] .event-detail').isVisible()) === false
        && (await evPage.locator('.msg.event[data-kind="compaction"] button.event-pill').getAttribute('aria-expanded')) === 'false');
    check('no page errors in the timeline-event pass', evErrors.length === 0, evErrors.join('; '));
    await evCtx.close();

    // Assistant text between tool runs stays normal assistant text; the engine's
    // background-job notice is a plain notification banner (not a colored event
    // bar), and reload preserves both.
    const mixCtx = await browser.newContext();
    const mixPage = await mixCtx.newPage();
    const mixErrors = [];
    mixPage.on('pageerror', (e) => mixErrors.push(e.message));
    await mixPage.goto(url);
    await mixPage.waitForSelector('#input', { timeout: 15000 });
    await mixPage.fill('#input', '/interleaved');
    await mixPage.click('#send');
    await mixPage.waitForFunction(() => !document.getElementById('composer').classList.contains('busy'), null, { timeout: 15000 }).catch(() => {});
    await mixPage.waitForTimeout(400);
    const mixRows = () => mixPage.evaluate(() => ({
      assistant: [...document.querySelectorAll('.msg.assistant .md')].map((el) => (el.textContent || '').trim()),
      events: [...document.querySelectorAll('.msg.event .event-label')].map((el) => (el.textContent || '').trim()),
      kinds: [...document.querySelectorAll('.msg.event')].map((el) => el.dataset.kind || ''),
      notifications: [...document.querySelectorAll('.msg.notification')].map((n) => ({
        level: n.classList.contains('error') ? 'error' : n.classList.contains('warning') ? 'warning' : 'info',
        text: (n.querySelector('.notification-text')?.textContent || '').trim(),
      })),
      tools: document.querySelectorAll('.turn-activity .ta-body .tool').length,
      footers: document.querySelectorAll('.turn-footer').length,
    }));
    const mixLive = await mixRows();
    check('intermediate assistant text stays normal text; the job notice becomes a notification banner',
      mixLive.assistant.length === 3
        && mixLive.assistant[0] === 'Checking the files first.'
        && mixLive.assistant[1] === 'Running the second check.'
        && mixLive.assistant[2] === 'Final answer after both checks.'
        && mixLive.events.length === 0 && mixLive.kinds.length === 0
        && mixLive.notifications.length === 1
        && mixLive.notifications[0].level === 'info'
        && mixLive.notifications[0].text === 'Background job job-interleaved completed'
        && mixLive.tools === 2
        && mixLive.footers === 1,
      JSON.stringify(mixLive));
    await mixPage.reload();
    await mixPage.waitForSelector('.msg.assistant .md', { timeout: 20000 });
    await mixPage.waitForTimeout(300);
    const mixReload = await mixRows();
    check('interleaved text and job notice survive refresh identically',
      JSON.stringify(mixReload) === JSON.stringify(mixLive),
      JSON.stringify({ mixLive, mixReload }));
    check('no page errors in the interleaved turn pass', mixErrors.length === 0, mixErrors.join('; '));
    await mixCtx.close();

    // OMP runtime retry/fallback telemetry becomes status rows inside the live
    // activity card and `notice` becomes a notification banner; none of it is a
    // colored transcript event. Runtime-only rows disappear on reload.
    const retryCtx = await browser.newContext();
    const retryPage = await retryCtx.newPage();
    const retryErrors = [];
    retryPage.on('pageerror', (e) => retryErrors.push(e.message));
    await retryPage.goto(url);
    await retryPage.waitForSelector('#input', { timeout: 15000 });
    await retryPage.fill('#input', '/retry');
    await retryPage.click('#send');
    await retryPage.waitForFunction(
      () => !document.getElementById('composer').classList.contains('busy'), null, { timeout: 15000 },
    ).catch(() => {});
    await retryPage.waitForTimeout(350);
    const retryRows = () => retryPage.evaluate(() => ({
      tools: [...document.querySelectorAll('.turn-activity .ta-body .tool')].map((el) => ({
        name: (el.querySelector('.name')?.textContent || '').trim(),
        state: (el.querySelector('.tool-state')?.textContent || '').trim(),
        detail: (el.querySelector('.detail')?.textContent || '').trim(),
      })),
      events: document.querySelectorAll('.msg.event').length,
      notices: [...document.querySelectorAll('.msg.notification')].map((n) => ({
        level: n.classList.contains('error') ? 'error' : n.classList.contains('warning') ? 'warning' : 'info',
        text: (n.querySelector('.notification-text')?.textContent || '').trim(),
      })),
      answer: (document.querySelector('.msg.assistant .md')?.textContent || '').trim(),
      footers: document.querySelectorAll('.turn-footer').length,
    }));
    const retryLive = await retryRows();
    const retryFail = retryLive.tools.find((t) => /Thử lại 1 thất bại|Retry 1 failed/i.test(t.name));
    const retryOk = retryLive.tools.find((t) => /Thử lại 2 thành công|Retry 2 recovered/i.test(t.name));
    const fallbackApplied = retryLive.tools.find((t) => /chuyển dự phòng|Fallback applied/i.test(t.name));
    const fallbackOk = retryLive.tools.find((t) => /Dự phòng thành công|Fallback succeeded/i.test(t.name));
    check('retry success/failure and fallback runtime events become live activity status rows',
      retryLive.events === 0
        && retryLive.notices.length === 1
        && retryLive.notices[0].level === 'warning'
        && retryLive.notices[0].text === 'Provider rate limited; retrying.'
        && retryLive.tools.length === 4
        && !!retryFail
        && /lỗi|failed/i.test(retryFail.state)
        && retryFail.detail.includes('still rate limited')
        && !!retryOk
        && /xong|done/i.test(retryOk.state)
        && /Đã thử lại thành công|Retry recovered/i.test(retryOk.detail)
        && !!fallbackApplied
        && fallbackApplied.detail.includes('provider/primary → provider/backup')
        && !!fallbackOk
        && fallbackOk.detail.includes('provider/backup')
        && /Recovered answer/.test(retryLive.answer)
        && retryLive.footers === 1,
      JSON.stringify(retryLive));
    await retryPage.reload();
    await retryPage.waitForSelector('.msg.assistant .md', { timeout: 15000 });
    await retryPage.waitForSelector('.turn-footer', { timeout: 15000 });
    await retryPage.waitForTimeout(300);
    const retryReload = await retryRows();
    check('runtime-only retry rows and notice stay out of replayed history',
      retryReload.events === 0 && retryReload.tools.length === 0 && retryReload.notices.length === 0
        && /Recovered answer/.test(retryReload.answer) && retryReload.footers === 1,
      JSON.stringify(retryReload));
    check('no page errors in the retry runtime pass', retryErrors.length === 0, retryErrors.join('; '));
    await retryCtx.close();

    // OMP persists /skill prompts as a custom_message with attribution user, not
    // as a user row. Live shows the optimistic bubble and ignores the injected
    // skill body; reload rebuilds the same `/skill:name args` bubble.
    const skillCtx = await browser.newContext();
    const skillPage = await skillCtx.newPage();
    const skillErrors = [];
    skillPage.on('pageerror', (e) => skillErrors.push(e.message));
    await skillPage.goto(url);
    await skillPage.waitForSelector('#input', { timeout: 15000 });
    await skillPage.fill('#input', '/skill:demo hello world');
    await skillPage.click('#send');
    await skillPage.waitForFunction(
      () => !document.getElementById('composer').classList.contains('busy'), null, { timeout: 15000 },
    ).catch(() => {});
    await skillPage.waitForTimeout(350);
    const skillView = () => skillPage.evaluate(() => ({
      users: [...document.querySelectorAll('.msg.user .bubble-text')].map((el) => (el.textContent || '').trim()),
      tools: document.querySelectorAll('.turn-activity .ta-body .tool').length,
      events: document.querySelectorAll('.msg.event').length,
      notices: document.querySelectorAll('.msg.notification').length,
      answer: (document.querySelector('.msg.assistant .md')?.textContent || '').trim(),
      footers: document.querySelectorAll('.turn-footer').length,
      transcript: document.getElementById('transcript')?.textContent || '',
    }));
    const skillLive = await skillView();
    check('a live /skill prompt shows one user bubble and never a tool row for the skill body',
      JSON.stringify(skillLive.users) === JSON.stringify(['/skill:demo hello world'])
        && skillLive.tools === 0 && skillLive.events === 0 && skillLive.notices === 0
        && /Skill applied/.test(skillLive.answer)
        && skillLive.footers === 1
        && !/IMPORTANT|Demo skill/.test(skillLive.transcript),
      JSON.stringify(skillLive));
    await skillPage.reload();
    await skillPage.waitForSelector('.msg.assistant .md', { timeout: 15000 });
    await skillPage.waitForSelector('.turn-footer', { timeout: 15000 });
    await skillPage.waitForTimeout(300);
    const skillReload = await skillView();
    check('history rebuilds /skill prompt as the same user bubble instead of a tool row',
      JSON.stringify(skillReload.users) === JSON.stringify(['/skill:demo hello world'])
        && skillReload.tools === 0 && skillReload.events === 0 && skillReload.notices === 0
        && /Skill applied/.test(skillReload.answer)
        && skillReload.footers === 1
        && !/IMPORTANT|Demo skill/.test(skillReload.transcript),
      JSON.stringify(skillReload));
    check('no page errors in the skill prompt pass', skillErrors.length === 0, skillErrors.join('; '));
    await skillCtx.close();

    // Paseo-style Worked-for footer: a text-only turn's live clock becomes one
    // footer after completion; reload keeps the same duration, ending clock time
    // and state. Failed/aborted turns keep the red state live and after reload.
    const timeCtx = await browser.newContext();
    const timePage = await timeCtx.newPage();
    const timeErrors = [];
    timePage.on('pageerror', (e) => timeErrors.push(e.message));
    await timePage.goto(url);
    await timePage.waitForSelector('#input', { timeout: 15000 });
    await timePage.fill('#input', '/timing');
    await timePage.click('#send');
    await timePage.waitForSelector('.turn-status.live .ts-time', { timeout: 5000 }).catch(() => {});
    await timePage.waitForTimeout(400);
    const runningClock = await timePage.evaluate(() => {
      const el = document.querySelector('.turn-activity .turn-status.live .ts-time');
      return el ? { text: (el.textContent || '').trim() } : null;
    });
    check('a text-only running turn shows a live work clock',
      !!runningClock && /Working for|Đang làm việc/i.test(runningClock.text),
      JSON.stringify(runningClock));
    await timePage.waitForFunction(
      () => !document.getElementById('composer').classList.contains('busy'), null, { timeout: 10000 },
    ).catch(() => {});
    await timePage.waitForTimeout(250);
    const footerView = () => timePage.evaluate(() => {
      const f = [...document.querySelectorAll('.turn-footer')].pop();
      if (!f) return null;
      const btn = f.querySelector('button.tf-label');
      return {
        cls: f.className,
        elapsedMs: Number(f.dataset.elapsedMs) || 0,
        label: (f.querySelector('.ts-time')?.textContent || '').trim(),
        ended: (f.querySelector('.tf-ended')?.textContent || '').trim(),
        button: !!btn,
        aria: btn?.getAttribute('aria-label') || '',
        events: document.querySelectorAll('.msg.event').length,
        cards: document.querySelectorAll('.turn-activity').length,
      };
    });
    const liveFooter = await footerView();
    check('a finished text-only turn ends with one Worked-for footer and no empty card',
      !!liveFooter
        && liveFooter.cls.includes('done') && !liveFooter.cls.includes('failed') && !liveFooter.cls.includes('aborted')
        && liveFooter.elapsedMs >= 1000 && liveFooter.elapsedMs < 5000
        && /(?:^|\s)\d+(?:s|m(?:\s+\d+s)?)$/.test(liveFooter.label)
        && /Đã làm việc|Worked for/i.test(liveFooter.label)
        && liveFooter.button
        && /Kết thúc lúc|Ended at/i.test(liveFooter.ended)
        && /Kết thúc lúc|Ended at/i.test(liveFooter.aria)
        && liveFooter.events === 0 && liveFooter.cards === 0,
      JSON.stringify(liveFooter));
    if (liveFooter) {
      const footerEl = timePage.locator('.turn-footer').last();
      await footerEl.hover();
      const hoverView = await timePage.evaluate(() => {
        const f = [...document.querySelectorAll('.turn-footer')].pop();
        return {
          time: getComputedStyle(f.querySelector('.ts-time')).display,
          ended: getComputedStyle(f.querySelector('.tf-ended')).display,
        };
      });
      check('hovering the footer swaps Worked-for for the ending clock time',
        hoverView.time === 'none' && hoverView.ended !== 'none', JSON.stringify(hoverView));
      await timePage.mouse.move(0, 0);
      await footerEl.locator('button.tf-label').click();
      const tapped = await timePage.evaluate(() => {
        const f = [...document.querySelectorAll('.turn-footer')].pop();
        return {
          shown: f.classList.contains('show-ended'),
          ended: getComputedStyle(f.querySelector('.tf-ended')).display,
        };
      });
      check('tapping the footer reveals the ending clock time',
        tapped.shown && tapped.ended !== 'none', JSON.stringify(tapped));
      await footerEl.locator('button.tf-label').click();
    }
    await timePage.reload();
    await timePage.waitForSelector('.msg.assistant .md', { timeout: 15000 });
    await timePage.waitForTimeout(350);
    const reloadFooter = await footerView();
    check('reload keeps the text-only turn footer duration, timestamp and state',
      !!reloadFooter && !!liveFooter
        && reloadFooter.label === liveFooter.label
        && Math.abs(reloadFooter.elapsedMs - liveFooter.elapsedMs) <= 500
        && reloadFooter.ended === liveFooter.ended
        && reloadFooter.button,
      JSON.stringify({ liveFooter, reloadFooter }));

    for (const [cmd, stateCls, pattern] of [
      ['/errorload', 'failed', /Lỗi sau|Error after/i],
      ['/abortload', 'aborted', /Dừng sau|Stopped after/i],
    ]) {
      await timePage.fill('#input', cmd);
      await timePage.click('#send');
      await timePage.waitForFunction(
        () => !document.getElementById('composer').classList.contains('busy'), null, { timeout: 10000 },
      ).catch(() => {});
      await timePage.waitForTimeout(250);
      const liveState = await footerView();
      check(`${cmd} ends live with a red ${stateCls} footer`,
        !!liveState && liveState.cls.includes('done') && liveState.cls.includes(stateCls) && pattern.test(liveState.label),
        JSON.stringify(liveState));
      await timePage.reload();
      await timePage.waitForSelector('.msg.assistant .md', { timeout: 15000 });
      await timePage.waitForSelector(`.turn-footer.${stateCls}`, { timeout: 20000 });
      await timePage.waitForTimeout(300);
      const reloadedState = await footerView();
      check(`${cmd} keeps the ${stateCls} footer and label after reload`,
        !!reloadedState && !!liveState
          && reloadedState.cls.includes('done') && reloadedState.cls.includes(stateCls)
          && reloadedState.label === liveState.label
          && reloadedState.elapsedMs > 0,
        JSON.stringify({ liveState, reloadedState }));
    }
    check('no page errors in the Worked-for timing/failure pass', timeErrors.length === 0, timeErrors.join('; '));
    await timeCtx.close();

    // A finished plan must show every task completed live and after reload;
    // "still at the middle step" when the agent has finished is a regression.
    const planCtx = await browser.newContext();
    const planPage = await planCtx.newPage();
    await planPage.goto(url);
    await planPage.waitForSelector('#input', { timeout: 15000 });
    await planPage.fill('#input', '/plancomplete');
    await planPage.click('#send');
    await planPage.waitForFunction(() => !document.getElementById('composer').classList.contains('busy'), null, { timeout: 15000 }).catch(() => {});
    await planPage.waitForTimeout(500);
    const planSnapshot = () => planPage.evaluate(() => {
      const card = [...document.querySelectorAll('.plan-card')].pop();
      return {
        label: card?.querySelector('summary')?.textContent || '',
        done: card ? card.querySelectorAll('.plan-task.done').length : 0,
        active: card ? card.querySelectorAll('.plan-task.active').length : 0,
        total: card ? card.querySelectorAll('.plan-task').length : 0,
      };
    });
    const completeLive = await planSnapshot();
    check('a finished plan shows all tasks complete live',
      completeLive.done === 4 && completeLive.active === 0 && completeLive.total === 4 && /4\/4/.test(completeLive.label),
      JSON.stringify(completeLive));
    await planPage.reload();
    await planPage.waitForSelector('.msg.user', { timeout: 15000 });
    await planPage.waitForFunction(() => document.querySelectorAll('.plan-card').length > 0, null, { timeout: 15000 }).catch(() => {});
    await planPage.waitForTimeout(400);
    const completeReload = await planSnapshot();
    check('a finished plan stays all-complete after reload',
      JSON.stringify(completeReload) === JSON.stringify(completeLive),
      JSON.stringify({ completeLive, completeReload }));
    await planCtx.close();

    // Goal lifecycle on reload: the engine's RPC resume pauses an active goal
    // transiently; the bridge must restore it without flashing paused/set, the
    // goal card must fold like a long message, and it must sit after the plan
    // of the previous turn (live and replayed).
    const grPrompt = `goal layout source ${process.pid}`;
    const grId = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
    const grFile = path.join(SESSION_DIR, `2026-12-29T00-00-10-000Z_${grId}.jsonl`);
    const grObjective = Array.from({ length: 14 }, (_, i) => `Goal line ${i + 1}: keep this objective long enough to need folding in the card and dialog.`).join('\n');
    const grGoal = { id: 'g1', objective: grObjective, status: 'active', tokensUsed: 42, tokenBudget: 5000, timeUsedSeconds: 12 };
    fs.mkdirSync(SESSION_DIR, { recursive: true });
    const grRows = [
      { type: 'session', version: 3, id: grId, timestamp: '2026-12-29T00:00:00.000Z', cwd: PROJECT_DIR },
      { type: 'message', timestamp: '2026-12-29T00:00:01.000Z', message: { role: 'user', content: [{ type: 'text', text: grPrompt }] } },
      { type: 'message', timestamp: '2026-12-29T00:00:02.000Z', message: { role: 'assistant', content: [{ type: 'toolCall', id: 'gt1', name: 'todo', arguments: { op: 'init' } }] } },
      { type: 'message', timestamp: '2026-12-29T00:00:03.000Z', message: { role: 'toolResult', toolCallId: 'gt1', content: [{ type: 'text', text: 'Overall: 1/2 done.\nActive phase 1/1 "P1" (1/2).\n  P1:\n    - [X] First step\n    - [ ] Second step\n' }] } },
      { type: 'message', timestamp: '2026-12-29T00:00:04.000Z', message: { role: 'assistant', content: [{ type: 'text', text: 'Previous turn finished.' }] } },
      { type: 'mode_change', timestamp: '2026-12-29T00:00:05.000Z', mode: 'goal', data: { goal: grGoal } },
    ];
    fs.writeFileSync(grFile, grRows.map((r) => JSON.stringify(r)).join('\n') + '\n');
    fs.writeFileSync(`${grFile}.goal`, JSON.stringify({ enabled: true, mode: 'active', goal: grGoal }));
    const grCtx = await browser.newContext();
    const grPage = await grCtx.newPage();
    const grErrors = [];
    grPage.on('pageerror', (e) => grErrors.push(e.message));
    await grPage.goto(url);
    await grPage.waitForSelector('#input', { timeout: 15000 });
    const grRow = grPage.locator('.session', { hasText: grPrompt }).first();
    await grRow.waitFor({ timeout: 15000 });
    await grRow.click();
    await grPage.waitForSelector('.msg.goal', { timeout: 15000 });
    await grPage.waitForFunction(
      () => !document.getElementById('goalBar')?.classList.contains('hidden')
        && /Đang chạy/.test(document.getElementById('goalMeta')?.textContent || ''),
      null,
      { timeout: 10000 },
    ).catch(() => {});
    await grPage.waitForTimeout(400);
    const grSnapshot = () => grPage.evaluate(() => {
      const plans = [...document.querySelectorAll('.plan-card')];
      const goals = [...document.querySelectorAll('.msg.goal')];
      const goal = goals[0];
      const toggle = goal?.querySelector('.goal-fold-toggle');
      const text = goal?.querySelector('.goal-msg-text');
      const modalObjective = document.querySelector('.goal-modal-objective');
      return {
        goals: goals.length,
        classes: goals.map((g) => g.className),
        bar: document.getElementById('goalBar')?.classList.contains('hidden') ? '' : document.getElementById('goalMeta')?.textContent || '',
        barTitle: document.getElementById('goalObjective')?.title || '',
        planBeforeGoal: !!(goal && plans.some((p) => p.compareDocumentPosition(goal) & Node.DOCUMENT_POSITION_FOLLOWING)),
        foldable: !!toggle && !toggle.hidden,
        collapsed: goal?.classList.contains('goal-collapsed') === true,
        expanded: toggle?.getAttribute('aria-expanded') || '',
        textHeight: Math.round(text?.getBoundingClientRect().height || 0),
        modalOverflow: modalObjective ? getComputedStyle(modalObjective).overflowY : '',
        modalMax: modalObjective ? getComputedStyle(modalObjective).maxHeight : '',
      };
    });
    const grLive = await grSnapshot();
    check('reloading an active goal keeps the bar active without a paused flash',
      grLive.goals === 1
        && grLive.classes[0].split(' ').includes('goal-set')
        && !/goal-(paused|resumed)/.test(grLive.classes[0])
        && /Đang chạy/.test(grLive.bar) && !/Tạm dừng/.test(grLive.bar)
        && grLive.barTitle === grObjective,
      JSON.stringify({ ...grLive, barTitle: grLive.barTitle.length, wantTitle: grObjective.length }));
    check('a historical goal card sits after the previous turn plan',
      grLive.planBeforeGoal, JSON.stringify(grLive));
    check('a long goal objective folds, and expands on demand',
      grLive.foldable && grLive.collapsed && grLive.expanded === 'false' && grLive.textHeight <= 120,
      JSON.stringify(grLive));
    await grPage.click('.msg.goal .goal-fold-toggle');
    await grPage.waitForTimeout(250);
    const grExpanded = await grSnapshot();
    check('expanding a folded goal shows the whole objective',
      !grExpanded.collapsed && grExpanded.expanded === 'true' && grExpanded.textHeight > grLive.textHeight,
      JSON.stringify({ before: grLive.textHeight, after: grExpanded.textHeight }));
    await grPage.evaluate(() => document.getElementById('goalManage')?.click());
    await grPage.waitForSelector('#goalDrop', { timeout: 5000 }).catch(() => {});
    const grModal = await grSnapshot();
    check('a long goal objective scrolls inside the goal dialog',
      grModal.modalOverflow === 'auto' && grModal.modalMax !== 'none', JSON.stringify(grModal));
    await grPage.keyboard.press('Escape');
    await grPage.reload();
    await grPage.waitForSelector('.msg.goal', { timeout: 15000 });
    await grPage.waitForFunction(
      () => !document.getElementById('goalBar')?.classList.contains('hidden')
        && /Đang chạy/.test(document.getElementById('goalMeta')?.textContent || ''),
      null,
      { timeout: 10000 },
    ).catch(() => {});
    await grPage.waitForTimeout(450);
    const grReload = await grSnapshot();
    check('refresh keeps one active goal card and the plan order without pause/resume noise',
      grReload.goals === 1
        && grReload.classes[0].split(' ').includes('goal-set')
        && !/goal-(paused|resumed)/.test(grReload.classes[0])
        && /Đang chạy/.test(grReload.bar)
        && grReload.planBeforeGoal
        && grReload.foldable && grReload.collapsed && grReload.expanded === 'false',
      JSON.stringify(grReload));
    await grPage.setViewportSize({ width: 390, height: 844 });
    await grPage.waitForTimeout(350);
    const grMobile = await grPage.evaluate(() => {
      const r = (sel) => document.querySelector(sel)?.getBoundingClientRect();
      const bar = r('#goalBar'), obj = r('#goalObjective'), meta = r('#goalMeta');
      const actions = r('.goal-actions'), composer = r('.composer');
      return {
        overflow: document.documentElement.scrollWidth <= innerWidth + 1,
        barInside: !!bar && bar.left >= 0 && bar.right <= innerWidth + 1,
        objectiveWidth: Math.round(obj?.width || 0),
        metaInside: !!bar && !!meta && meta.right <= bar.right + 1,
        actionsInside: !!bar && !!actions && actions.right <= bar.right + 1,
        barAboveComposer: !!bar && !!composer && bar.bottom <= composer.top + 1,
      };
    });
    check('the goal bar keeps objective, meta and actions readable on a phone',
      grMobile.overflow && grMobile.barInside && grMobile.objectiveWidth >= 80
        && grMobile.metaInside && grMobile.actionsInside && grMobile.barAboveComposer,
      JSON.stringify(grMobile));
    check('no page errors in the goal reload pass', grErrors.length === 0, grErrors.join('; '));
    await grCtx.close();

    // Narrow viewport: no horizontal overflow, the rail opens as a drawer and
    // the composer controls stay inside the screen with the hint truncated.
    const mobileCtx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
    const mobilePage = await mobileCtx.newPage();
    const mobileErrors = [];
    mobilePage.on('pageerror', (e) => mobileErrors.push(e.message));
    await mobilePage.goto(url);
    await mobilePage.waitForSelector('#starters .starter', { timeout: 15000 });
    await mobilePage.waitForTimeout(300);
    const mobileLayout = await mobilePage.evaluate(() => {
      const r = (sel) => document.querySelector(sel)?.getBoundingClientRect();
      const composer = r('.composer'), send = r('#send'), plus = r('#plusBtn'), hint = r('.hint');
      return {
        stylesheet: getComputedStyle(document.getElementById('rail')).position === 'fixed',
        overflow: document.documentElement.scrollWidth <= innerWidth + 1,
        composerInside: !!composer && composer.left >= 0 && composer.right <= innerWidth + 1,
        sendInside: !!send && send.right <= innerWidth + 1 && send.height >= 32,
        plusInside: !!plus && plus.left >= 0 && plus.height >= 32,
        hintInside: !!hint && hint.right <= innerWidth + 1,
      };
    });
    check('the mobile chat fits without horizontal overflow',
      mobileLayout.stylesheet && mobileLayout.overflow && mobileLayout.composerInside && mobileLayout.sendInside
        && mobileLayout.plusInside && mobileLayout.hintInside,
      JSON.stringify(mobileLayout));
    await mobilePage.click('#mobileRail');
    await mobilePage.waitForTimeout(300);
    const mobileRail = await mobilePage.evaluate(() => {
      const rail = document.getElementById('rail').getBoundingClientRect();
      return {
        open: rail.left >= -1 && rail.width <= innerWidth && rail.right <= innerWidth + 1,
        scrim: !document.getElementById('railScrim').classList.contains('hidden'),
        expanded: document.getElementById('mobileRail').getAttribute('aria-expanded'),
      };
    });
    check('the mobile rail opens as a drawer inside the viewport',
      mobileRail.open && mobileRail.scrim && mobileRail.expanded === 'true', JSON.stringify(mobileRail));
    await mobilePage.keyboard.press('Escape');
    await mobilePage.waitForTimeout(250);
    const railClosed = await mobilePage.evaluate(() => ({
      open: document.getElementById('app').classList.contains('mobile-rail-open'),
      scrim: document.getElementById('railScrim').classList.contains('hidden'),
    }));
    check('Escape closes the mobile rail drawer', !railClosed.open && railClosed.scrim, JSON.stringify(railClosed));
    await mobilePage.click('#mobilePanel');
    await mobilePage.waitForTimeout(300);
    const mobilePanel = await mobilePage.evaluate(() => {
      const panel = document.getElementById('activity');
      const r = panel.getBoundingClientRect();
      return {
        visible: getComputedStyle(panel).display !== 'none',
        inside: r.left >= 0 && r.width <= innerWidth && r.right <= innerWidth + 1,
        scrim: !document.getElementById('panelScrim').classList.contains('hidden'),
        expanded: document.getElementById('mobilePanel').getAttribute('aria-expanded'),
        tabs: document.querySelectorAll('#sideTabs .side-tab').length,
        closeVisible: getComputedStyle(document.getElementById('sidePanelClose')).display !== 'none',
      };
    });
    check('the mobile side panel opens as a drawer with all tabs and a close button',
      mobilePanel.visible && mobilePanel.inside && mobilePanel.scrim && mobilePanel.expanded === 'true'
        && mobilePanel.tabs === 4 && mobilePanel.closeVisible,
      JSON.stringify(mobilePanel));
    await mobilePage.click('#sidePanelClose');
    await mobilePage.waitForTimeout(200);
    const panelClosedByX = await mobilePage.evaluate(() => !document.getElementById('app').classList.contains('mobile-panel-open'));
    check('the close button closes the mobile side panel', panelClosedByX);
    await mobilePage.click('#mobilePanel');
    await mobilePage.waitForTimeout(200);
    await mobilePage.keyboard.press('Escape');
    await mobilePage.waitForTimeout(250);
    const panelClosed = await mobilePage.evaluate(() => ({
      open: document.getElementById('app').classList.contains('mobile-panel-open'),
      scrim: document.getElementById('panelScrim').classList.contains('hidden'),
    }));
    check('Escape closes the mobile side panel drawer', !panelClosed.open && panelClosed.scrim, JSON.stringify(panelClosed));
    await mobilePage.click('#moreBtn');
    await mobilePage.waitForSelector('.menu', { timeout: 4000 });
    await mobilePage.locator('.menu-item', { hasText: /Cài đặt|Settings/i }).first().click();
    await mobilePage.waitForSelector('#settingsPage:not(.hidden)', { timeout: 5000 });
    await mobilePage.waitForTimeout(250);
    const mobileSettings = await mobilePage.evaluate(() => {
      const tabs = [...document.querySelectorAll('[data-settings-tab]')].map((el) => {
        const r = el.getBoundingClientRect();
        return { id: el.dataset.settingsTab, width: Math.round(r.width), left: Math.round(r.left), right: Math.round(r.right) };
      });
      return { tabs, firstThreeInView: tabs.slice(0, 3).every((t) => t.left >= 0 && t.right <= innerWidth + 1), compact: tabs.every((t) => t.width < 170) };
    });
    check('mobile settings tabs stay compact and scrollable',
      mobileSettings.tabs.length === 7 && mobileSettings.compact && mobileSettings.firstThreeInView,
      JSON.stringify(mobileSettings));
    check('no page errors on mobile', mobileErrors.length === 0, mobileErrors.join('; '));
    await mobileCtx.close();

    // A goal-first chat (no user prompt until after completion) gets its rail
    // title from the goal objective immediately, and click/reload keep the same
    // title instead of showing Untitled then switching to a later message.
    const titleCtx = await browser.newContext();
    const titlePage = await titleCtx.newPage();
    const titleObjective = 'Goal title stays consistent';
    const goalSession = path.join(SESSION_DIR, '2026-12-29T00-00-00-000Z_aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa.jsonl');
    const titleRows = [
      { type: 'session', id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', cwd: PROJECT_DIR, timestamp: '2026-12-29T00:00:00.000Z' },
      { type: 'title', title: '' },
      { type: 'mode_change', mode: 'goal', timestamp: '2026-12-29T00:00:01.000Z', data: { goal: { objective: titleObjective, status: 'active' } } },
      { type: 'message', message: { role: 'assistant', content: [] } },
    ];
    for (let i = 0; i < 450; i += 1) titleRows.push({ type: 'custom', customType: 'session_activation', timestamp: '2026-12-29T00:00:02.000Z' });
    titleRows.push({ type: 'message', timestamp: '2026-12-29T00:10:00.000Z', message: { role: 'user', content: [{ type: 'text', text: 'post-goal message should not rename' }] } });
    titleRows.push({ type: 'message', timestamp: '2026-12-29T00:10:01.000Z', message: { role: 'assistant', content: [{ type: 'text', text: 'continued after goal' }] } });
    fs.mkdirSync(SESSION_DIR, { recursive: true });
    fs.writeFileSync(goalSession, titleRows.map((r) => JSON.stringify(r)).join('\n') + '\n');
    await titlePage.goto(url);
    await titlePage.waitForSelector('.session', { timeout: 15000 });
    const railTitle = await titlePage.evaluate((want) => {
      const row = [...document.querySelectorAll('.session')].find((r) => (r.querySelector('.session-title')?.textContent || '').includes(want));
      return row ? row.querySelector('.session-title')?.textContent || '' : '';
    }, titleObjective);
    check('a goal-first chat is named fast from the goal objective', railTitle === titleObjective, JSON.stringify({ railTitle }));
    await titlePage.locator('.session', { hasText: titleObjective }).first().click();
    await titlePage.waitForSelector('.msg.goal', { timeout: 15000 });
    const clickedTitle = await titlePage.evaluate(() => ({
      active: document.querySelector('#sessionList .session.active .session-title')?.textContent || '',
      goal: document.querySelector('.msg.goal .goal-msg-text')?.textContent || '',
    }));
    check('clicking a goal-first chat keeps the same title',
      clickedTitle.active === titleObjective && clickedTitle.goal === titleObjective, JSON.stringify(clickedTitle));
    await titlePage.reload();
    await titlePage.waitForSelector('.msg.goal', { timeout: 20000 });
    // The rail redraws in its own animation frame after history lands; wait for
    // the active row to paint instead of sampling before that frame.
    const reloadedTitle = await titlePage.waitForFunction(
      (want) => document.querySelector('#sessionList .session.active .session-title')?.textContent === want,
      titleObjective,
      { timeout: 15000 },
    ).then(() => titleObjective).catch(() => titlePage.evaluate(() => document.querySelector('#sessionList .session.active .session-title')?.textContent || ''));
    check('reloading keeps the goal-first title identical', reloadedTitle === titleObjective, JSON.stringify({ reloadedTitle }));
    await titleCtx.close();
    fs.rmSync(goalSession, { force: true });

    // Conversation outline: thin turn ticks on the chat's left edge, prompt +
    // reply preview on hover/focus, click-to-jump, active tick from reading
    // position, capped 24-tick rail + scrubbable virtualized list past 24 turns.
    const writeOutlineFixture = (name, turns, baseMs) => {
      const tag = `OUTLINE ${name.toUpperCase()}`;
      const rows = [{
        type: 'session', version: 3, id: `outline-${name}`,
        timestamp: new Date(baseMs).toISOString(), cwd: PROJECT_DIR,
      }];
      for (let i = 1; i <= turns; i += 1) {
        const num = String(i).padStart(3, '0');
        const t = baseMs + i * 5000;
        const prompt = `${tag} #${num}: discuss turn ${i} in detail`;
        const reply = `Reply ${tag} #${num}: answer for turn ${i} with a moderately long explanation that reliably wraps across multiple lines in the transcript.`;
        rows.push({
          type: 'message', timestamp: new Date(t).toISOString(),
          message: { role: 'user', content: [{ type: 'text', text: prompt }] },
        });
        rows.push({
          type: 'message', timestamp: new Date(t + 1000).toISOString(),
          message: { role: 'assistant', content: [{ type: 'text', text: reply }] },
        });
      }
      const file = path.join(SESSION_DIR, `${new Date(baseMs).toISOString().replace(/[:.]/g, '-')}_outline-${name}.jsonl`);
      fs.mkdirSync(SESSION_DIR, { recursive: true });
      fs.writeFileSync(file, rows.map((r) => JSON.stringify(r)).join('\n') + '\n');
    };
    writeOutlineFixture('short', 12, Date.now() - 900000);
    writeOutlineFixture('long', 60, Date.now() - 600000);

    const outlineCtx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const outlinePage = await outlineCtx.newPage();
    const outlineErrors = [];
    outlinePage.on('pageerror', (e) => outlineErrors.push(e.message));
    outlinePage.on('console', (m) => { if (m.type() === 'error') outlineErrors.push(`console: ${m.text()}`); });
    await outlinePage.goto(url);
    await outlinePage.waitForSelector('.session', { timeout: 15000 });
    const openOutlineSession = async (prefix, users) => {
      const row = outlinePage.locator('.session', { hasText: prefix }).first();
      await row.waitFor({ state: 'visible', timeout: 10000 });
      await row.locator('.session-main').click();
      await outlinePage.waitForFunction(({ n, label }) => {
        const msgs = [...document.querySelectorAll('.msg.user')];
        return msgs.length >= n && msgs.some((m) => m.textContent.includes(label));
      }, { n: users, label: prefix }, { timeout: 15000 });
      await outlinePage.waitForSelector('#chatOutlineRoot:not(.hidden)', { timeout: 5000 });
      await outlinePage.waitForTimeout(700);
    };

    await openOutlineSession('OUTLINE SHORT #001', 12);
    const shortOutline = await outlinePage.evaluate(() => ({
      hidden: document.getElementById('chatOutlineRoot').classList.contains('hidden'),
      activeWrap: document.getElementById('transcriptWrap').classList.contains('outline-active'),
      ticks: [...document.querySelectorAll('.outline-tick')].map((b) => ({
        label: b.getAttribute('aria-label'), active: b.classList.contains('is-active'),
        current: b.getAttribute('aria-current'),
      })),
      capped: document.getElementById('chatOutline').classList.contains('is-capped'),
      listHidden: document.getElementById('outlineList').classList.contains('hidden'),
      previewHidden: document.getElementById('outlinePreview').classList.contains('hidden'),
      composerPad: parseFloat(getComputedStyle(document.getElementById('composerWrap')).paddingLeft),
    }));
    check('short chat shows one tick per turn with an aligned composer gutter',
      !shortOutline.hidden && shortOutline.activeWrap && shortOutline.ticks.length === 12
        && !shortOutline.capped && shortOutline.ticks[1].label.includes('OUTLINE SHORT #002')
        && shortOutline.listHidden && shortOutline.previewHidden && Math.abs(shortOutline.composerPad - 64) <= 1,
      JSON.stringify(shortOutline));

    const tickBox = async (page, index) => await page.locator('.outline-tick').nth(index).boundingBox();
    const crossPoint = await outlinePage.evaluate(() => {
      const wr = document.getElementById('transcriptWrap').getBoundingClientRect();
      return { x: wr.right - 60, y: wr.top + 100 };
    });
    await outlinePage.mouse.move(crossPoint.x, crossPoint.y);
    await outlinePage.mouse.wheel(0, -5000);
    await outlinePage.waitForTimeout(300);
    const topActive = await outlinePage.evaluate(() => ({
      active: [...document.querySelectorAll('.outline-tick')].findIndex((b) => b.classList.contains('is-active')),
      current: document.querySelector('.outline-tick')?.getAttribute('aria-current'),
      scrollTop: Math.round(document.getElementById('transcript').scrollTop),
    }));
    check('scrolling to the top selects the first outline tick',
      topActive.active === 0 && topActive.current === 'true' && topActive.scrollTop <= 2, JSON.stringify(topActive));

    const readingDelta = await outlinePage.evaluate(() => {
      const tr = document.getElementById('transcript');
      const user = document.querySelectorAll('.msg.user')[3];
      const desired = tr.scrollTop + user.getBoundingClientRect().top - tr.getBoundingClientRect().top - 16;
      return Math.max(0, desired - tr.scrollTop);
    });
    await outlinePage.mouse.wheel(0, readingDelta);
    await outlinePage.waitForTimeout(300);
    const readingActive = await outlinePage.evaluate(() => ({
      active: [...document.querySelectorAll('.outline-tick')].findIndex((b) => b.classList.contains('is-active')),
      scrollTop: Math.round(document.getElementById('transcript').scrollTop),
    }));
    check('reading position moves the active outline tick', readingActive.active === 3 && readingActive.scrollTop > 20, JSON.stringify({ readingDelta, readingActive }));
    const tick1 = await tickBox(outlinePage, 1);
    await outlinePage.mouse.move(tick1.x + 12, tick1.y + tick1.height / 2);
    await outlinePage.waitForTimeout(60);
    const earlyPreviewHidden = await outlinePage.evaluate(() => document.getElementById('outlinePreview').classList.contains('hidden'));
    await outlinePage.waitForTimeout(280);
    const preview = await outlinePage.evaluate(() => {
      const card = document.getElementById('outlinePreview');
      const tick = document.querySelectorAll('.outline-tick')[1].getBoundingClientRect();
      const r = card.getBoundingClientRect();
      return {
        hidden: card.classList.contains('hidden'),
        prompt: card.querySelector('.outline-preview-prompt')?.textContent || '',
        reply: card.querySelector('.outline-preview-reply')?.textContent || '',
        empty: card.querySelector('.outline-preview-reply')?.classList.contains('is-empty'),
        rightOfRail: r.left >= tick.right - 1 && r.right <= innerWidth + 1,
        pillW: parseFloat(getComputedStyle(document.querySelectorAll('.outline-tick')[1].querySelector('.outline-pill')).width),
      };
    });
    check('hovering a tick previews its prompt and reply after intent delay',
      earlyPreviewHidden && !preview.hidden && preview.prompt.includes('OUTLINE SHORT #002')
        && preview.reply.includes('answer for turn 2') && preview.empty === false
        && preview.rightOfRail && preview.pillW >= 24,
      JSON.stringify({ earlyPreviewHidden, ...preview }));
    await outlinePage.mouse.move(crossPoint.x, crossPoint.y);
    await outlinePage.waitForTimeout(150);
    check('leaving the rail hides the preview',
      await outlinePage.evaluate(() => document.getElementById('outlinePreview').classList.contains('hidden')));

    await outlinePage.mouse.move(tick1.x + 12, tick1.y + tick1.height / 2);
    await outlinePage.waitForTimeout(280);
    await outlinePage.mouse.click(tick1.x + 12, tick1.y + tick1.height / 2);
    await outlinePage.waitForTimeout(500);
    const jumped = await outlinePage.evaluate(() => {
      const tr = document.getElementById('transcript');
      const visible = [...document.querySelectorAll('.msg.user')].map((el, i) => ({
        i, top: el.getBoundingClientRect().top - tr.getBoundingClientRect().top,
      })).filter((x) => x.top > -24 && x.top < 120);
      return {
        visible,
        previewHidden: document.getElementById('outlinePreview').classList.contains('hidden'),
        active: [...document.querySelectorAll('.outline-tick')].findIndex((b) => b.classList.contains('is-active')),
      };
    });
    check('clicking a short tick jumps to that turn and closes the preview',
      jumped.previewHidden && jumped.visible.some((x) => x.i === 1 && x.top >= 0 && x.top <= 80) && jumped.active === 1,
      JSON.stringify(jumped));

    await outlinePage.locator('.outline-tick').nth(2).focus();
    await outlinePage.waitForTimeout(150);
    const focusPreview = await outlinePage.evaluate(() => ({
      hidden: document.getElementById('outlinePreview').classList.contains('hidden'),
      prompt: document.querySelector('#outlinePreview .outline-preview-prompt')?.textContent || '',
    }));
    check('keyboard focus previews the tick', !focusPreview.hidden && focusPreview.prompt.includes('OUTLINE SHORT #003'), JSON.stringify(focusPreview));
    await outlinePage.keyboard.press('Escape');
    await outlinePage.waitForTimeout(120);
    check('Escape closes the outline preview',
      await outlinePage.evaluate(() => document.getElementById('outlinePreview').classList.contains('hidden')));

    await outlinePage.mouse.move(tick1.x + 12, tick1.y + tick1.height / 2);
    await outlinePage.waitForTimeout(280);
    await outlinePage.evaluate(() => window.dispatchEvent(new Event('blur')));
    await outlinePage.waitForTimeout(100);
    check('window blur dismisses the outline preview',
      await outlinePage.evaluate(() => document.getElementById('outlinePreview').classList.contains('hidden')));

    await outlinePage.keyboard.press('Alt+,');
    await outlinePage.waitForSelector('[data-settings-tab="appearance"]', { timeout: 4000 });
    await outlinePage.click('[data-settings-tab="appearance"]');
    await outlinePage.waitForSelector('#setShowOutline', { state: 'visible' });
    const outlinePrefDefault = await outlinePage.evaluate(() => document.getElementById('setShowOutline').checked);
    await outlinePage.click('#setShowOutline');
    await outlinePage.waitForTimeout(200);
    const prefOff = await outlinePage.evaluate(() => ({
      hidden: document.getElementById('chatOutlineRoot').classList.contains('hidden'),
      activeWrap: document.getElementById('transcriptWrap').classList.contains('outline-active'),
    }));
    await outlinePage.click('#setShowOutline');
    await outlinePage.waitForTimeout(200);
    const prefOn = await outlinePage.evaluate(() => ({
      hidden: document.getElementById('chatOutlineRoot').classList.contains('hidden'),
      ticks: document.querySelectorAll('.outline-tick').length,
    }));
    check('Appearance toggle controls the conversation outline',
      outlinePrefDefault && prefOff.hidden && !prefOff.activeWrap
        && !prefOn.hidden && prefOn.ticks === 12,
      JSON.stringify({ outlinePrefDefault, prefOff, prefOn }));
    await outlinePage.click('#settingsBack');
    await outlinePage.waitForTimeout(250);

    await outlinePage.setViewportSize({ width: 390, height: 844 });
    await outlinePage.waitForTimeout(450);
    const narrowOutline = await outlinePage.evaluate(() => {
      const root = document.getElementById('chatOutlineRoot');
      return {
        display: getComputedStyle(root).display,
        hidden: root.classList.contains('hidden'),
        activeWrap: document.getElementById('transcriptWrap').classList.contains('outline-active'),
        overflow: document.documentElement.scrollWidth <= innerWidth + 1,
      };
    });
    check('narrow screens hide the outline and drop its gutter',
      narrowOutline.display === 'none' && narrowOutline.hidden && !narrowOutline.activeWrap && narrowOutline.overflow,
      JSON.stringify(narrowOutline));
    await outlinePage.setViewportSize({ width: 1440, height: 900 });
    await outlinePage.waitForTimeout(500);
    check('widening the chat brings the outline back',
      await outlinePage.evaluate(() => !document.getElementById('chatOutlineRoot').classList.contains('hidden')
        && document.querySelectorAll('.outline-tick').length === 12));

    await openOutlineSession('OUTLINE LONG #001', 60);
    const longOutline = await outlinePage.evaluate(() => {
      const rail = document.getElementById('chatOutline').getBoundingClientRect();
      return {
        ticks: [...document.querySelectorAll('.outline-tick')].map((b) => b.getAttribute('aria-label')),
        capped: document.getElementById('chatOutline').classList.contains('is-capped'),
        railH: Math.round(rail.height),
      };
    });
    check('long chats cap the rail at 24 proportional ticks',
      longOutline.ticks.length === 24 && longOutline.capped && Math.abs(longOutline.railH - 192) <= 2
        && longOutline.ticks[5].includes('OUTLINE LONG #013'),
      JSON.stringify(longOutline));

    await outlinePage.mouse.move(crossPoint.x, crossPoint.y);
    const tick5 = await tickBox(outlinePage, 5);
    await outlinePage.mouse.move(tick5.x + 12, tick5.y + tick5.height / 2);
    await outlinePage.waitForTimeout(60);
    const earlyListHidden = await outlinePage.evaluate(() => document.getElementById('outlineList').classList.contains('hidden'));
    await outlinePage.mouse.move(crossPoint.x, crossPoint.y);
    await outlinePage.waitForTimeout(300);
    const crossHidden = await outlinePage.evaluate(() => document.getElementById('outlineList').classList.contains('hidden'));
    check('hover intent and horizontal crossing do not open the long outline list',
      earlyListHidden && crossHidden, JSON.stringify({ earlyListHidden, crossHidden }));

    await outlinePage.mouse.move(tick5.x + 12, tick5.y + tick5.height / 2);
    await outlinePage.waitForTimeout(280);
    const longList = await outlinePage.evaluate(() => {
      const list = document.getElementById('outlineList');
      const wrap = document.getElementById('transcriptWrap').getBoundingClientRect();
      const r = list.getBoundingClientRect();
      const rows = [...list.querySelectorAll('.outline-list-row')];
      return {
        hidden: list.classList.contains('hidden'),
        rect: { left: r.left, right: r.right, top: r.top, bottom: r.bottom },
        wrap: { left: wrap.left, right: wrap.right, top: wrap.top, bottom: wrap.bottom },
        rows: rows.length,
        scrollerTop: document.getElementById('outlineListScroll').scrollTop,
        prompts: rows.map((row) => row.querySelector('.outline-list-prompt')?.textContent || ''),
        replies: rows.map((row) => row.querySelector('.outline-list-reply')?.textContent || ''),
        inRange: rows.filter((row) => row.classList.contains('in-range')).map((row) => row.querySelector('.outline-list-prompt')?.textContent || ''),
        previewHidden: document.getElementById('outlinePreview').classList.contains('hidden'),
      };
    });
    check('hovering a capped tick opens a centered, virtualized outline list',
      !longList.hidden && longList.rows > 0 && longList.rows < 60 && longList.scrollerTop > 0
        && longList.rect.left >= longList.wrap.left && longList.rect.right <= longList.wrap.right
        && longList.rect.top >= longList.wrap.top && longList.rect.bottom <= longList.wrap.bottom
        && longList.inRange.some((p) => p.includes('OUTLINE LONG #013'))
        && longList.inRange.some((p) => p.includes('OUTLINE LONG #015'))
        && longList.replies.every((t) => /Reply OUTLINE LONG #?\d+/.test(t))
        && longList.previewHidden,
      JSON.stringify(longList));

    const listBox = await outlinePage.locator('#outlineList').boundingBox();
    await outlinePage.mouse.move(listBox.x + listBox.width / 2, listBox.y + listBox.height / 2);
    await outlinePage.waitForTimeout(200);
    const listBeforeWheel = await outlinePage.evaluate(() => ({
      top: document.getElementById('outlineListScroll').scrollTop,
      hidden: document.getElementById('outlineList').classList.contains('hidden'),
    }));
    await outlinePage.mouse.wheel(0, 600);
    await outlinePage.waitForTimeout(260);
    const listAfterWheel = await outlinePage.evaluate(() => ({
      top: document.getElementById('outlineListScroll').scrollTop,
      hidden: document.getElementById('outlineList').classList.contains('hidden'),
      rows: document.querySelectorAll('.outline-list-row').length,
    }));
    check('entering the list freezes scrubbing and wheel scrolls it',
      !listBeforeWheel.hidden && listAfterWheel.top > listBeforeWheel.top && !listAfterWheel.hidden
        && listAfterWheel.rows > 0 && listAfterWheel.rows < 60,
      JSON.stringify({ listBeforeWheel, listAfterWheel }));

    await outlinePage.mouse.move(crossPoint.x, crossPoint.y);
    await outlinePage.waitForTimeout(360);
    check('leaving the list closes it after the grace delay',
      await outlinePage.evaluate(() => document.getElementById('outlineList').classList.contains('hidden')));

    await outlinePage.mouse.move(tick5.x + 12, tick5.y + tick5.height / 2);
    await outlinePage.waitForTimeout(280);
    await outlinePage.mouse.click(tick5.x + 12, tick5.y + tick5.height / 2);
    await outlinePage.waitForTimeout(500);
    const tickJump = await outlinePage.evaluate(() => {
      const tr = document.getElementById('transcript');
      const visible = [...document.querySelectorAll('.msg.user')].map((el) => ({
        text: el.textContent.trim(), top: el.getBoundingClientRect().top - tr.getBoundingClientRect().top,
      })).filter((x) => x.top > -24 && x.top < 120);
      return {
        visible,
        listHidden: document.getElementById('outlineList').classList.contains('hidden'),
        active: [...document.querySelectorAll('.outline-tick')].findIndex((b) => b.classList.contains('is-active')),
      };
    });
    check('mouse click on a capped tick jumps to its representative turn',
      tickJump.listHidden && tickJump.visible.some((x) => x.text.includes('OUTLINE LONG #014') && x.top >= 0 && x.top <= 80)
        && tickJump.active === 5,
      JSON.stringify(tickJump));

    await outlinePage.mouse.move(tick5.x + 12, tick5.y + tick5.height / 2);
    await outlinePage.waitForTimeout(280);
    await outlinePage.mouse.click(crossPoint.x, crossPoint.y);
    await outlinePage.waitForTimeout(200);
    check('outside pointerdown closes the outline list',
      await outlinePage.evaluate(() => document.getElementById('outlineList').classList.contains('hidden')));
    await outlinePage.mouse.move(tick5.x + 12, tick5.y + tick5.height / 2);
    await outlinePage.waitForTimeout(280);
    await outlinePage.keyboard.press('Escape');
    await outlinePage.waitForTimeout(120);
    check('Escape closes the outline list',
      await outlinePage.evaluate(() => document.getElementById('outlineList').classList.contains('hidden')));
    await outlinePage.mouse.move(crossPoint.x, crossPoint.y);
    await outlinePage.waitForTimeout(200);
    await outlinePage.mouse.move(tick5.x + 12, tick5.y + tick5.height / 2);
    await outlinePage.waitForTimeout(280);
    await outlinePage.evaluate(() => window.dispatchEvent(new Event('blur')));
    await outlinePage.waitForTimeout(120);
    check('window blur closes the outline list',
      await outlinePage.evaluate(() => document.getElementById('outlineList').classList.contains('hidden')));
    check('no page errors in the outline pass', outlineErrors.length === 0, outlineErrors.join('; '));
    await outlineCtx.close();

    const touchCtx = await browser.newContext({ viewport: { width: 1440, height: 900 }, hasTouch: true });
    const touchPage = await touchCtx.newPage();
    const touchErrors = [];
    touchPage.on('pageerror', (e) => touchErrors.push(e.message));
    touchPage.on('console', (m) => { if (m.type() === 'error') touchErrors.push(`console: ${m.text()}`); });
    await touchPage.goto(url);
    await touchPage.waitForSelector('.session', { timeout: 15000 });
    const touchRow = touchPage.locator('.session', { hasText: 'OUTLINE LONG #001' }).first();
    await touchRow.locator('.session-main').click();
    await touchPage.waitForFunction(() => document.querySelectorAll('.msg.user').length >= 60, null, { timeout: 15000 });
    await touchPage.waitForSelector('#chatOutlineRoot:not(.hidden)', { timeout: 5000 });
    await touchPage.waitForTimeout(300);
    const touchTick5 = await tickBox(touchPage, 5);
    const beforeTouch = await touchPage.evaluate(() => document.getElementById('transcript').scrollTop);
    await touchPage.touchscreen.tap(touchTick5.x + touchTick5.width / 2, touchTick5.y + touchTick5.height / 2);
    await touchPage.waitForTimeout(350);
    const touchOpened = await touchPage.evaluate(() => ({
      listHidden: document.getElementById('outlineList').classList.contains('hidden'),
      scrollTop: document.getElementById('transcript').scrollTop,
      rows: document.querySelectorAll('.outline-list-row').length,
    }));
    check('touch tapping a capped tick opens the list instead of jumping',
      !touchOpened.listHidden && touchOpened.rows > 0 && Math.abs(touchOpened.scrollTop - beforeTouch) <= 2,
      JSON.stringify({ beforeTouch, touchOpened }));
    const touchCross = await touchPage.evaluate(() => {
      const wr = document.getElementById('transcriptWrap').getBoundingClientRect();
      return { x: wr.right - 60, y: wr.top + 100 };
    });
    await touchPage.touchscreen.tap(touchCross.x, touchCross.y);
    await touchPage.waitForTimeout(250);
    check('touch outside closes the outline list',
      await touchPage.evaluate(() => document.getElementById('outlineList').classList.contains('hidden')));
    await touchPage.touchscreen.tap(touchTick5.x + touchTick5.width / 2, touchTick5.y + touchTick5.height / 2);
    await touchPage.waitForTimeout(300);
    const touchTarget = touchPage.locator('.outline-list-row', { hasText: 'OUTLINE LONG #014' }).first();
    await touchTarget.waitFor({ state: 'visible', timeout: 3000 });
    const touchRowBox = await touchTarget.boundingBox();
    await touchPage.touchscreen.tap(touchRowBox.x + touchRowBox.width / 2, touchRowBox.y + touchRowBox.height / 2);
    await touchPage.waitForTimeout(450);
    const touchJump = await touchPage.evaluate(() => {
      const tr = document.getElementById('transcript');
      const visible = [...document.querySelectorAll('.msg.user')].map((el) => ({
        text: el.textContent.trim(), top: el.getBoundingClientRect().top - tr.getBoundingClientRect().top,
      })).filter((x) => x.top > -24 && x.top < 120);
      return {
        visible,
        listHidden: document.getElementById('outlineList').classList.contains('hidden'),
      };
    });
    check('touch tapping an outline row jumps and closes the list',
      touchJump.listHidden && touchJump.visible.some((x) => x.text.includes('OUTLINE LONG #014') && x.top >= 0 && x.top <= 80),
      JSON.stringify(touchJump));
    check('no page errors in the outline touch pass', touchErrors.length === 0, touchErrors.join('; '));
    await touchCtx.close();

    // Paseo parity pass: in-chat find (PaneFind), assistant file links, Files
    // explorer tree/filter + command-center file search, and full composer recall.
    const findDir = path.join(PROJECT_DIR, 'findtest');
    fs.mkdirSync(findDir, { recursive: true });
    fs.writeFileSync(path.join(findDir, 'note.txt'), 'first line\nsecond line\nthird line\n');
    fs.writeFileSync(path.join(findDir, 'guide.md'), '# Guide\n\nSome **bold** text and [link](https://example.com).\n');
    const writeFindFixture = (name, rows, baseMs) => {
      const lines = [{
        type: 'session', version: 3, id: `find-${name}`,
        timestamp: new Date(baseMs).toISOString(), cwd: PROJECT_DIR,
      }];
      rows.forEach((r, i) => {
        lines.push({
          type: 'message', timestamp: new Date(baseMs + i * 3000).toISOString(), message: r,
        });
      });
      const file = path.join(SESSION_DIR, `${new Date(baseMs).toISOString().replace(/[:.]/g, '-')}_find-${name}.jsonl`);
      fs.mkdirSync(SESSION_DIR, { recursive: true });
      fs.writeFileSync(file, lines.map((r) => JSON.stringify(r)).join('\n') + '\n');
    };
    const findBase = Date.now() - 200000;
    writeFindFixture('chat', [
      { role: 'user', content: [{ type: 'text', text: 'FIND prompt alpha one' }] },
      { role: 'assistant', content: [{ type: 'text', text: 'Alpha reply with [open note](findtest/note.txt:2) and `a.txt:2` plus prose path findtest/note.txt.' }] },
      { role: 'user', content: [{ type: 'text', text: 'Second FIND prompt beta two' }] },
      { role: 'assistant', content: [{ type: 'text', text: 'Beta reply alpha tail.' }] },
      { role: 'user', content: [{ type: 'text', text: 'Third FIND prompt gamma three' }] },
      { role: 'assistant', content: [{ type: 'text', text: 'Gamma reply gamma.' }] },
    ], findBase);
    const bigFindRows = [];
    for (let i = 1; i <= 130; i += 1) {
      bigFindRows.push({ role: 'user', content: [{ type: 'text', text: i === 1 ? 'FIND needle early token' : `FIND big prompt ${i}` }] });
      bigFindRows.push({ role: 'assistant', content: [{ type: 'text', text: `FIND big reply ${i}` }] });
    }
    writeFindFixture('big', bigFindRows, findBase + 100000);
    writeFindFixture('xss', [
      { role: 'user', content: [{ type: 'text', text: 'FIND xss prompt' }] },
      { role: 'assistant', content: [{ type: 'text', text: 'Safe **bold** text.\n\n<script>window.__xss = 1</script>\n\n<img src="data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==" onerror="window.__xss = 2">\n\n[bad](javascript:window.__xss=3) and [good](https://example.com).' }] },
    ], findBase + 200000);

    const findCtx = await browser.newContext({ viewport: { width: 1440, height: 900 }, colorScheme: 'light' });
    const findPage = await findCtx.newPage();
    const findErrors = [];
    findPage.on('pageerror', (e) => findErrors.push(e.message));
    findPage.on('console', (m) => { if (m.type() === 'error') findErrors.push(`console: ${m.text()}`); });
    await findPage.goto(url);
    await findPage.waitForSelector('.session', { timeout: 15000 });
    const openFindSession = async (prefix, initialUsers, checkLabel = true) => {
      const row = findPage.locator('.session', { hasText: prefix }).first();
      await row.waitFor({ state: 'visible', timeout: 10000 });
      await row.locator('.session-main').click();
      await findPage.waitForFunction(({ n, label }) => {
        const msgs = [...document.querySelectorAll('.msg.user')];
        return msgs.length >= n && (!label || msgs.some((m) => m.textContent.includes(label)));
      }, { n: initialUsers, label: checkLabel ? prefix : null }, { timeout: 15000 });
      await findPage.waitForTimeout(800);
    };

    await openFindSession('FIND prompt alpha one', 3);
    await findPage.fill('#input', '');
    await findPage.focus('#input');
    await findPage.keyboard.press('ArrowUp');
    const findUp1 = await findPage.inputValue('#input');
    await findPage.keyboard.press('ArrowUp');
    const findUp2 = await findPage.inputValue('#input');
    await findPage.keyboard.press('ArrowDown');
    const findDown1 = await findPage.inputValue('#input');
    await findPage.keyboard.press('ArrowDown');
    const findDown0 = await findPage.inputValue('#input');
    check('composer recall walks prompts up and down like Paseo',
      findUp1 === 'Third FIND prompt gamma three' && findUp2 === 'Second FIND prompt beta two'
        && findDown1 === 'Third FIND prompt gamma three' && findDown0 === '',
      JSON.stringify({ findUp1, findUp2, findDown1, findDown0 }));

    await findPage.keyboard.press('Control+f');
    await findPage.waitForTimeout(250);
    const findOpened = await findPage.evaluate(() => ({
      visible: !document.getElementById('chatFind').classList.contains('hidden'),
      focused: document.activeElement === document.getElementById('chatFindInput'),
      label: document.getElementById('chatFind').getAttribute('aria-label'),
    }));
    check('Ctrl+F opens in-chat find and focuses its field',
      findOpened.visible && findOpened.focused && /Find in chat|Tìm trong chat/.test(findOpened.label), JSON.stringify(findOpened));
    await findPage.fill('#chatFindInput', 'alpha');
    await findPage.waitForTimeout(250);
    const findMatched = await findPage.evaluate(() => ({
      count: document.getElementById('chatFindCount').textContent,
      all: CSS.highlights && CSS.highlights.get('omp-chat-find') ? CSS.highlights.get('omp-chat-find').size : 0,
      active: CSS.highlights && CSS.highlights.get('omp-chat-find-active') ? CSS.highlights.get('omp-chat-find-active').size : 0,
      prevDisabled: document.getElementById('chatFindPrev').disabled,
      nextDisabled: document.getElementById('chatFindNext').disabled,
    }));
    check('find counts matches and paints CSS highlights',
      /1\/3|1 of 3/.test(findMatched.count) && findMatched.all === 3 && findMatched.active === 1
        && !findMatched.prevDisabled && !findMatched.nextDisabled,
      JSON.stringify(findMatched));
    await findPage.keyboard.press('Enter');
    await findPage.waitForTimeout(150);
    const findNext = await findPage.evaluate(() => document.getElementById('chatFindCount').textContent);
    await findPage.keyboard.press('Shift+Enter');
    await findPage.waitForTimeout(150);
    const findPrev = await findPage.evaluate(() => document.getElementById('chatFindCount').textContent);
    check('Enter and Shift+Enter cycle matches',
      /2\/3|2 of 3/.test(findNext) && /1\/3|1 of 3/.test(findPrev), JSON.stringify({ findNext, findPrev }));
    await findPage.fill('#chatFindInput', 'zzzz-no-match');
    await findPage.waitForTimeout(150);
    const findNone = await findPage.evaluate(() => ({
      count: document.getElementById('chatFindCount').textContent,
      nextDisabled: document.getElementById('chatFindNext').disabled,
      all: CSS.highlights && CSS.highlights.get('omp-chat-find') ? CSS.highlights.get('omp-chat-find').size : 0,
    }));
    check('no-match state disables navigation and clears highlights',
      /Không có kết quả|No matches/.test(findNone.count) && findNone.nextDisabled && findNone.all === 0,
      JSON.stringify(findNone));
    await findPage.keyboard.press('Escape');
    await findPage.waitForTimeout(150);
    const findClosed = await findPage.evaluate(() => ({
      hidden: document.getElementById('chatFind').classList.contains('hidden'),
      all: CSS.highlights && CSS.highlights.get('omp-chat-find') ? CSS.highlights.get('omp-chat-find').size : 0,
    }));
    check('Escape closes find and clears highlights', findClosed.hidden && findClosed.all === 0, JSON.stringify(findClosed));

    const findLinks = await findPage.evaluate(() => ({
      md: [...document.querySelectorAll('.msg.assistant a.file-link')].map((a) => a.getAttribute('href')),
      inline: [...document.querySelectorAll('.msg.assistant code.inline-chip.file-ref')].map((c) => c.textContent),
    }));
    check('assistant markdown and inline file paths become file refs',
      findLinks.md.includes('findtest/note.txt:2') && findLinks.inline.includes('a.txt:2'), JSON.stringify(findLinks));
    await findPage.locator('.msg.assistant a.file-link').first().click();
    await findPage.waitForFunction(() => {
      const view = document.getElementById('fileView');
      return view && !view.classList.contains('hidden') && /first line/.test(view.textContent || '');
    }, null, { timeout: 8000 });
    const openNote = await findPage.evaluate(() => ({
      side: !document.getElementById('sideFiles').classList.contains('hidden'),
      name: document.getElementById('fileName').textContent,
      text: document.getElementById('fileView').textContent,
    }));
    check('clicking an assistant file link opens the file in the Files panel',
      openNote.side && openNote.name === 'findtest/note.txt' && /second line/.test(openNote.text),
      JSON.stringify(openNote));
    await findPage.locator('.msg.assistant code.inline-chip.file-ref').first().click({ modifiers: ['Alt'] });
    await findPage.waitForFunction(() => /one|two/.test(document.getElementById('fileView').textContent || ''),
      null, { timeout: 8000 });
    const openInline = await findPage.evaluate(() => document.getElementById('fileName').textContent);
    check('Alt-click inline file ref opens the file', openInline === 'a.txt', openInline);

    const filesTree = await findPage.evaluate(() => ({
      dirs: [...document.querySelectorAll('#fileList .file-dir summary .file-dir-label')].map((e) => e.textContent),
      names: [...document.querySelectorAll('#fileList .file-entry .file-entry-label')].map((e) => e.textContent),
    }));
    check('Files panel renders the workspace as a folder tree',
      filesTree.dirs.includes('findtest') && filesTree.names.includes('note.txt') && filesTree.names.includes('a.txt'),
      JSON.stringify(filesTree));
    await findPage.fill('#fileSearch', 'note');
    await findPage.waitForTimeout(150);
    const filesFiltered = await findPage.evaluate(() => ({
      count: document.querySelectorAll('#fileList .file-entry').length,
      names: [...document.querySelectorAll('#fileList .file-entry-label')].map((e) => e.textContent),
    }));
    check('Files filter narrows the tree', filesFiltered.count === 1 && filesFiltered.names[0] === 'note.txt', JSON.stringify(filesFiltered));
    await findPage.fill('#fileSearch', 'guide');
    await findPage.waitForTimeout(150);
    await findPage.evaluate(() => document.querySelector('#fileList .file-entry')?.click());
    await findPage.waitForFunction(() => /Guide/.test(document.getElementById('fileView').textContent || '')
      && !document.getElementById('filePreviewToggle').classList.contains('hidden'), null, { timeout: 8000 });
    const markdownSource = await findPage.evaluate(() => ({
      name: document.getElementById('fileName').textContent,
      toggle: document.getElementById('filePreviewToggle').textContent,
      view: document.getElementById('fileView').textContent,
      previewHidden: document.getElementById('fileMdPreview').classList.contains('hidden'),
    }));
    check('Markdown files show a Preview toggle beside their source',
      markdownSource.name === 'findtest/guide.md' && /Preview|Xem trước/.test(markdownSource.toggle)
        && /# Guide/.test(markdownSource.view) && markdownSource.previewHidden,
      JSON.stringify(markdownSource));
    await findPage.click('#filePreviewToggle');
    await findPage.waitForFunction(() => !document.getElementById('fileMdPreview').classList.contains('hidden'), null, { timeout: 3000 });
    const markdownPreview = await findPage.evaluate(() => ({
      strong: document.querySelector('#fileMdPreview strong')?.textContent || '',
      link: document.querySelector('#fileMdPreview a')?.getAttribute('href') || '',
      toggle: document.getElementById('filePreviewToggle').textContent,
      sourceHidden: document.getElementById('fileView').classList.contains('hidden'),
    }));
    check('Markdown preview renders formatted content and toggles back',
      markdownPreview.strong === 'bold' && markdownPreview.link === 'https://example.com'
        && /Source|Nguồn/.test(markdownPreview.toggle) && markdownPreview.sourceHidden,
      JSON.stringify(markdownPreview));
    await findPage.click('#fileCopyPath');
    await findPage.waitForTimeout(100);
    check('file bar copies the selected path', /sao chép|copied/i.test(await findPage.textContent('#ghost')));
    await findPage.click('#filePreviewToggle');
    await findPage.waitForTimeout(100);
    check('toggling back restores source view',
      await findPage.evaluate(() => !document.getElementById('fileView').classList.contains('hidden')
        && document.getElementById('fileMdPreview').classList.contains('hidden')));
    await findPage.fill('#fileSearch', '');

    await findPage.keyboard.press('Control+k');
    await findPage.waitForSelector('.cmd-input', { timeout: 3000 });
    await findPage.fill('.cmd-input', 'note.txt');
    await findPage.waitForTimeout(350);
    const cmdFiles = await findPage.evaluate(() => [...document.querySelectorAll('.cmd-item')].map((b) => b.textContent));
    check('command palette search includes workspace files',
      cmdFiles.some((t) => t.includes('findtest/note.txt')), JSON.stringify(cmdFiles));
    await findPage.keyboard.press('Enter');
    await findPage.waitForTimeout(600);
    const cmdFileOpened = await findPage.evaluate(() => ({
      overlay: !!document.querySelector('.cmd-overlay'),
      side: !document.getElementById('sideFiles').classList.contains('hidden'),
      name: document.getElementById('fileName').textContent,
    }));
    check('palette file result opens its file preview',
      !cmdFileOpened.overlay && cmdFileOpened.side && cmdFileOpened.name === 'findtest/note.txt',
      JSON.stringify(cmdFileOpened));

    await openFindSession('FIND needle early token', 110, false);
    const bigBefore = await findPage.evaluate(() => ({
      users: document.querySelectorAll('.msg.user').length,
      earlier: !!document.querySelector('.history-more'),
    }));
    await findPage.keyboard.press('Control+f');
    await findPage.waitForTimeout(350);
    const bigOpened = await findPage.evaluate(() => ({
      users: document.querySelectorAll('.msg.user').length,
      earlier: !!document.querySelector('.history-more'),
      focused: document.activeElement === document.getElementById('chatFindInput'),
    }));
    check('opening find keeps the transcript history window lazy',
      bigBefore.users === 110 && bigBefore.earlier && bigOpened.users === 110 && bigOpened.earlier && bigOpened.focused,
      JSON.stringify({ bigBefore, bigOpened }));
    await findPage.fill('#chatFindInput', 'needle early token');
    await findPage.waitForTimeout(300);
    const beforeLoad = await findPage.evaluate(() => ({
      count: document.getElementById('chatFindCount').textContent,
      moreHidden: document.getElementById('chatFindMore').classList.contains('hidden'),
      label: document.getElementById('chatFindMore').textContent,
      users: document.querySelectorAll('.msg.user').length,
    }));
    check('find offers explicit earlier-history loading without materializing it',
      /Không có kết quả|No matches/.test(beforeLoad.count) && !beforeLoad.moreHidden
        && /80|ẩn|hidden/.test(beforeLoad.label) && beforeLoad.users === 110,
      JSON.stringify(beforeLoad));
    await findPage.click('#chatFindMore');
    await findPage.waitForFunction(() => document.querySelectorAll('.msg.user').length === 130, null, { timeout: 10000 });
    await findPage.waitForTimeout(400);
    const bigHit = await findPage.evaluate(() => {
      const tr = document.getElementById('transcript');
      const visible = [...document.querySelectorAll('.msg.user')].filter((el) => {
        const r = el.getBoundingClientRect();
        const wr = tr.getBoundingClientRect();
        return r.top >= wr.top - 24 && r.top <= wr.top + 180;
      }).map((el) => el.textContent.trim());
      return {
        count: document.getElementById('chatFindCount').textContent,
        visible,
        scroll: tr.scrollTop,
        moreHidden: document.getElementById('chatFindMore').classList.contains('hidden'),
      };
    });
    check('loading earlier history from find reveals a match from earliest history',
      /1\/1|1 of 1/.test(bigHit.count) && bigHit.visible.some((t) => t.includes('needle early token'))
        && bigHit.scroll < 120 && bigHit.moreHidden,
      JSON.stringify(bigHit));
    await findPage.keyboard.press('Escape');
    check('no page errors in the Paseo parity pass', findErrors.length === 0, findErrors.join('; '));

    await findPage.keyboard.press('Alt+,');
    await findPage.waitForSelector('[data-settings-tab="appearance"]', { timeout: 4000 });
    await findPage.click('[data-settings-tab="appearance"]');
    await findPage.waitForSelector('#setTheme', { state: 'visible' });
    await findPage.click('[data-settings-tab="notifications"]');
    await findPage.waitForTimeout(200);
    const notifyLayout = await findPage.evaluate(() => {
      const btn = document.getElementById('enableNotify').getBoundingClientRect();
      const state = document.getElementById('notifyState').getBoundingClientRect();
      return { btnWidth: Math.round(btn.width), btnTop: Math.round(btn.top), stateTop: Math.round(state.top) };
    });
    check('notification enable stays a compact inline action', notifyLayout.btnWidth <= 110 && Math.abs(notifyLayout.btnTop - notifyLayout.stateTop) <= 4, JSON.stringify(notifyLayout));
    await findPage.click('[data-settings-tab="models"]');
    await findPage.waitForTimeout(200);
    check('Models settings description is localized', /Mọi provider omp/.test(await findPage.textContent('[data-settings-pane="models"] p')));
    await findPage.click('[data-settings-tab="appearance"]');
    await findPage.waitForTimeout(150);
    await findPage.selectOption('#setTheme', 'system');
    await findPage.waitForTimeout(150);
    const systemTheme = await findPage.evaluate(() => ({
      theme: document.documentElement.dataset.theme,
      option: document.getElementById('setTheme').value,
      label: document.getElementById('previewSizeLabel').textContent,
    }));
    check('System theme follows the OS colour scheme',
      systemTheme.theme === 'light' && systemTheme.option === 'system' && /Sáng|Light/i.test(systemTheme.label),
      JSON.stringify(systemTheme));
    await findPage.reload();
    await findPage.waitForSelector('#input', { timeout: 10000 });
    await findPage.waitForTimeout(350);
    check('System theme preference survives reload',
      await findPage.evaluate(() => document.documentElement.dataset.theme === 'light'));

    await openFindSession('FIND prompt alpha one', 3);
    await findPage.waitForSelector('#effortBtn', { state: 'visible', timeout: 5000 });
    await findPage.click('#effortBtn');
    await findPage.waitForSelector('.level-row', { timeout: 4000 });
    await findPage.locator('.level-row', { hasText: /Thấp|low/i }).first().click();
    await findPage.waitForFunction(() => /Thấp|low/i.test(document.getElementById('effortText').textContent), null, { timeout: 5000 });
    await findPage.click('#effortBtn');
    await findPage.waitForSelector('.level-row', { timeout: 4000 });
    check('effort picker applies the selected reasoning level',
      /Thấp|low/i.test(await findPage.textContent('.level-row.current')) && await findPage.isVisible('.popover'));
    await findPage.keyboard.press('Escape');
    await findPage.keyboard.press('Alt+k');
    await findPage.waitForSelector('.model-row', { state: 'visible', timeout: 5000 });
    const modelPopHeight = await findPage.evaluate(() => Math.round(document.querySelector('.model-popover').getBoundingClientRect().height));
    check('model picker shrink-wraps a small catalog', modelPopHeight > 120 && modelPopHeight < 560, String(modelPopHeight));
    await findPage.locator('.model-row', { hasText: /Other Model/i }).first().click();
    await findPage.waitForFunction(() => /Other Model/i.test(document.getElementById('modelText').textContent), null, { timeout: 6000 });
    check('selecting a non-reasoning model hides the effort control',
      await findPage.evaluate(() => document.getElementById('effortBtn').classList.contains('hidden')));
    await findPage.keyboard.press('Alt+k');
    await findPage.waitForSelector('.model-row', { state: 'visible', timeout: 5000 });
    await findPage.fill('#modelSearch', 'zzzz-no-model');
    await findPage.waitForSelector('.empty-note', { timeout: 4000 });
    check('model search shows a localized empty state', /Không có mô hình|No models match/i.test(await findPage.textContent('#modelList')));
    await findPage.fill('#modelSearch', '');
    await findPage.waitForSelector('.model-row', { state: 'visible', timeout: 4000 });
    await findPage.locator('.model-row', { hasText: /Fake Model/i }).first().click();
    await findPage.waitForFunction(() => /Fake Model/i.test(document.getElementById('modelText').textContent), null, { timeout: 6000 });
    check('switching back restores the effort control',
      await findPage.evaluate(() => !document.getElementById('effortBtn').classList.contains('hidden')));

    await findPage.mouse.click(900, 500);
    await findPage.keyboard.press('?');
    await findPage.waitForSelector('#modalRoot .modal', { timeout: 4000 });
    const shortcutsText = await findPage.textContent('#modalRoot .modal');
    check('shortcuts modal is localised with all rows',
      /Bảng lệnh/.test(shortcutsText) && /Phím tắt/.test(shortcutsText) && !/Command palette/.test(shortcutsText)
        && (await findPage.locator('#modalRoot .modal .row').count()) >= 9);
    await findPage.keyboard.press('Escape');
    await findPage.waitForFunction(() => !document.querySelector('#modalRoot .modal'), null, { timeout: 3000 });

    await findPage.keyboard.press('Meta+k');
    await findPage.waitForSelector('.cmd-overlay', { timeout: 4000 });
    await findPage.fill('.cmd-input', 'tác vụ');
    await findPage.waitForTimeout(200);
    check('command palette exposes the Tasks action', /Tab tác vụ/.test(await findPage.locator('.cmd-item').first().textContent()));
    await findPage.keyboard.press('Enter');
    await findPage.waitForTimeout(250);
    check('palette Tasks action opens the Tasks tab',
      await findPage.evaluate(() => document.querySelector('.side-tab[data-side="tasks"]').classList.contains('on')));
    await findPage.keyboard.press('Meta+k');
    await findPage.waitForSelector('.cmd-overlay', { timeout: 4000 });
    await findPage.fill('.cmd-input', 'giao diện');
    await findPage.waitForTimeout(200);
    await findPage.keyboard.press('Enter');
    await findPage.waitForSelector('#settingsPage:not(.hidden)', { timeout: 5000 });
    check('palette Appearance action opens Appearance settings',
      await findPage.evaluate(() => document.querySelector('[data-settings-pane="appearance"]').classList.contains('active')));
    await findPage.keyboard.press('Escape');
    await findPage.waitForTimeout(200);

    await findPage.click('#plusBtn');
    await findPage.waitForSelector('.menu', { timeout: 4000 });
    await findPage.locator('.menu-item', { hasText: /Commit/i }).first().click();
    await findPage.waitForSelector('#commandArgs', { timeout: 4000 });
    check('Commit changes opens the command argument form', (await findPage.textContent('#modalRoot .modal h2')).includes('commit'));
    await findPage.click('#commandCancel');
    await findPage.waitForTimeout(200);
    await findPage.click('#plusBtn');
    await findPage.waitForSelector('.menu', { timeout: 4000 });
    await findPage.locator('.menu-item', { hasText: /All actions|Tất cả hành động/i }).first().click();
    await findPage.waitForSelector('#settingsPage:not(.hidden)', { timeout: 5000 });
    await findPage.waitForTimeout(200);
    await findPage.fill('#settingsCommandSearch', 'demo');
    await findPage.waitForTimeout(250);
    check('Settings Actions search filters both interface and engine commands',
      await findPage.evaluate(() => document.querySelector('[data-settings-pane="commands"]').classList.contains('active')
        && document.querySelectorAll('[data-settings-pane="commands"] .settings-command').length >= 1));
    await findPage.keyboard.press('Escape');
    await findPage.waitForTimeout(200);

    await openFindSession('FIND prompt alpha one', 3);
    await findPage.click('.side-tab[data-side="tasks"]');
    await findPage.fill('#input', '/parallel');
    await findPage.keyboard.press('Enter');
    await findPage.waitForSelector('#taskList .task-row', { timeout: 8000 });
    await findPage.waitForTimeout(450);
    const tasksLive = await findPage.evaluate(() => ({
      rows: [...document.querySelectorAll('#taskList .task-row')].map((r) => ({ text: r.textContent, cls: r.className, meta: r.querySelectorAll('.task-meta').length, cancel: !!r.querySelector('.task-cancel') })),
    }));
    check('parallel prompt renders live and finished tasks with localised status',
      tasksLive.rows.length === 2 && /Fixer/.test(tasksLive.rows.map((r) => r.text).join(' '))
        && /Explore/.test(tasksLive.rows.map((r) => r.text).join(' '))
        && tasksLive.rows.some((r) => /đang chạy/.test(r.text) && r.cancel)
        && tasksLive.rows.some((r) => /hoàn tất/.test(r.text))
        && !/running|completed|background/.test(tasksLive.rows.map((r) => r.text).join(' ')), JSON.stringify(tasksLive));
    check('task progress line does not duplicate the task description', tasksLive.rows.every((r) => r.meta === 0), JSON.stringify(tasksLive));
    await findPage.locator('#taskList .task-row.live .task-cancel').first().click();
    await findPage.waitForFunction(() => !document.querySelector('#taskList .task-cancel'), null, { timeout: 5000 });
    check('cancelling a task updates its status to aborted',
      await findPage.evaluate(() => /đã hủy/.test(document.getElementById('taskList').textContent)));
    await findPage.waitForTimeout(2600);

    await findPage.click('#plusBtn');
    await findPage.waitForSelector('.menu', { timeout: 4000 });
    await findPage.locator('.menu-item', { hasText: /Mục tiêu|^Goal/i }).first().click();
    await findPage.waitForSelector('#goalComposeBar:not(.hidden)', { timeout: 4000 });
    await findPage.fill('#input', 'E2E goal completion');
    await findPage.keyboard.press('Enter');
    await findPage.waitForSelector('#goalBar:not(.hidden)', { timeout: 6000 });
    await findPage.fill('#input', '/goalcomplete');
    await findPage.keyboard.press('Enter');
    await findPage.waitForFunction(() => {
      const meta = [...document.querySelectorAll('#transcript .goal-msg-meta')].some((el) => /Hoàn tất/.test(el.textContent || '') && !/complete/i.test(el.textContent || ''));
      return meta && /Goal complete\./i.test(document.getElementById('transcript').innerText);
    }, null, { timeout: 8000 });
    check('completed goal status is localised (complete → Hoàn tất)',
      await findPage.evaluate(() => [...document.querySelectorAll('#transcript .goal-msg-meta')].some((el) => /Hoàn tất/.test(el.textContent || '') && !/complete/i.test(el.textContent || ''))));
    await findPage.waitForTimeout(300);

    await findPage.fill('#input', 'summary check rich turn');
    await findPage.keyboard.press('Enter');
    await findPage.waitForFunction(() => [...document.querySelectorAll('.turn-status.done .ts-summary')].some((el) => /Chạy 1 lệnh, đọc 1 tệp và tìm 1 lần/i.test(el.textContent || '')), null, { timeout: 12000 });
    const summaryText = await findPage.evaluate(() => [...document.querySelectorAll('.turn-status.done .ts-summary')].map((el) => el.textContent).filter((x) => /chạy \d+ lệnh/i.test(x)).pop() || '');
    check('collapsed activity cards show a Paseo-style work summary',
      /chạy 1 lệnh, đọc 1 tệp và tìm 1 lần/i.test(summaryText), summaryText);
    await findPage.waitForFunction(() => {
      const send = document.getElementById('send'); const stop = document.getElementById('stop');
      return send && !send.classList.contains('hidden') && stop && stop.classList.contains('hidden') && !document.querySelector('.tool.running');
    }, null, { timeout: 12000 });

    await findPage.keyboard.press('Alt+,');
    await findPage.waitForSelector('#settingsPage:not(.hidden)', { timeout: 5000 });
    await findPage.click('[data-settings-tab="appearance"]');
    await findPage.waitForSelector('#setLanguage', { state: 'visible' });
    await findPage.selectOption('#setLanguage', 'en');
    await findPage.waitForTimeout(400);
    await findPage.waitForSelector('#settingsPage:not(.hidden)', { timeout: 4000 });
    check('English language switch localises settings', /Appearance/.test(await findPage.textContent('#settingsPage')));
    await findPage.click('#settingsBack');
    await findPage.waitForTimeout(250);
    check('English language switch localises chat chrome', /New chat/i.test(await findPage.textContent('#newBtn')));
    await findPage.keyboard.press('Alt+,');
    await findPage.waitForSelector('#settingsPage:not(.hidden)', { timeout: 5000 });
    await findPage.click('[data-settings-tab="appearance"]');
    await findPage.waitForSelector('#setLanguage', { state: 'visible' });
    await findPage.selectOption('#setLanguage', 'vi');
    await findPage.waitForTimeout(400);
    await findPage.waitForSelector('#settingsPage:not(.hidden)', { timeout: 4000 });
    await findPage.click('#settingsBack');
    await findPage.waitForTimeout(200);

    await openFindSession('FIND xss prompt', 1);
    const xssCheck = await findPage.evaluate(() => ({
      flag: window.__xss,
      scripts: document.querySelectorAll('#transcript script').length,
      onerror: document.querySelectorAll('#transcript [onerror]').length,
      jsHref: [...document.querySelectorAll('#transcript a')].filter((a) => /^javascript:/i.test(a.getAttribute('href') || '')).length,
      bold: document.querySelector('#transcript strong')?.textContent || '',
    }));
    check('markdown sanitises scripts, handlers and javascript links',
      xssCheck.flag === undefined && xssCheck.scripts === 0 && xssCheck.onerror === 0 && xssCheck.jsHref === 0 && xssCheck.bold === 'bold', JSON.stringify(xssCheck));

    await findPage.setViewportSize({ width: 320, height: 568 });
    await findPage.waitForTimeout(300);
    const narrow = await findPage.evaluate(() => ({
      overflow: document.documentElement.scrollWidth > innerWidth + 1,
      panelBtn: document.getElementById('mobilePanel').getBoundingClientRect().width > 0,
      inputW: Math.round(document.getElementById('input').getBoundingClientRect().width),
      pathHidden: getComputedStyle(document.getElementById('pathBtn')).display === 'none',
      hintHidden: getComputedStyle(document.querySelector('.composer-wrap .hint')).display === 'none',
      plusW: Math.round(document.getElementById('plusBtn').getBoundingClientRect().width),
    }));
    check('320px viewport has no horizontal overflow and keeps the composer usable',
      !narrow.overflow && narrow.panelBtn && narrow.inputW >= 100 && narrow.pathHidden && narrow.hintHidden && narrow.plusW >= 32,
      JSON.stringify(narrow));
    await findPage.click('#moreBtn');
    await findPage.waitForSelector('.menu', { timeout: 4000 });
    await findPage.locator('.menu-item', { hasText: /Cài đặt|Settings/i }).first().click();
    await findPage.waitForSelector('#settingsPage:not(.hidden)', { timeout: 5000 });
    const paneFits = async (tab) => {
      await findPage.locator(`[data-settings-tab="${tab}"]`).click();
      await findPage.waitForTimeout(200);
      return findPage.evaluate(() => {
        const pane = document.querySelector('.settings-pane.active');
        return !!pane && pane.scrollWidth <= pane.clientWidth + 1;
      });
    };
    check('320px Appearance and Integrations settings panes do not overflow',
      await paneFits('appearance') && await paneFits('integrations'));
    await findPage.locator('#settingsBack').click();
    await findPage.waitForFunction(() => document.getElementById('settingsPage').classList.contains('hidden'), null, { timeout: 4000 });
    await findPage.setViewportSize({ width: 1440, height: 900 });
    await findPage.waitForTimeout(200);

    // Background processes page (omp ps): list, logs, stdin, mode, stop/restart/kill,
    // all scopes, and clearing every action through the fake CLI.
    await findPage.click('#railPsBtn');
    await findPage.waitForSelector('#processesPage:not(.hidden) .ps-row', { timeout: 8000 });
    const psList = await findPage.evaluate(() => ({
      title: document.querySelector('#processesPage h1')?.textContent || '',
      rows: document.querySelectorAll('.ps-row').length,
      scope: document.querySelector('[data-ps-scope].on')?.dataset.psScope,
      labels: [...document.querySelectorAll('.ps-title strong')].map((e) => e.textContent),
      badge: document.getElementById('railPsCount')?.textContent,
      overflow: document.documentElement.scrollWidth > innerWidth + 1,
    }));
    check('background processes page lists daemon units and fits',
      /Tiến trình|Background|Process/.test(psList.title) && psList.rows === 5 && psList.scope === 'project'
      && psList.labels.includes('dish-dev') && !psList.labels.includes('api-dev') && psList.badge === '3' && !psList.overflow,
      JSON.stringify(psList));
    const psRow = (id) => findPage.locator(`.ps-row[data-ps-row="${id}"]`);
    await psRow('ps-dev').locator('[data-ps-act="logs"]').click();
    await findPage.waitForSelector('.ps-row.open .ps-logs', { timeout: 6000 });
    const psLogs = await psRow('ps-dev').locator('.ps-logs').textContent();
    check('background process logs read the CLI tail', /VITE v6\.2\.0/.test(psLogs), psLogs.slice(0, 100));
    await psRow('ps-dev').locator('[data-ps-input]').fill('reload\\n');
    await psRow('ps-dev').locator('[data-ps-act="send"]').click();
    await findPage.waitForFunction(() => /\[stdin\] reload/.test(document.querySelector('.ps-row.open .ps-logs')?.textContent || ''), null, { timeout: 8000 });
    check('background process stdin send reaches the unit', true);
    await psRow('ps-dev').locator('[data-ps-mode]').selectOption('detached');
    await findPage.waitForFunction(() => /\[mode\] detached/.test(document.querySelector('.ps-row.open .ps-logs')?.textContent || ''), null, { timeout: 8000 });
    check('background process mode change applies', true);
    await psRow('ps-dev').locator('[data-ps-act="stop"]').click();
    await findPage.waitForFunction(() => document.querySelector('.ps-row[data-ps-row="ps-dev"] .ps-state')?.classList.contains('off'), null, { timeout: 8000 });
    check('stop marks the process exited and removes stop/kill',
      !(await psRow('ps-dev').locator('[data-ps-act="stop"]').count()) && !(await psRow('ps-dev').locator('[data-ps-act="kill"]').count()));
    await psRow('ps-dev').locator('[data-ps-act="restart"]').click();
    await findPage.waitForFunction(() => document.querySelector('.ps-row[data-ps-row="ps-dev"] .ps-state')?.classList.contains('ok'), null, { timeout: 8000 });
    check('restart returns the process to ready with a new pid', /PID/.test(await psRow('ps-dev').locator('.ps-meta').textContent()));
    await psRow('ps-dev').locator('[data-ps-act="kill"]').click();
    await findPage.waitForSelector('.modal', { timeout: 4000 });
    const psKillTitle = await findPage.locator('.modal h2').textContent();
    await findPage.click('#psKillCancel');
    await psRow('ps-dev').locator('[data-ps-act="kill"]').click();
    await findPage.waitForSelector('.modal', { timeout: 4000 });
    await findPage.click('#psKillOk');
    await findPage.waitForFunction(() => document.querySelector('.ps-row[data-ps-row="ps-dev"] .ps-state')?.classList.contains('bad'), null, { timeout: 8000 });
    check('kill is confirmed before forcing the process to fail',
      /dish-dev/.test(psKillTitle) && await psRow('ps-dev').locator('.ps-state').evaluate((el) => el.classList.contains('bad')));
    await psRow('ps-dev').locator('[data-ps-act="restart"]').click();
    await findPage.waitForFunction(() => document.querySelector('.ps-row[data-ps-row="ps-dev"] .ps-state')?.classList.contains('ok'), null, { timeout: 8000 });
    await findPage.click('[data-ps-scope="all"]');
    await findPage.waitForFunction(() => [...document.querySelectorAll('.ps-title strong')].some((e) => e.textContent === 'api-dev'), null, { timeout: 8000 });
    const psAll = await findPage.evaluate(() => ({
      rows: document.querySelectorAll('.ps-row').length,
      labels: [...document.querySelectorAll('.ps-title strong')].map((e) => e.textContent),
      groups: document.querySelectorAll('.ps-group').length,
    }));
    check('all scopes adds other project and session units',
      psAll.rows === 7 && psAll.labels.includes('api-dev') && psAll.labels.includes('tail-log') && psAll.groups === 4,
      JSON.stringify(psAll));
    await findPage.click('#psBack');
    await findPage.waitForFunction(() => document.getElementById('processesPage').classList.contains('hidden'), null, { timeout: 4000 });
    await findPage.setViewportSize({ width: 320, height: 568 });
    await findPage.waitForTimeout(250);
    await findPage.click('#mobileRail');
    await findPage.waitForSelector('#railPsBtn', { state: 'visible', timeout: 4000 });
    await findPage.click('#railPsBtn');
    await findPage.waitForSelector('#processesPage:not(.hidden) .ps-row', { timeout: 8000 });
    const psMobile = await findPage.evaluate(() => {
      const body = document.getElementById('psBody');
      return {
        overflow: document.documentElement.scrollWidth > innerWidth + 1,
        bodyOverflow: body.scrollWidth > body.clientWidth + 1,
        rowOverflow: [...document.querySelectorAll('.ps-row')].some((el) => el.scrollWidth > el.clientWidth + 1),
      };
    });
    check('background processes page fits 320px inside the mobile rail', !psMobile.overflow && !psMobile.bodyOverflow && !psMobile.rowOverflow, JSON.stringify(psMobile));
    await findPage.click('#psBack');
    await findPage.waitForFunction(() => document.getElementById('processesPage').classList.contains('hidden'), null, { timeout: 4000 });
    await findPage.setViewportSize({ width: 1440, height: 900 });
    await findPage.waitForTimeout(200);

    check('no page errors in the UI edge pass', findErrors.length === 0, findErrors.join('; '));
    await findCtx.close();
    fs.rmSync(findDir, { recursive: true, force: true });

  } finally {
    fs.rmSync(path.join(SESSION_DIR, '.no-session-file'), { force: true });
    fs.rmSync(LOCAL_IMG, { force: true });
    fs.rmSync(UPLOAD_PNG, { force: true });
    fs.rmSync(HOME_DIR, { recursive: true, force: true });
    fs.rmSync(AGENT_DIR, { recursive: true, force: true });
    fs.rmSync(PROJECT_DIR, { recursive: true, force: true });
    await browser.close();
    srv.kill('SIGTERM');
    fs.rmSync(SESSION_DIR, { recursive: true, force: true });
  }
  if (failed) {
    console.error(`\n${failed} e2e failed`);
    process.exit(1);
  }
  console.log('\nall e2e passed');
})().catch((e) => {
  console.error(e.message || e);
  process.exit(1);
});
