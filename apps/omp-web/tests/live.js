#!/usr/bin/env node
// Live-server regressions: the failure modes that keep coming back when the
// transport is touched. A dropped socket, a second window on the same session,
// a child that cannot start, and the phone layout.
//   node apps/omp-web/tests/live.js
'use strict';
const { execSync, spawn } = require('child_process');
const path = require('path');
const fs = require('fs');
const os = require('os');
const net = require('net');

function resolvePlaywright() {
  const attempt = (spec) => { try { return require(spec); } catch { return null; } };
  if (process.env.PLAYWRIGHT_PATH) return attempt(process.env.PLAYWRIGHT_PATH);
  const direct = attempt('playwright');
  if (direct) return direct;
  try {
    const globalRoot = execSync('npm root -g', { encoding: 'utf8' }).trim();
    const nested = attempt(path.join(globalRoot, 'playwright'));
    if (nested) return nested;
    // A global CLI can carry playwright as its own dependency; without this the
    // browser checks silently SKIP on a machine that has one.
    for (const dir of fs.readdirSync(globalRoot)) {
      if (dir.startsWith('.')) continue;
      const dep = attempt(path.join(globalRoot, dir, 'node_modules', 'playwright'));
      if (dep) return dep;
    }
    return null;
  } catch { return null; }
}

const pw = resolvePlaywright();
if (!pw) {
  console.log('SKIP live: playwright not available (it is not a dependency of this repo)');
  process.exit(0);
}

const ROOT = path.join(__dirname, '..');
const BIN = process.env.OMP_WEB_BIN || path.join(ROOT, 'target/release/omp-web');
const FAKE = path.join(__dirname, 'fake-omp.js');
const SESSION_DIR = path.join(os.homedir(), '.omp/agent/sessions', `omp-web-live-${process.pid}-${Date.now()}`);
const TOKEN = 'live-test-token';

let failed = 0;
const check = (name, ok, detail) => {
  if (ok) console.log(`ok   ${name}`);
  else {
    failed += 1;
    console.log(`FAIL ${name}${detail ? `\n     ${detail}` : ''}`);
  }
};

async function boot(env = {}, cwd = '/tmp') {
  // A random port in 8900-8979 still collides with the server another check left
  // on a fixed 8913; ask the OS for a free one instead of guessing.
  const probe = net.createServer();
  await new Promise((resolve) => probe.listen(0, '127.0.0.1', resolve));
  const PORT = probe.address().port;
  await new Promise((resolve) => probe.close(resolve));
  const srv = spawn(BIN, ['--port', String(PORT), '--no-open', '--cwd', cwd], {
    env: {
      ...process.env,
      OMP_BIN: FAKE,
      OMP_E2E_SESSION_DIR: SESSION_DIR,
      OMP_WEB_TOKEN: TOKEN,
      ...env,
    },
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('server did not start')), 15000);
    srv.stdout.on('data', (c) => { if (String(c).includes('OMP_WEB_URL=')) { clearTimeout(timer); resolve(); } });
    srv.on('exit', (code) => reject(new Error(`server exited ${code}`)));
  });
  return { srv, url: `http://127.0.0.1:${PORT}/?token=${TOKEN}` };
}

const watchErrors = (page) => {
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  return errors;
};

const busy = (page) => page.evaluate(() => document.getElementById('composer').classList.contains('busy'));

