// Run from the project root after npm run build. Optional tools: playwright-core and Chrome.
// Uses only the bundled seed data. The Windows metric needs 64-bit Python and Win 11 22H2+.
import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { strict as assert } from 'node:assert';

const { chromium } = createRequire(import.meta.url)('playwright-core');
const dist = resolve(process.argv[2] || 'dist');
assert(existsSync(join(dist, 'index.html')), 'Build the frontend first');

async function privateWorkingSet(cdp) {
  if (process.platform !== 'win32') return null;
  const { processInfo } = await cdp.send('SystemInfo.getProcessInfo');
  // PROCESS_MEMORY_COUNTERS_EX2 on Win64. Discard a partial sum if any PID is inaccessible.
  const script = `import ctypes as c, sys
assert c.sizeof(c.c_void_p) == 8
k=c.windll.kernel32
k.OpenProcess.restype=c.c_void_p
total=0
for pid in sys.argv[1:]:
    p=c.c_void_p(k.OpenProcess(0x1000,False,int(pid)))
    assert p.value
    counters=(c.c_size_t*12)()
    try:
        assert c.windll.psapi.GetProcessMemoryInfo(p,c.byref(counters),c.sizeof(counters))
        assert counters[10] > 0
        total+=counters[10]
    finally: k.CloseHandle(p)
print(round(total/1048576,2))`;
  try {
    return Number(execFileSync('python', ['-c', script, ...processInfo.map(p => String(p.id))]));
  } catch { return null; }
}

async function sample() {
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 1280, height: 840 } });
    const cdp = await page.context().newCDPSession(page);
    const browserCdp = await browser.newBrowserCDPSession();
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    await page.route('**/*', route => {
      const url = new URL(route.request().url());
      if (url.origin !== 'http://journal.test') return route.abort();
      const path = join(dist, url.pathname === '/' ? 'index.html' : url.pathname);
      return existsSync(path) ? route.fulfill({ path }) : route.fulfill({ status: 404 });
    });
    await page.goto('http://journal.test/');
    await page.locator('[title="Журнал квестов"]').waitFor();
    const openMs = await page.evaluate(async () => {
      const start = performance.now();
      document.querySelector('[title="Журнал квестов"]').click();
      while (!document.querySelector('.journal-grid .quest-card')) {
        if (performance.now() - start > 10000) throw Error('Journal timed out');
        await new Promise(requestAnimationFrame);
      }
      await new Promise(requestAnimationFrame);
      return Math.round(performance.now() - start);
    });
    await cdp.send('HeapProfiler.collectGarbage');
    const heap = await cdp.send('Runtime.getHeapUsage');
    const counts = await page.evaluate(() => ({
      cards: document.querySelectorAll('.journal-grid .quest-card').length,
      elements: document.getElementsByTagName('*').length,
    }));
    const privateWS = await privateWorkingSet(browserCdp);
    const inputMs = await page.evaluate(async () => {
      const field = document.querySelector('.filters-bar input[placeholder]');
      const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
      const samples = [];
      for (const text of ['п', 'пр', 'пра', 'прап', 'пра', 'пр', 'п', '']) {
        await new Promise(requestAnimationFrame);
        const start = performance.now();
        set.call(field, text);
        field.dispatchEvent(new Event('input', { bubbles: true }));
        await new Promise(requestAnimationFrame);
        document.querySelector('.journal-grid').getBoundingClientRect();
        samples.push(Math.round(performance.now() - start));
      }
      return samples;
    });
    assert.deepEqual(errors, []);
    return { chrome: browser.version(), ...counts, heapMiB: +(heap.usedSize / 1048576).toFixed(2),
      privateWsMiB: privateWS, openMs, inputMs };
  } finally { await browser.close(); }
}

for (let i = 0; i < Number(process.argv[3] || 3); i++) console.log(JSON.stringify(await sample()));
