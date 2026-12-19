// Run after npm run build with playwright-core available via NODE_PATH.
import { strict as assert } from 'node:assert';
import { createRequire } from 'node:module';
import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

const { chromium } = createRequire(import.meta.url)('playwright-core');
const dist = resolve('dist');
const catalog = JSON.parse(readFileSync('src/data/seed_catalog_ru.json', 'utf8'));
const browser = await chromium.launch({ channel: 'chrome', headless: true });
try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 840 } });
  page.setDefaultTimeout(6000);
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.route('**/*', route => {
    const url = new URL(route.request().url());
    if (url.origin !== 'http://localhost:48932') return route.abort();
    const path = join(dist, url.pathname === '/' ? 'index.html' : url.pathname);
    return existsSync(path) ? route.fulfill({ path }) : route.fulfill({ status: 404 });
  });
  const journal = page.locator('[title="Журнал квестов"]');
  const view = page.locator('.journal-viewport');
  const search = page.getByLabel('Поиск по квестам');
  const cards = view.locator('.quest-card');
  const waitLayout = () => page.evaluate(async () => {
    for (let i = 0; i < 6; i++) await new Promise(requestAnimationFrame);
  });
  const topQuest = () => view.evaluate(el => {
    const y = el.getBoundingClientRect().top;
    const row = [...el.querySelectorAll('.journal-row')].find(r => r.getBoundingClientRect().bottom > y);
    return [row.querySelector('.quest-card').dataset.taskId, Math.round(row.getBoundingClientRect().top - y)];
  });
  await page.goto('http://localhost:48932/');
  await journal.click();
  await cards.first().waitFor();
  await waitLayout();
  assert((await cards.count()) < 30);
  // A new filter may keep the exact same first rows and DOM nodes.
  await page.getByLabel('Торговец', { exact: true }).selectOption(catalog.tasks[0].trader.name);
  await waitLayout();
  const checkSpacing = async () => {
    const gaps = await view.evaluate(el => {
      const rows = [...el.querySelectorAll('.journal-row')];
      return rows.slice(1).map((row, i) => row.getBoundingClientRect().top - rows[i].getBoundingClientRect().bottom);
    });
    assert(gaps.length && gaps.every(g => Math.abs(g - 10) <= 1), `Row spacing ${gaps}`);
  };
  await checkSpacing();
  await page.getByLabel('Торговец', { exact: true }).selectOption('all');
  await waitLayout();
  await checkSpacing();
  const firstCheck = cards.first().getByRole('checkbox').first();
  await firstCheck.focus();
  await page.keyboard.press('Space');
  assert(await firstCheck.isChecked());
  await view.evaluate(el => { el.scrollTop = 9000; });
  await waitLayout();
  assert(await firstCheck.evaluate(el => el === document.activeElement));
  const anchor = await topQuest();
  await page.locator('[title="Карта"]').click();
  await journal.click();
  await cards.first().waitFor();
  await waitLayout();
  const restored = await topQuest();
  assert.equal(restored[0], anchor[0], 'top quest on tab return');
  assert(Math.abs(restored[1] - anchor[1]) < 3, `offset ${anchor[1]} -> ${restored[1]}`);
  console.log('Focus, checkbox and tab return OK');

  await search.fill('благодарность');
  assert.equal(await cards.first().getAttribute('data-task-id'), catalog.tasks[0].id);
  assert(await firstCheck.isChecked());
  await page.getByLabel('Торговец', { exact: true }).selectOption(catalog.tasks[0].trader.name);
  await page.getByLabel('Локация', { exact: true }).selectOption('woods');
  await cards.first().locator('select').selectOption('completed');
  await page.getByLabel('Статус квестов').selectOption('completed');
  await page.locator('[title="Карта"]').click();
  await journal.click();
  assert.equal(await search.inputValue(), 'благодарность');
  assert.equal(await cards.count(), 1);
  await search.fill('нетТакогоКвеста');
  await page.getByText('Квестов по выбранным фильтрам нет.').waitFor();
  const jump = async name => {
    await page.keyboard.press('Control+k');
    await page.locator('.modal-header input').fill(name);
    await page.locator('.search-result-row').filter({ has: page.getByText(name, { exact: true }) })
      .getByText('В журнал', { exact: true }).click();
    await page.waitForFunction(label => document.activeElement?.getAttribute('aria-label') === label, name);
    await waitLayout();
    assert(await view.evaluate(el => {
      const rect = document.activeElement.getBoundingClientRect();
      const box = el.getBoundingClientRect();
      return rect.top >= box.top - 2 && rect.top < box.bottom;
    }));
  };
  await jump('Коллекционер');
  const long = page.getByRole('listitem', { name: 'Коллекционер', exact: true });
  const toggle = long.locator('.journal-objectives');
  assert.equal(await long.getByRole('checkbox').count(), 44);
  await toggle.click();
  await waitLayout();
  assert.equal(await long.getByRole('checkbox').count(), 0);
  await toggle.press('Enter');
  await waitLayout();
  assert.equal(await long.getByRole('checkbox').count(), 44);
  await jump(catalog.tasks.at(-1).name);
  await jump(catalog.tasks.at(-1).name);
  console.log('Filters, repeat Ctrl+K and long rows OK');

  await search.focus();
  for (const [width, columns] of [[720, 1], [960, 2], [1280, 3], [1680, 4]]) {
    await page.setViewportSize({ width, height: 840 });
    await waitLayout();
    assert.equal(await view.locator('.journal-row').first().locator('.quest-card').count(), columns);
    assert(await view.evaluate(el => el.scrollWidth === el.clientWidth));
    await checkSpacing();
  }
  await page.setViewportSize({ width: 1280, height: 840 });
  await waitLayout();
  const sweep = await view.evaluate(async el => {
    const seen = new Set();
    let peak = 0;
    el.scrollTop = 0;
    for (let i = 0; i < 400; i++) {
      for (let frame = 0; frame < 3; frame++) await new Promise(requestAnimationFrame);
      const rows = [...el.querySelectorAll('.journal-row')];
      const cards = [...el.querySelectorAll('.quest-card')];
      peak = Math.max(peak, cards.length);
      if (!cards.length) throw Error(`Empty screen at ${el.scrollTop}`);
      for (const card of cards) seen.add(card.dataset.taskId);
      for (let j = 1; j < rows.length; j++) {
        const gap = rows[j].getBoundingClientRect().top - rows[j - 1].getBoundingClientRect().bottom;
        if (Math.abs(gap - 10) > 1) throw Error(`Row ${rows[j].dataset.index}, gap ${gap}`);
      }
      if (el.scrollTop + el.clientHeight >= el.scrollHeight - 1) break;
      el.scrollTop += 0.8 * el.clientHeight;
    }
    return { ids: [...seen], peak };
  });
  assert.deepEqual(sweep.ids, catalog.tasks.map(t => t.id));
  assert(sweep.peak < 36);
  console.log(`All ${sweep.ids.length} tasks in order, up to ${sweep.peak} mounted`);

  const download = page.waitForEvent('download');
  await page.getByText('Экспорт JSON', { exact: true }).click();
  const json = readFileSync(await (await download).path(), 'utf8');
  const saved = JSON.parse(json);
  assert(saved.completedObjectiveIds.includes(catalog.tasks[0].objectives[0].id));
  assert(saved.completedQuestIds.includes(catalog.tasks[0].id));
  const upload = page.locator('.journal-page input[type=file]');
  const file = { name: 'quests.json', mimeType: 'application/json' };
  await upload.setInputFiles({ ...file, buffer: Buffer.alloc(2097153) });
  await page.getByRole('alert').filter({ hasText: '2 МиБ' }).waitFor();
  await upload.setInputFiles({ ...file, buffer: Buffer.from(JSON.stringify({ ...saved, playerLevel: 21 })) });
  await page.waitForFunction(() => document.querySelector('.filters-bar input[type=number]').value === '21');
  const zoneTask = structuredClone(catalog.tasks[0]);
  zoneTask.map = null;
  zoneTask.objectives = [{ ...zoneTask.objectives[0], maps: [], zones: [{ map: catalog.tasks[0].map }] }];
  await page.evaluate(data => localStorage.setItem('tarkov_pve_pilot_catalog', JSON.stringify(data)),
    { ...catalog, tasks: [zoneTask] });
  await page.reload();
  await journal.click();
  await page.getByLabel('Локация', { exact: true }).selectOption('woods');
  await cards.first().waitFor();
  assert.equal(await cards.count(), 1);
  await page.getByLabel('Локация', { exact: true }).selectOption('customs');
  await page.getByText('Квестов по выбранным фильтрам нет.').waitFor();
  assert.deepEqual(errors, []);
  console.log('Download, import, file limit and zone-only filter OK');
} finally { await browser.close(); }
