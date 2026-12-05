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
    return attempt(path.join(globalRoot, 'playwright'));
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
const PORT = 8790 + Math.floor(Math.random() * 60);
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
  const srv = spawn(BIN, ['--port', String(PORT), '--no-open', '--cwd', '/tmp'], {
    env: {
      ...process.env,
      OMP_BIN: path.join(__dirname, 'fake-omp.js'),
      OMP_E2E_SESSION_DIR: SESSION_DIR,
      OMP_WEB_TOKEN: TOKEN,
    },
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  const url = `http://127.0.0.1:${PORT}/?token=${TOKEN}`;
  const browser = await pw.chromium.launch();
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

    // The rail must not claim "running" once the turn is over.
    const railState = await page.evaluate(() => ({
      running: document.querySelectorAll('.session.running').length,
      dots: [...document.querySelectorAll('.session .status-dot')].map((d) => getComputedStyle(d).animationName).filter((a) => a !== 'none').length,
    }));
    check('rail shows no running session after the turn', railState.running === 0 && railState.dots === 0, JSON.stringify(railState));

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
    await page.click('#send');
    await page.waitForTimeout(5200);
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
    await page.fill('#input', 'long many tools please');
    await page.click('#send');
    await page.waitForTimeout(2200);
    const beforeReload = await page.evaluate(() => ({
      busy: document.getElementById('composer').classList.contains('busy'),
      rows: document.querySelectorAll('.turn-activity .ta-body > *').length,
    }));
    await page.reload();
    await page.waitForSelector('#input', { timeout: 15000 });
    await page.waitForTimeout(2200);
    const afterReload = await page.evaluate(() => ({
      busy: document.getElementById('composer').classList.contains('busy'),
      rows: document.querySelectorAll('.turn-activity .ta-body > *').length,
    }));
    check('reload keeps the running turn alive',
      beforeReload.busy && afterReload.busy, JSON.stringify({ beforeReload, afterReload }));
    check('reload replays the activity it missed',
      afterReload.rows > 0, JSON.stringify({ beforeReload, afterReload }));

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

    // A single long thinking row that grows in place is the hardest follow case:
    // no new row is appended, only the existing one expands.
    await page.waitForFunction(
      () => !document.getElementById('composer').classList.contains('busy'),
      { timeout: 40000 },
    ).catch(() => {});
    await page.fill('#input', 'think hard please');
    await page.click('#send');
    const growing = [];
    for (let i = 0; i < 5; i += 1) {
      await page.waitForTimeout(900);
      growing.push(await page.evaluate(() => {
        const card = [...document.querySelectorAll('.turn-activity')].filter((c) => c.open).pop();
        const body = card && card.querySelector('.ta-body');
        const think = body && body.querySelector('.thinking .think-body');
        return body ? {
          gap: Math.round(body.scrollHeight - body.clientHeight - body.scrollTop),
          follow: body._follow,
          thinkH: think ? Math.round(think.getBoundingClientRect().height) : 0,
        } : null;
      }));
    }
    check('a growing thinking row stays in view',
      growing.every((g) => g && g.follow !== false && g.gap < 40), JSON.stringify(growing));

    // A card the reader left open must still stop saying "working" once the turn
    // ends: pinned means "keep the body expanded", not "keep the live clock".
    await page.waitForFunction(
      () => !document.getElementById('composer').classList.contains('busy'),
      { timeout: 40000 },
    ).catch(() => {});
    await page.fill('#input', 'many tools please');
    await page.click('#send');
    await page.waitForTimeout(1800);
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
      () => !document.getElementById('composer').classList.contains('busy'),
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
      const el = document.querySelector('.turn-status.done .ts-time');
      return el ? el.textContent : '';
    });
    // Locale-independent: the turn label must end in a compact duration unit.
    check('worked label ends with a duration unit', /\d+[smhd]$|^Done$/.test(worked.trim()), JSON.stringify(worked));
    // A prompt taller than the viewport used to pin its own top and push the live
    // "Working" card below the fold for the whole turn. The status must be visible
    // from the first frame instead.
    await page.waitForFunction(
      () => !document.getElementById('composer').classList.contains('busy'),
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
      const uh = user ? user.getBoundingClientRect().height : 0;
      const r = head && head.getBoundingClientRect();
      return {
        promptTallerThanView: uh > tr.clientHeight,
        statusVisible: !!r && r.top >= 0 && r.top < innerHeight - 40,
        spacer: document.getElementById('turnSpacer')?.style.height || '0px',
      };
    });
    check('a prompt taller than the viewport keeps the status visible',
      tallStart.promptTallerThanView && tallStart.statusVisible, JSON.stringify(tallStart));
    check('a tall prompt reserves no reply spacer', parseFloat(tallStart.spacer) === 0,
      JSON.stringify(tallStart));
    // A short prompt must still pin at its top with room reserved below it.
    await page.waitForFunction(
      () => !document.getElementById('composer').classList.contains('busy'),
      { timeout: 40000 },
    ).catch(() => {});
    await page.fill('#input', 'short pin check');
    await page.click('#send');
    await page.waitForTimeout(500);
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
      () => !document.getElementById('composer').classList.contains('busy'),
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

  } finally {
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