(async () => {
  const browser = await pw.chromium.launch(process.env.PW_CHANNEL ? { channel: process.env.PW_CHANNEL } : {});
  const servers = [];
  try {
    /* 1. A dropped socket must reconnect and keep the running turn on screen. */
    const a = await boot();
    servers.push(a.srv);
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    const errors = watchErrors(page);
    await page.addInitScript(() => {
      const Native = window.WebSocket;
      window.__wsAll = [];
      const Wrapped = function (...args) {
        const ws = new Native(...args);
        window.__wsAll.push(ws);
        return ws;
      };
      Wrapped.prototype = Native.prototype;
      Object.defineProperty(Wrapped, 'OPEN', { value: 1 });
      window.WebSocket = Wrapped;
    });
    await page.goto(a.url);
    await page.waitForSelector('#input', { timeout: 15000 });
    await page.fill('#input', 'long many tools please');
    await page.click('#send');
    await page.waitForTimeout(2200);

    const before = await page.evaluate(() => ({
      sockets: window.__wsAll.length,
      user: document.querySelector('.msg.user')?.textContent || '',
      rows: document.querySelectorAll('.turn-activity .ta-body > *').length,
    }));
    check('a turn is running before the drop', before.sockets === 1 && /long many tools/.test(before.user), JSON.stringify(before));

    await page.evaluate(() => window.__wsAll[window.__wsAll.length - 1].close());
    await page.waitForTimeout(2600);
    const after = await page.evaluate(() => ({
      sockets: window.__wsAll.length,
      user: document.querySelector('.msg.user')?.textContent || '',
      users: document.querySelectorAll('.msg.user').length,
      rows: document.querySelectorAll('.turn-activity .ta-body > *').length,
      busy: document.getElementById('composer').classList.contains('busy'),
    }));
    check('a dropped socket reconnects', after.sockets >= 2, JSON.stringify(after));
    check('the transcript survives the drop', /long many tools/.test(after.user) && after.users === 1, JSON.stringify(after));
    check('the turn keeps running after the drop', after.busy && after.rows >= before.rows, JSON.stringify({ before, after }));

    await page.waitForFunction(
      () => !document.getElementById('composer').classList.contains('busy'),
      { timeout: 45000 },
    ).catch(() => {});
    check('the turn completes after the drop', !(await busy(page)), 'still busy');
    check('no page errors on reconnect', errors.length === 0, errors.join('; '));

    /* Layout invariants: the message column, the composer and the activity
          rows must share their edges, and icon-only controls must centre their
          glyph. These regressed silently before, so measure instead of eyeballing. */
    const aligned = await page.evaluate(() => {
      const R = (e) => e && e.getBoundingClientRect();
      const head = document.querySelector('.turn-activity .ta-head');
      const tool = document.querySelector('.tool-head');
      return {
        mdRight: Math.round(R(document.querySelector('.msg.assistant .md'))?.right || 0),
        composerRight: Math.round(R(document.getElementById('composer'))?.right || 0),
        mark: head ? Math.round(R(head.querySelector('.ts-mark'))?.left || 0) : null,
        glyph: tool ? Math.round(R(tool.querySelector('.tool-glyph'))?.left || 0) : null,
        // The completed card shows its work summary here; the turn clock lives
        // once in the footer, so this is the visible card text column.
        time: head ? Math.round(R(head.querySelector('.ts-summary') || head.querySelector('.ts-time'))?.left || 0) : null,
        name: tool ? Math.round(R(tool.querySelector('.tool .name'))?.left || 0) : null,
        controls: [...document.querySelectorAll('#composer .composer-btn, #composer .send, #composer .stop')]
          .map((e) => Math.round(e.getBoundingClientRect().width))
          .filter((w) => w > 0),
        off: [...document.querySelectorAll('.icon-btn, #composer .composer-btn, #composer .send, #composer .stop')]
          .flatMap((b) => {
            if ([...b.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim())) return [];
            const svg = b.querySelector('svg');
            if (!svg) return [];
            const br = b.getBoundingClientRect();
            const sr = svg.getBoundingClientRect();
            const dx = +(sr.left + sr.width / 2 - (br.left + br.width / 2)).toFixed(2);
            const dy = +(sr.top + sr.height / 2 - (br.top + br.height / 2)).toFixed(2);
            return Math.abs(dx) > 0.75 || Math.abs(dy) > 0.75 ? [{ cls: String(b.className), dx, dy }] : [];
          }),
      };
    });
    check('messages and the composer share one column',
      aligned.mdRight > 0 && Math.abs(aligned.mdRight - aligned.composerRight) <= 1, JSON.stringify(aligned));
    check('activity rows share the status glyph column',
      aligned.mark !== null && aligned.glyph !== null && Math.abs(aligned.mark - aligned.glyph) <= 1, JSON.stringify(aligned));
    check('activity rows share the text column',
      aligned.time !== null && aligned.name !== null && Math.abs(aligned.time - aligned.name) <= 1, JSON.stringify(aligned));
    check('composer controls share one size', new Set(aligned.controls).size === 1, JSON.stringify(aligned.controls));
    check('icon-only controls centre their glyph', aligned.off.length === 0, JSON.stringify(aligned.off));

    /* 2. Opening the same session from a second window must be refused, not
          spawn a second agent that writes the same transcript. */
    const page2 = await browser.newPage({ viewport: { width: 1280, height: 900 } });
    const errors2 = watchErrors(page2);
    await page2.goto(a.url);
    await page2.waitForSelector('#input', { timeout: 15000 });
    await page2.fill('#search', 'long many tools');
    await page2.waitForTimeout(600);
    const rows2 = await page2.$$('#sessionList .session');
    check('the running session is listed in the rail', rows2.length > 0, `${rows2.length} rows`);
    if (rows2.length) await rows2[0].click();
    await page2.waitForTimeout(1500);
    const dup = await page2.evaluate(() => ({
      text: document.body.textContent || '',
      busy: document.getElementById('composer').classList.contains('busy'),
    }));
    check('a second window cannot duplicate the session', /đang mở/.test(dup.text), dup.text.slice(0, 160));
    check('no page errors on the duplicate window', errors2.length === 0, errors2.join('; '));

    /* 3. The phone layout: nothing may overflow and the rail must open. */
    const phoneCtx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
    const phone = await phoneCtx.newPage();
    const errors3 = watchErrors(phone);
    await phone.goto(a.url);
    await phone.waitForSelector('#input', { timeout: 15000 });
    const layout = await phone.evaluate(() => {
      const r = document.getElementById('composerWrap')?.getBoundingClientRect();
      const send = document.getElementById('send').getBoundingClientRect();
      return {
        overflow: document.scrollingElement.scrollWidth - window.innerWidth,
        composer: !!r && r.top < window.innerHeight && r.bottom > 0,
        coarse: matchMedia('(pointer: coarse)').matches,
        send: [Math.round(send.width), Math.round(send.height)],
      };
    });
    check('the phone layout does not overflow', layout.overflow <= 0, JSON.stringify(layout));
    check('the composer is reachable on a phone', layout.composer, JSON.stringify(layout));
    check('touch controls meet the 44px target',
      layout.coarse && layout.send[0] >= 44 && layout.send[1] >= 44, JSON.stringify(layout));
    await phone.click('#mobileRail');
    await phone.waitForTimeout(400);
    const rail = await phone.evaluate(() => {
      const r = document.querySelector('.rail')?.getBoundingClientRect();
      return !!r && r.left >= -1 && r.width > 100;
    });
    check('the mobile rail opens', rail);
    check('no page errors on the phone', errors3.length === 0, errors3.join('; '));
    await phoneCtx.close();
    await page2.close();
    await page.close();

    /* 4. A child that cannot start must leave a retry path, never a dead composer.
          OMP_BIN must be a real file, so make the spawn fail on the cwd instead. */
    const b = await boot({}, '/nonexistent/omp-web-test-cwd');
    servers.push(b.srv);
    const bad = await browser.newPage({ viewport: { width: 900, height: 700 } });
    const errors4 = watchErrors(bad);
    await bad.goto(b.url);
    await bad.waitForSelector('#input', { timeout: 15000 });
    await bad.waitForTimeout(700);
    const hint = await bad.evaluate(() => document.getElementById('hintText').textContent);
    check('a failed spawn explains how to retry', /thử lại|retry/i.test(hint || ''), hint || '(empty)');
    await bad.fill('#input', 'hello');
    await bad.press('#input', 'Enter');
    await bad.waitForTimeout(700);
    const still = await bad.evaluate(() => ({
      hint: document.getElementById('hintText').textContent,
      users: document.querySelectorAll('.msg.user').length,
    }));
    check('Enter on a failed spawn retries instead of hanging', /thử lại|retry/i.test(still.hint || ''), JSON.stringify(still));
    check('no page errors on the failed spawn', errors4.length === 0, errors4.join('; '));
    await bad.close();

    /* 5. A child that exits right after `ready` (a refused resume: the session
          header is corrupt) must say why and offer a fresh chat, not strand the
          tab on "omp exited". */
    const refused = await boot({ OMP_BIN: path.join(ROOT, 'tests/fake-omp-exit.js') }, '/tmp');
    servers.push(refused.srv);
    const dead = await browser.newPage({ viewport: { width: 900, height: 700 } });
    const errors5 = watchErrors(dead);
    await dead.goto(refused.url);
    await dead.waitForSelector('#input', { timeout: 15000 });
    await dead.waitForSelector('.notice', { timeout: 15000 }).catch(() => {});
    const deadState = await dead.evaluate(() => ({
      notice: document.querySelector('.notice')?.textContent || '',
      retry: !!document.querySelector('.notice-retry'),
    }));
    check('a refused resume explains the real reason',
      /Cannot resume session/.test(deadState.notice), JSON.stringify(deadState));
    check('a dead child offers a fresh chat', deadState.retry, JSON.stringify(deadState));
    await dead.evaluate(() => document.querySelector('.notice-retry')?.click());
    await dead.waitForTimeout(800);
    const recovered = await dead.evaluate(() => ({
      retries: document.querySelectorAll('.notice-retry').length,
      composers: document.querySelectorAll('.composer').length,
    }));
    // The replacement child is the same failing stub, so its own notice is
    // expected; what matters is that the retry left a usable chat behind, not a
    // dead composer or a stack of half-open chats.
    check('the retry button starts a clean chat',
      recovered.retries >= 1 && recovered.composers === 1, JSON.stringify(recovered));
    check('no page errors on the refused resume', errors5.length === 0, errors5.join('; '));
    await dead.close();

    /* 6. A damaged session file (header record lost) is refused before a child
          is spawned, with the reason and a way out. */
    const corrupt = path.join(SESSION_DIR, 'corrupt-session.jsonl');
    fs.writeFileSync(corrupt, `${JSON.stringify({ type: 'custom', customType: 'session_exit' })}\n`);
    const c = await boot({}, '/tmp');
    servers.push(c.srv);
    const broken = await browser.newPage({ viewport: { width: 900, height: 700 } });
    const errors6 = watchErrors(broken);
    await broken.addInitScript((p) => {
      localStorage.setItem('omp-web-tabs-v1', JSON.stringify({ paths: [p], active: p }));
    }, corrupt);
    await broken.goto(c.url);
    await broken.waitForSelector('.notice', { timeout: 15000 }).catch(() => {});
    const brokenState = await broken.evaluate(() => ({
      notice: document.querySelector('.notice')?.textContent || '',
      retry: !!document.querySelector('.notice-retry'),
    }));
    check('a corrupt session is refused with its reason',
      /header/.test(brokenState.notice), JSON.stringify(brokenState));
    check('a corrupt session offers a fresh chat', brokenState.retry, JSON.stringify(brokenState));
    check('no page errors on the corrupt session', errors6.length === 0, errors6.join('; '));
    await broken.close();

    /* 7. A chat that never wrote its file (fresh chat, then reload) is missing,
          not corrupt: the notice must not claim a damaged header. */
    const ghostPath = path.join(SESSION_DIR, 'never-written.jsonl');
    const g = await boot({}, '/tmp');
    servers.push(g.srv);
    const ghost = await browser.newPage({ viewport: { width: 900, height: 700 } });
    const errors7 = watchErrors(ghost);
    await ghost.addInitScript((p) => {
      localStorage.setItem('omp-web-tabs-v1', JSON.stringify({ paths: [p], active: p }));
    }, ghostPath);
    await ghost.goto(g.url);
    await ghost.waitForSelector('.notice', { timeout: 15000 }).catch(() => {});
    await ghost.waitForTimeout(800);
    const ghostState = await ghost.evaluate(() => ({
      notice: document.querySelector('.notice')?.textContent || '',
      retry: !!document.querySelector('.notice-retry'),
      ready: !!document.querySelector('#composer:not(.busy)') && !document.getElementById('hintText')?.textContent.includes('khôi phục'),
      hint: document.getElementById('hintText')?.textContent || '',
    }));
    // A chat that never hit the disk was empty, so it restarts silently rather
    // than showing an error the user cannot act on.
    check('an unsaved chat is not reported as corrupt',
      !/header/.test(ghostState.notice), JSON.stringify(ghostState));
    check('an unsaved chat recovers without an error notice',
      ghostState.notice === '' && ghostState.ready, JSON.stringify(ghostState));
    check('no page errors on the unsaved chat', errors7.length === 0, errors7.join('; '));
    await ghost.close();

    /* 8. Opening the rail's synthetic row for a live chat must focus that tab,
          not resume a `live:<id>` pseudo-path as if it were a session file. */
    const p2 = await browser.newPage({ viewport: { width: 1100, height: 800 } });
    const errors8 = watchErrors(p2);
    await p2.goto(a.url);
    await p2.waitForSelector('#input', { timeout: 15000 });
    await p2.waitForTimeout(600);
    await p2.evaluate(() => document.getElementById('newBtn').click());
    await p2.waitForTimeout(500);
    await p2.fill('#input', 'long many tools please');
    await p2.click('#send');
    await p2.waitForTimeout(700);

    // One chat is on screen at a time, but a replying chat keeps running while
    // another is opened: it must stay in the rail with its live badge, then be
    // reachable again through its own row.
    await p2.evaluate(() => document.getElementById('newBtn').click());
    await p2.waitForTimeout(700);
    const split = await p2.evaluate(() => ({
      live: document.getElementById('railLive').textContent,
      running: document.querySelectorAll('.session.running').length,
      busy: document.getElementById('composer').classList.contains('busy'),
    }));
    check('opening another chat leaves the replying one running in the rail',
      !!split.live && split.running >= 1 && !split.busy, JSON.stringify(split));
    const clickedLive = await p2.evaluate(() => {
      const rows = [...document.querySelectorAll('.session')];
      const live = rows.find((r) => r.classList.contains('running'));
      if (!live) return false;
      live.querySelector('.session-main')?.click();
      return true;
    });
    await p2.waitForTimeout(900);
    const liveOpen = await p2.evaluate(() => ({
      notices: [...document.querySelectorAll('.notice')].map((n) => n.textContent),
      text: [...document.querySelectorAll('.msg.user .bubble')].map((m) => m.textContent).join(' '),
    }));
    check('the live rail row exists while a chat runs', clickedLive);
    check('opening a live rail row returns to that chat instead of resuming a pseudo-path',
      clickedLive && liveOpen.notices.length === 0 && /long many tools please/.test(liveOpen.text),
      JSON.stringify(liveOpen));
    check('no page errors on the live rail row', errors8.length === 0, errors8.join('; '));
    await p2.close();

    /* 9. Shortcuts must match the physical key: on macOS Option+N yields a dead
          `e.key`, so a handler comparing letters silently never fires. */
    const p9 = await browser.newPage({ viewport: { width: 1100, height: 800 } });
    const errors9 = watchErrors(p9);
    await p9.goto(a.url);
    await p9.waitForSelector('#input', { timeout: 15000 });
    await p9.waitForTimeout(500);
    await p9.fill('#input', 'unsent draft');
    const chords = await p9.evaluate(async () => {
      const press = (init) => document.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init }));
      // Option+N on a Mac keyboard: physical KeyN, composed (dead) key.
      press({ key: 'Dead', code: 'KeyN', altKey: true });
      await new Promise((r) => setTimeout(r, 400));
      const afterAlt = document.getElementById('input').value;
      press({ key: ',', code: 'Comma', altKey: true });
      await new Promise((r) => setTimeout(r, 300));
      const modal = !document.getElementById('settingsPage').classList.contains('hidden');
      document.getElementById('settingsBack')?.click();
      return { afterAlt, modal };
    });
    check('Option+letter fires the shortcut even when e.key is composed',
      chords.afterAlt === '', JSON.stringify(chords));
    check('Option-comma opens settings', chords.modal, JSON.stringify(chords));
    const metaChord = await p9.evaluate(async () => {
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', bubbles: true, cancelable: true }));
      await new Promise((r) => setTimeout(r, 300));
      const closed = document.getElementById('settingsPage').classList.contains('hidden');
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Dead', code: 'KeyO', metaKey: true, bubbles: true, cancelable: true }));
      await new Promise((r) => setTimeout(r, 400));
      const folder = !!document.querySelector('.modal');
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', bubbles: true, cancelable: true }));
      return { closed, folder };
    });
    check('Cmd+letter works too (the modifier users on macOS reach for)',
      metaChord.closed && metaChord.folder, JSON.stringify(metaChord));
    check('no page errors on the shortcuts', errors9.length === 0, errors9.join('; '));
    await p9.close();
  } finally {
    await browser.close();
    for (const s of servers) s.kill('SIGTERM');
    fs.rmSync(SESSION_DIR, { recursive: true, force: true });
  }
  console.log(failed ? `\n${failed} failed` : '\nall live checks passed');
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
