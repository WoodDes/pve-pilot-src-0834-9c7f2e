// Offline UI regression for large lists, delayed replies and updating market quotes.
import { strict as assert } from 'node:assert';
import { createRequire } from 'node:module';
import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { gunzipSync } from 'node:zlib';

const { chromium } = createRequire(import.meta.url)('playwright-core');
const dist = resolve(process.argv[2] || 'dist');
const catalog = JSON.parse(gunzipSync(readFileSync('tests/fixtures/weapon_catalog_20261210.json.gz')));
const browser = await chromium.launch({ channel: 'chrome', headless: true });
try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 840 } });
  page.setDefaultTimeout(8000);
  const errors = [];
  page.on('pageerror', e => { errors.push(e.message); console.error(e.message); });
  const alternate = { id: '6aa2d19ecff7211b380d9f6f', name: 'Альтернативная фигурка', shortName: 'Фигурка',
    enSlug: 'alternative-figure', category: 'barter', basePrice: 100000, avg24hPrice: 41000 };
  let sync = 0;
  await page.route('**/*', route => {
    const url = new URL(route.request().url());
    if (url.origin !== 'http://catalog.test') return route.abort();
    if (url.pathname === '/e2e-live-weapons.json') return route.fulfill({ json: catalog });
    if (url.pathname === '/e2e-live-market.json') {
      const figure = ++sync === 1 ? alternate : { ...alternate, basePrice: 120000, avg24hPrice: 26000 };
      const item = { ...alternate, id: 'other', name: 'Тестовый лот', minFleaLevel: 1, basePrice: 90000 };
      return route.fulfill({ json: { source: 'fixture', items: [figure, item] } });
    }
    const path = join(dist, url.pathname === '/' ? 'index.html' : url.pathname);
    return existsSync(path) ? route.fulfill({ path }) : route.fulfill({ status: 404 });
  });
  // Hold one real response until the user has edited the form.
  await page.addInitScript(() => {
    window.Worker = class extends Worker {
      constructor(...args) {
        super(...args);
        this.addEventListener('message', event => {
          if (event.data.type !== 'result' || window.releaseReply) return;
          event.stopImmediatePropagation();
          window.releaseReply = () => this.dispatchEvent(new MessageEvent('message', { data: event.data }));
        });
      }
    };
  });
  await page.goto('http://catalog.test/');
  await page.locator('[title^="Сборка "]').click();
  const cards = page.locator('.weapon-card');
  await cards.first().waitFor();
  console.log(`Initial cards: ${await cards.count()}/${catalog.weapons.length}`);
  const sweep = (viewport, selector) => viewport.evaluate(async (el, css) => {
    const seen = new Set();
    let peak = 0;
    el.scrollTop = 0;
    for (let i = 0; i < 200; ++i) {
      for (let j = 0; j < 4; ++j) await new Promise(requestAnimationFrame);
      const active = [...el.querySelectorAll(css)];
      if (!active.length) throw Error(`No results at ${el.scrollTop}`);
      peak = Math.max(peak, active.length);
      for (const node of active) seen.add(node.dataset.testid);
      const rows = [...el.querySelectorAll('.catalog-row')];
      for (let r = 1; r < rows.length; ++r) {
        const gap = rows[r].getBoundingClientRect().top - rows[r - 1].getBoundingClientRect().bottom;
        if (Math.abs(gap - 10) > 1) throw Error(`Unexpected row gap ${gap}`);
      }
      if (el.scrollHeight - el.scrollTop - el.clientHeight <= 1) break;
      el.scrollTop += el.clientHeight * 0.7;
    }
    return { ids: [...seen], peak };
  }, selector);
  const view = page.locator('.weapon-catalog-scroll');
  const groups = Map.groupBy(catalog.weapons, w => w.classKey);
  const expected = [...groups.values()].flat().map(item => `weapon-card-${item.id}`);
  for (const width of [1280, 860]) {
    await page.setViewportSize({ width, height: 840 });
    const grid = await sweep(view, '.weapon-card');
    assert.deepEqual(grid.ids, expected);
    assert(grid.peak < 55);
    console.log(`Width ${width}, all ${grid.ids.length} cards in order, peak ${grid.peak}`);
  }
  await page.setViewportSize({ width: 1280, height: 840 });
  await view.evaluate(el => { el.scrollTop = 0; });
  await page.getByTestId(expected[0]).waitFor();
  await cards.first().click();
  await page.getByTestId('autobuild-balanced').click();
  await page.waitForFunction(() => Boolean(window.releaseReply));
  await page.getByText('Снять всё', { exact: true }).click();
  await page.evaluate(() => window.releaseReply());
  await page.waitForFunction(() => document.querySelector('[data-testid="autobuild-panel"]').ariaBusy === 'false');
  assert.equal(await page.getByTestId('autobuild-validator-status').count(), 0, 'late result replaced a manual edit');
  console.log('Manual edit survived a late worker response');

  await page.getByText('Все стволы', { exact: true }).click();
  const { item, slot } = catalog.weapons.flatMap(item => item.slots.map(slot => ({ item, slot })))
    .sort((a, b) => b.slot.allowedItemIds.length - a.slot.allowedItemIds.length)[0];
  await page.getByTestId('weapon-search-input').fill(item.shortName);
  await page.getByTestId(`weapon-card-${item.id}`).click();
  await page.locator(`[data-slot-path="${slot.id}"]`).click();
  const modal = page.locator('.weapon-modal-table-wrap');
  await modal.locator('th').filter({ hasText: 'Название' }).click();
  const sorted = await sweep(modal, 'tr[data-testid]');
  const byId = new Map(catalog.mods.map(row => [row.id, row]));
  const matches = slot.allowedItemIds.map(id => byId.get(id)).filter(Boolean).sort((a, b) => a.name.localeCompare(b.name, 'ru'));
  assert.deepEqual(sorted.ids, matches.map(row => `mod-row-${row.id}`));
  assert(sorted.peak < 40);
  await page.getByTestId('weapon-mod-search').fill(matches.at(-1).shortName);
  await page.getByTestId(sorted.ids.at(-1)).waitFor();
  await page.keyboard.press('Escape');
  console.log(`Table sorting and filtering OK, ${sorted.ids.length} rows, peak ${sorted.peak}`);

  await page.locator('[title="Круг сектантов"]').click();
  const refresh = page.getByText('Обновить цены PvE', { exact: true });
  await refresh.click();
  await page.getByTestId('cultist-tab-recipes').click();
  await page.getByTestId('cultist-recipe-search').fill('alternative-figure');
  const recipe = page.locator('tr').filter({ hasText: 'Фигурка ЧВК Начало' });
  await recipe.getByText(/41\s*000/).waitFor();
  await recipe.getByText('В калькулятор').click();
  await page.getByTestId('cultist-matched-recipe').waitFor();
  const filled = page.locator('.cultist-slot.filled');
  await filled.first().locator('[title="Дублировать в свободный слот"]').click();
  await page.getByTestId('cultist-manual-add').click();
  const manual = await filled.last().textContent();
  await refresh.click();
  await filled.first().getByText(/26\s*000/).waitFor();
  assert.equal(await filled.count(), 3);
  for (const i of [0, 1]) assert.match(await filled.nth(i).textContent(), /120\s*000.*26\s*000/);
  assert.equal(await filled.last().textContent(), manual);
  for (const [target, count] of [[350, 4], [400, 5], [350, 4]]) {
    await page.getByTestId(`cultist-autopick-${target}k`).click();
    assert.equal(await filled.count(), count);
  }
  assert.deepEqual(errors, []);
  console.log('Recipe alternatives, manual input, refreshed prices and both targets OK');
} finally { await browser.close(); }
