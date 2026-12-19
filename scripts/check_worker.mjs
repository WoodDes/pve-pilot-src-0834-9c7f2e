// Run after npm run build with playwright-core on NODE_PATH. Uses the real 90 s idle timer.
import { strict as assert } from 'node:assert';
import { once } from 'node:events';
import { createRequire } from 'node:module';
import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';

const { chromium } = createRequire(import.meta.url)('playwright-core');
const dist = resolve('dist');
const browser = await chromium.launch({ channel: 'chrome', headless: true });
try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 840 } });
  page.setDefaultTimeout(15000);
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  page.on('console', msg => { if (msg.text().includes('fallback to sync')) errors.push(msg.text()); });
  await page.route('**/*', route => {
    const url = new URL(route.request().url());
    if (url.origin !== 'http://worker.test') return route.abort();
    const path = join(dist, url.pathname === '/' ? 'index.html' : url.pathname);
    return existsSync(path) ? route.fulfill({ path }) : route.fulfill({ status: 404 });
  });
  await page.goto('http://worker.test/');
  const start = page.getByTestId('autobuild-balanced');
  const status = page.getByTestId('autobuild-validator-status');
  let starts = 0;
  page.on('worker', () => { starts++; });
  await page.locator('[title^="Сборка "]').click();
  await page.locator('.weapon-card').first().click();
  await start.waitFor();
  assert.equal(starts, 0);
  const run = async () => {
    const prev = await status.count() ? await status.getAttribute('data-run-seq') : null;
    const worker = page.waitForEvent('worker');
    await start.click();
    const current = await worker;
    await page.waitForFunction(last => {
      const el = document.querySelector('[data-testid="autobuild-validator-status"]');
      return el && el.dataset.runSeq !== last && el.dataset.engine === 'worker';
    }, prev);
    assert.equal(page.workers().length, 1);
    return current;
  };
  const first = await run();
  const t = Date.now();
  await once(first, 'close', { signal: AbortSignal.timeout(105000) });
  assert.equal(page.workers().length, 0);
  assert(Date.now() - t >= 89000, 'worker exited too early');
  console.log(`No worker on open, one on demand, closed after ${Date.now() - t} ms`);
  const second = await run();
  assert.equal(starts, 2);
  const closed = once(second, 'close', { signal: AbortSignal.timeout(15000) });
  await page.evaluate(() => {
    document.querySelector('[data-testid="autobuild-balanced"]').click();
    document.querySelector('[title="Карта"]').click();
  });
  await closed;
  await page.locator('.leaflet-container').waitFor();
  assert.equal(page.workers().length, 0);
  await page.locator('[title^="Сборка "]').click();
  await page.locator('.weapon-card').first().click();
  await start.waitFor();
  assert.equal(page.workers().length, 0);
  const third = await run();
  assert.equal(starts, 3);
  const stopped = once(third, 'close', { signal: AbortSignal.timeout(15000) });
  await page.locator('[title="Карта"]').click();
  await stopped;
  assert.equal(page.workers().length, 0);
  assert.deepEqual(errors, []);
  console.log('Worker stopped during an outstanding request, restarted cleanly and stopped when idle');
} finally { await browser.close(); }
