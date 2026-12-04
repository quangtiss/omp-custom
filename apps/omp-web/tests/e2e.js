#!/usr/bin/env node
// Browser end-to-end check: boots the real server against tests/fake-omp.js and
// asserts the rendered transcript. Playwright is not a repo dependency: when it
// cannot be resolved the check is skipped instead of failing.
//   node apps/omp-web/tests/e2e.js
'use strict';
const { execSync, spawn } = require('child_process');
const path = require('path');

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
      OMP_WEB_TOKEN: TOKEN,
      OMP_WEB_DEV_ASSETS: '1',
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

    const worked = await page.evaluate(() => {
      const el = document.querySelector('.turn-status.done .ts-time');
      return el ? el.textContent : '';
    });
    // Locale-independent: the turn label must end in a compact duration unit.
    check('worked label ends with a duration unit', /\d+[smhd]$|^Done$/.test(worked.trim()), JSON.stringify(worked));
  } finally {
    await browser.close();
    srv.kill('SIGTERM');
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
