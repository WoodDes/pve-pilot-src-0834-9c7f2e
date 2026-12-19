// Run with playwright-core on NODE_PATH after npm run build.
// Pass --measure or --memory [dist] to collect the same counters on an older build.
import { strict as assert } from 'node:assert';
import { existsSync, readFileSync, readdirSync, statSync, mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';

const { chromium } = createRequire(import.meta.url)('playwright-core');
const measure = process.argv[2] === '--measure';
const memory = process.argv.includes('--memory');
const dist = resolve(process.argv.slice(2).find(arg => !arg.startsWith('--')) || 'dist');
const catalog = JSON.parse(readFileSync('src/data/seed_catalog_ru.json', 'utf8'));
const task = catalog.tasks.find(t => t.map?.normalizedName === 'customs' && t.objectives[0].zones?.length);
const exit = catalog.maps.find(m => m.normalizedName === 'customs').extracts.find(e => e.position);

const layer = (page,key)=>page.locator('.pilot-layer-pill[data-layer="'+key+'"]');
async function setLayer(page,key,on){
  const button=layer(page,key);await button.waitFor();
  if((await button.getAttribute("aria-pressed"))!==String(on))await button.click();
  assert.equal(await button.getAttribute("aria-pressed"),String(on));
}

// Only the IPC bridge and the background are simulated. Use the bundled app, Leaflet and seed catalog.
function mockDesktop({ taskId, objectiveId, memory, gameTest, reduced }) {
  const callbacks = new Map();
  const listeners = new Map();
  let progress = { activeQuestIds: [taskId], completedQuestIds: [], completedObjectiveIds: [], playerLevel: 3 };
  const slots = ['a', 'b'].map(c => ({ profileId: c.repeat(24), wipe: 20240101 }));
  window.savedSettings = [];
  window.signals = { minimized: false, raidActive: gameTest };
  window.syncRequests = [];
  window.reads = { weapons: 0, market: 0 };
  const market = label => ({ source: 'test', updatedAt: '', items: [{
    id: 'x', name: label, shortName: label, width: 1, height: 1, enSlug: 'test', category: 'test',
    pricePerSlot: 1, noFlea: false, fleaPrice: 1,
  }] });
  const mapLayers = Object.fromEntries(['extractsPmc', 'extractsScav', 'extractsShared', 'transits', 'btrStops', 'spawnsPmc',
    'spawnsScav', 'spawnsBossSniper', 'locks', 'quests', 'userMarkers', 'playerTrail', 'showRoute'].map(k => [k, true]));
  window.emit = (event, payload) => callbacks.get(listeners.get(event))({ event, payload });
  window.__TAURI_EVENT_PLUGIN_INTERNALS__ = { unregisterListener: event => listeners.delete(event) };
  window.__TAURI_INTERNALS__ = {
    metadata: {
      currentWindow: { label: 'main' },
      currentWebview: { label: 'main', windowLabel: 'main' },
    },
    convertFileSrc: path => path,
    transformCallback(fn) {
      const id = callbacks.size + 1;
      callbacks.set(id, fn);
      return id;
    },
    async invoke(cmd, args) {
      switch (cmd) {
        case 'get_bootstrap_state':
          if(window.fixtureBoot082)progress=(await window.fixtureBoot082()).questProgress;
          window.deferredMarket = args?.deferMarket;
          window.L.Map.addInitHook(function () { window.map = this; });
          return {
            settings: { compactMode: true, autoCenter: false, autoFloor: true, mapLayers, mapOpacity: 0.85,
              gameModeEnabled: reduced, autoGameModeOnMinimize: gameTest, autoGameModeOnRaid: gameTest,
              eftLogsDir: '', screenshotsDir: 'mock', cleanupFolder: 'mock', autoCleanScreenshots: true,
              ocrHotkey: '', ocrToastDurationSec: 4, deleteDelayMs: 250,
              globalHotkey: '', spotlightHotkey: '', mapModeHotkey: '', clickThroughHotkey: '',
              mapHoldEnabled: true, mapHoldKeyScan: 0x23, mapHoldDelayMs: 800, mapPinButton: 'left' },
            watcherStatus: {}, detectedPaths: {}, questProgress: progress, marketStale: gameTest,
            pinOverrides: { [`${taskId}:${objectiveId}`]: { mapKey: 'customs', floorName: '2nd Floor', x: 200, y: 4, z: 150 } },
            userMarkers: [{ id: 'test', title: 'Метка', note: '', color: '#ffffff', x: 40, z: 20, mapKey: 'customs' }],
            ...(window.fixtureBoot082?await window.fixtureBoot082():{}),
            customMaps: [{ id: 'cal', mapKey: 'customs', title: 'PNG', imageWidth: 1200, imageHeight: 800,
              scaleX: 2, offsetX: 600, scaleY: -1, offsetY: 400, rotationDeg: 90 }],
          };
        case 'plugin:event|listen':
          if (listeners.has(args.event)) throw Error(`Duplicate subscription ${args.event}`);
          listeners.set(args.event, args.handler);
          return args.handler;
        case 'take_quest_warnings': return [];
        case 'plugin:event|unlisten': return callbacks.delete(args.eventId);
        case 'get_keyboard_layout': return 'RU';
        case 'get_ocr_toast_payload': return {
          nonce: 1, found: true, confidence: { level: 'medium', score: 0.85 },
          item: {
            name: 'Сверхдлинноеназвание'.repeat(12), width: 2, height: 3,
            fleaPrice: 1200000, avg24hPrice: 1200000, lastLowPrice: 980000, lastOfferCount: 140,
            pricePerSlot: 200000, bestTraderName: 'Миротворец', bestTraderPrice: 700000,
            buyFromTrader: { traderName: 'Миротворец', minTraderLevel: 4, priceRub: 1000000 },
          },
          hint: 'Проверьте название предмета',
        };
        case 'get_ocr_languages': if(window.mtaError)throw Error('WinRT MTA synthetic'); return { supported: false };
        case 'read_quest_progress': window.progressReads = (window.progressReads || 0) + 1; return progress;
        case 'save_quest_progress': {
          progress = args.progress;
          const response = progress;
          if (window.delaySave) await new Promise(resolve => { window.finishSave = resolve; });
          return response;
        }
        case 'list_quest_profiles': return slots;
        case 'select_quest_profile': return progress = { ...progress, profileSlot: args.slot, playerLevel: args.slot ? 17 : 3 };
        case 'import_quest_progress': return progress = JSON.parse(args.rawJson);
        case 'set_map_mode_window': return false;
        case 'list_progress_snapshots': return [];
        case 'read_item_stock': return window.fixtureBoot082?{part:{fir:0,regular:1}}:{};
        case 'read_needed_preferences': return {levels:{'5d494a445b56502f18c98a10':1,work:2},choices:{}};
        case 'read_barter_slice': return {updatedAt:new Date().toISOString(),barters:[{id:'plain',trader:'Механик',minTraderLevel:1,offered:{item:'output',count:1},required:[{item:'part',count:2}]},{id:'tag',trader:'Механик',minTraderLevel:1,offered:{item:'output',count:1},required:[{item:'part',count:1,minLevel:25}]}]};
        case 'get_ocr_overrides': return [];
        case 'get_catalog_freshness': return undefined;
        case 'get_market_dictionary_metadata': window.dictionaryReads = (window.dictionaryReads || 0) + 1; return { items: [{id:'x', name:'Название для OCR'}], updatedAt:'2026-12-10T12:00:00Z' };
        case 'get_game_mode_signals': return { ...window.signals };
        case 'list_raid_history': return window.fixtureRaid083?window.fixtureRaid083():[];
        case 'annotate_raid': if(window.fixtureAnnotate083)return window.fixtureAnnotate083(args); throw Error('test fixture required');
        case 'save_weapon_builds':
        case 'save_cultist_state':
          return new Promise((resolve,reject) => {
            window.pendingCollection = {cmd,args};
            window.finishCollection = ok => {
              delete window.pendingCollection;
              if (ok) resolve();
              else reject(Error('QA отказ записи'));
            };
          });
        case 'get_weapon_catalog':
          ++window.reads.weapons;
          if (window.delayWeapons) await new Promise(resolve => { window.finishWeapons = resolve; });
          return { catalog: window.fixtureWeapons083?await window.fixtureWeapons083():null, stale: false };
        case 'get_cached_market': {
          ++window.reads.market;
          const snapshot = window.marketLabel;
          if (window.delayMarket) await new Promise(resolve => { window.finishMarket = resolve; });
          return window.fixtureMarket082?window.fixtureMarket082():snapshot ? market(snapshot) : null;
        }
        case 'sync_market_prices':
          window.syncRequests.push(args);
          window.marketLabel = 'Обновлено';
          return args.deferMarket ? { count: 1 } : market(window.marketLabel);
        case 'get_map_stashes': window.stashCalls=(window.stashCalls||0)+1; if(window.deferStash) await new Promise(r=>window.releaseStash=r); if(window.rejectStash)throw Error('Нет локальных данных'); return window.testStash(args.mapId);
        case 'get_map_svg':
          if(window.fixtureSvg)return window.fixtureSvg(args.mapKey);
          if (window.delaySvg) await new Promise(resolve => { window.finishSvg = resolve; });
          if (memory && args.mapKey === 'streets-of-tarkov') {
            const floors = ['Ground_Level', 'Second_Floor', 'Third_Floor', 'Fourth_Floor', 'Fifth_Floor', 'Underground_Level'];
            const paths = Array.from({ length: 5000 }, (_, i) => `    <path d="M${i % 100} ${Math.floor(i / 100)}h1v1z"/>`).join('\n');
            return '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 50">\n' +
              floors.map(id => `  <g id="${id}">\n${paths}\n  </g>`).join('\n') + '\n</svg>';
          }
          if (window.realMap) return window.realMap;
          return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 200">
          <style>.land {fill:#1f5054}</style>
          <g id="Ground_Level" data-map="${args.mapKey}"><rect class="land" width="100" height="100"/></g><g id="Second_Floor"/></svg>`;
        case 'resolve_map_image': return 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
        case 'save_settings':
          if (window.delaySettings) await new Promise(resolve => { window.finishSettings = resolve; });
          if (window.rejectSettings) throw 'Диск заполнен';
          window.savedSettings.push(args.settings);
          return {};
        case 'set_active_map': window.activeMap = args; return;
        case 'close_spotlight': case 'save_user_markers': return;
        case 'set_map_mini_dragging': window.miniDraggingCalls = (window.miniDraggingCalls || 0) + 1; return;
        case 'update_map_mini_bounds':
          window.savedMiniBounds = args;
          return {
            top: args.top,
            left: args.left,
            width: args.width,
            height: args.height,
            right: Math.max(0, 1920 - args.left - args.width),
            bottom: Math.max(0, 1080 - args.top - args.height),
            targetWidth: 1920,
            targetHeight: 1080,
            dx: args.left + args.width * 0.5 - 960,
            dy: args.top + args.height * 0.5 - 540,
          };
        case 'pin_map_hold': window.pinMapHoldCalls = (window.pinMapHoldCalls || 0) + 1; return;
        case 'exit_map_hold': window.exitMapHoldCalls = (window.exitMapHoldCalls || 0) + 1; return;
        default: throw Error(`Unexpected IPC ${cmd}`);
      }
    },
  };
  window.framesDone = async (n = 3) => { for (let i = 0; i < n; i++) await new Promise(requestAnimationFrame); };
  window.moveToPoint = (x, z, y = 0, qy = 0) => window.emit('eft:player-position', { x, y, z, qx: 0, qy, qz: 0, qw: 1 });
  window.layersIn = pane => Object.values(window.map._layers).filter(layer => layer.options.pane === pane &&
    (layer instanceof L.Marker || layer instanceof L.Path));
  window.totals = () => ({
    layers: Object.keys(window.map._layers).length,
    handlers: Object.values(window.map._events).reduce((sum, list) => sum + list.length, 0),
    targets: Object.keys(window.map._targets).length,
    subscriptions: listeners.size,
  });
}

async function checkMap(page) {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Performance.enable');
  const metrics = async () => Object.fromEntries((await cdp.send('Performance.getMetrics')).metrics.map(m => [m.name, m.value]));
  const settle = () => page.evaluate(() => framesDone());
  const send = async (event, payload) => {
    await page.evaluate(([name, value]) => emit(name, value), [event, payload]);
    await settle();
  };
  await page.goto('http://map.test/');
  await page.locator('.eft-svg-overlay [data-map="customs"]').waitFor({ state: 'attached' });
  await page.evaluate(async () => {
    moveToPoint(10, 20);
    await framesDone();
    moveToPoint(20, 20);
    await framesDone();
  });
  const before = await metrics();
  const motion = await page.evaluate(async () => {
    const initial = Object.values(map._layers);
    const totalsBefore = totals();
    let added = 0, removed = 0;
    const add = () => added++;
    const remove = () => removed++;
    map.on('layeradd', add).on('layerremove', remove);
    for (let i = 1; i <= 30; i++) {
      moveToPoint(20 + i, 20 + i, 0, 1);
      await framesDone(2);
    }
    map.off('layeradd', add).off('layerremove', remove);
    const player = layersIn('playerPane')[0];
    const lines = layersIn('routePane').map(l => l.getLatLngs());
    return { totalsBefore, totalsAfter: totals(), added, removed, replaced: initial.filter(l => !map.hasLayer(l)).length,
      location: player.getLatLng(), rotation: player.getElement().querySelector('svg').style.transform,
      trail: lines.find(line => line.length === 32)?.at(-1), route: lines.find(line => line.length < 32)?.[0] };
  });
  const after = await metrics();
  console.log(JSON.stringify({ chrome: page.context().browser().version(), ...motion,
    taskMs: Math.round((after.TaskDuration - before.TaskDuration) * 1000),
    scriptMs: Math.round((after.ScriptDuration - before.ScriptDuration) * 1000) }));
  for (const pos of [motion.location, motion.trail, motion.route]) assert.deepEqual(pos, { lat: 50, lng: 50 });
  assert.equal(motion.rotation, 'rotate(270deg)');
  assert.deepEqual(motion.totalsAfter, motion.totalsBefore);
  if (!measure) assert.equal(motion.added + motion.removed, 0, 'moving should reuse all layers');

  const sample = async iteration => {
    await cdp.send('HeapProfiler.collectGarbage');
    const { jsEventListeners, nodes } = await cdp.send('Memory.getDOMCounters');
    const heap = await cdp.send('Runtime.getHeapUsage');
    const counts = await page.evaluate(() => totals());
    console.log(JSON.stringify({ iteration, ...counts, jsEventListeners, nodes, heapMiB: +(heap.usedSize / 1048576).toFixed(2) }));
    return counts;
  };
  const changeMap = async key => {
    await page.getByLabel('Выбор локации').selectOption(key);
    await page.locator(`.eft-svg-overlay [data-map="${key}"]`).waitFor({ state: 'attached' });
    await settle();
  };
  await send('eft:raid-ended', {});
  const baseline = await sample(0);
  for (let i = 1; i <= 30; i++) {
    await changeMap(['woods', 'interchange', 'reserve', 'shoreline', 'customs'][(i - 1) % 5]);
    if (i % 10 === 0) assert.deepEqual(await sample(i), baseline);
  }
  if (measure) return;
  for (let i = 0; i < 3; i++) {
    await send('ui:spotlight-state', true);
    assert.equal(await page.locator('.leaflet-container').count(), 0);
    await send('ui:spotlight-state', false);
    await page.locator('.eft-svg-overlay').waitFor();
    await settle();
    assert.deepEqual(await page.evaluate(() => totals()), baseline);
  }
  console.log('Map cycles and Spotlight OK');

  const tooltips = await page.evaluate(async ex => {
    const pin = layersIn('questsPane').find(m => m.getElement().querySelector('.quest-pin-badge'));
    const extract = layersIn('extractsPane').find(m => m.getElement().textContent === ex.name);
    const read = marker => marker.getTooltip().getElement().textContent;
    const texts = [];
    pin.openTooltip();
    texts.push(read(pin));
    moveToPoint(197, 146);
    await framesDone();
    texts.push(read(pin));
    pin.closeTooltip();
    moveToPoint(200, 140);
    await framesDone();
    pin.openTooltip();
    texts.push(read(pin));
    pin.closeTooltip();
    extract.openTooltip();
    const player = layersIn('playerPane')[0];
    player.openTooltip();
    moveToPoint(ex.position.x + 30, ex.position.z + 40);
    await framesDone();
    texts.push(read(extract), read(player));
    player.closeTooltip();
    extract.closeTooltip();
    window.exitMarker = extract;
    window.spawnMarker = layersIn('vectorMarkersPane')[0];
    return texts;
  }, exit);
  assert(!tooltips[0].includes('Дистанция'));
  assert(tooltips[1].endsWith('Дистанция: 5 м'));
  assert(tooltips[2].endsWith('Дистанция: 10 м'));
  assert(tooltips[3].endsWith('Дистанция: 50 м'));
  assert(tooltips[4].includes(`X: ${(exit.position.x + 30).toFixed(1)}`));
  await page.evaluate(() => moveToPoint(200, 150, 4));
  await page.locator('#Second_Floor.floor-active').waitFor({ state: 'attached' });
  assert.equal(await page.locator('.quest-pin-badge').first().evaluate(e => e.classList.contains('other-floor')), false);
  await page.getByText('1-й этаж', { exact: true }).click();
  await settle();
  assert.equal(await page.locator('.quest-pin-badge').first().evaluate(e => e.classList.contains('other-floor')), true);
  await page.getByText('Слои', { exact: true }).click();
  for (const key of ['showRoute', 'playerTrail']) {
    await setLayer(page,key,false);
    await settle();
    assert.equal(await page.evaluate(() => layersIn('routePane').length), 1);
    await setLayer(page,key,true);
    await settle();
    assert.equal(await page.evaluate(() => layersIn('routePane').length), 2);
  }
  assert(await page.evaluate(() => map.hasLayer(exitMarker) && map.hasLayer(spawnMarker)));
  await page.getByText('Слои', { exact: true }).click();
  const custom = page.locator('.map-toolbar select');
  await custom.selectOption('cal');
  await page.locator('.custom-map-overlay').waitFor();
  const projected = await page.evaluate(() => {
    const player = layersIn('playerPane')[0];
    return { point: player.getLatLng(), yaw: player.getElement().querySelector('svg').style.transform,
      lines: layersIn('routePane').map(l => l.getLatLngs().some(p => p.equals(player.getLatLng()))) };
  });
  assert.deepEqual(projected, { point: { lat: 600, lng: 300 }, yaw: 'rotate(270deg)', lines: [true, true] });
  await custom.selectOption('');
  await page.locator('.eft-svg-overlay').waitFor();
  assert.deepEqual(await page.evaluate(() => layersIn('playerPane')[0].getLatLng()), { lat: 150, lng: 200 });
  await page.locator('[title="Очистить след перемещений"]').click();
  await settle();
  assert.equal(await page.locator('.player-fov-wrap').count(), 0);
  assert.deepEqual(await page.evaluate(() => totals()), baseline);
  console.log('Distances, floors, layer toggles, calibrated raster and clearing the trail OK');

  await page.evaluate(() => moveToPoint(50, 40));
  await settle();
  await page.locator('[title="Журнал квестов"]').click();
  await page.getByLabel('Поиск по квестам').fill('Благодарность');
  await page.getByText('На карту', { exact: true }).first().click();
  await page.locator('.eft-svg-overlay [data-map="woods"]').waitFor({ state: 'attached' });
  assert.equal(await page.locator('.player-fov-wrap').count(), 0);
  await page.evaluate(() => { window.delaySvg = true; });
  await send('ui:spotlight-state', true);
  await page.locator('.modal-header input').fill(exit.name);
  await page.locator('button.search-result-row').filter({ hasText: 'Таможня' }).first().click();
  await page.waitForFunction(pos => window.finishSvg && map.getZoom() >= 3 &&
    map.getCenter().equals([pos.z, pos.x], 0.001), exit.position);
  const focus = await page.evaluate(() => {
    const center = map.getCenter();
    window.delaySvg = false;
    window.finishSvg();
    return center;
  });
  await page.locator('.eft-svg-overlay [data-map="customs"]').waitFor({ state: 'attached' });
  await settle();
  assert(await page.evaluate(point => map.getCenter().equals(point, 0.001), focus));
  assert(Math.hypot(focus.lat - exit.position.z, focus.lng - exit.position.x) < 1);
  console.log('Journal and Spotlight navigation with delayed SVG OK');

  await page.locator('[title="Журнал квестов"]').click();
  await page.locator('.journal-viewport').waitFor();
  await page.evaluate(() => {
    for (let i = 1; i <= 160; i++) emit('eft:log-event', { time: '12:00', text: `Событие ${i}`, level: 'info' });
    moveToPoint(100, 100);
    moveToPoint(200, 150, 4);
  });
  await page.locator('[title="Настройки"]').click();
  const events = page.locator('.event-line');
  await events.first().waitFor();
  assert.equal(await events.count(), 150);
  assert((await events.first().textContent()).endsWith('Событие 160'));
  assert((await events.last().textContent()).endsWith('Событие 11'));
  await send('eft:log-event', { time: '12:01', text: 'Сверка отменена', level: 'warn', progressWarning: true });
  await page.getByRole('alert').filter({ hasText: 'Сверка отменена' }).waitFor();
  assert((await events.first().textContent()).endsWith('Сверка отменена'));
  await page.locator('[title="Карта"]').click();
  await page.locator('#Second_Floor.floor-active').waitFor({ state: 'attached' });
  assert.deepEqual(await page.evaluate(() => layersIn('playerPane')[0].getLatLng()), { lat: 150, lng: 200 });
  assert.equal(await page.evaluate(() => layersIn('routePane').length), 2);
  await page.locator('.sidebar-expand-fab').click();
  const raid = page.getByRole('tab', { name: /В рейд/ });
  await raid.click();
  await page.getByLabel('На карте', { exact: true }).uncheck();
  await settle();
  assert.equal(await page.evaluate(() => layersIn('routePane').length), 1);
  await page.getByRole('tab', { name: /Квесты/ }).click();
  await page.evaluate(() => moveToPoint(197, 146, 4));
  await settle();
  assert.equal(await page.evaluate(() => layersIn('routePane').length), 1);
  await raid.click();
  await page.getByText(/до №1: 5 м/).waitFor();
  await page.getByLabel('На карте', { exact: true }).check();
  await settle();
  assert.equal(await page.evaluate(() => layersIn('routePane').length), 2);
  await send('eft:map-changed', { normalizedMap: 'woods' });
  assert.equal(await page.locator('.player-fov-wrap').count(), 0);
  assert.equal(await page.evaluate(() => layersIn('routePane').length), 0);
  console.log('Background positions and log, progress warnings, sidebar and raid reset OK');
}

async function checkStability(page) {
  await page.goto('http://map.test/');
  const overlay = page.locator('.eft-svg-overlay');
  await overlay.locator('#Ground_Level').waitFor({ state: 'attached' });
  assert.equal(await overlay.locator('.land').first().evaluate(el => getComputedStyle(el).fill), 'rgb(31, 80, 84)');
  // The normal stability run uses only the bundled synthetic map.
  if (process.argv.includes('--external-svg') && process.env.PILOT_TEST_SVG) {
    await page.evaluate(svg => { window.realMap = svg; }, readFileSync(process.env.PILOT_TEST_SVG, 'utf8'));
    await page.locator('[title="Журнал квестов"]').click();
    await page.locator('[title="Карта"]').click();
    await overlay.locator('#Ground_Level #Ground').waitFor({ state: 'attached' });
    assert.equal(await overlay.locator('#Ground').evaluate(el => getComputedStyle(el).fill), 'rgb(31, 80, 84)');
    assert(await overlay.locator('path').count() > 100);
    console.log('External map geometry and floor styles OK');
  }
  const journal = page.locator('[title="Журнал квестов"]');
  await journal.click();
  await page.getByRole('button', { name: 'Выбрать профиль PvE' }).click();
  await page.getByLabel('Найденные профили').selectOption('0');
  await page.getByRole('button', { name: 'Открыть профиль' }).click();
  const level = page.locator('.journal-page input[type="number"]').first();
  await page.waitForFunction(() => document.querySelector('.journal-page input[type="number"]').value === '17');
  await page.evaluate(() => { window.delaySave = true; });
  await level.fill('29');
  await page.waitForFunction(() => !!window.finishSave);
  await page.evaluate(() => {
    window.emit('eft:quest-event', { rawStatus: '12', progress: { playerLevel: 5 } });
    window.delaySave = false;
    window.finishSave();
  });
  await page.evaluate(() => framesDone(5));
  assert.equal(await level.inputValue(), '29');
  await page.locator('.journal-page input[type="file"]').setInputFiles({ name: 'progress.json', mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify({playerLevel: 37, profileSlot: { profileId: 'a'.repeat(24), wipe: 20240101 },
      activeQuestIds: [], completedQuestIds: [], completedObjectiveIds: [], lockedOverrideIds: [] })) });
  await page.waitForFunction(() => document.querySelector('.journal-page input[type="number"]').value === '37');
  const reads = await page.evaluate(() => window.progressReads);
  await page.evaluate(() => emit('eft:quest-synced', { trigger: 'startup', progress: { playerLevel: 9 } }));
  await page.waitForFunction(n => window.progressReads > n, reads);
  assert.equal(await level.inputValue(), '37');
  console.log('Profile selection, live event during manual save and stale scan after import OK');
  await page.locator('[title="Настройки"]').click();
  const slider = page.getByTestId('ocr-toast-duration');
  await slider.waitFor();
  assert.equal(await page.getByText(/Симулятор PvE/).count(), 0);
  const move = (values, release) => slider.evaluate((el, { values, release }) => {
    const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
    for (const value of values) {
      set.call(el, value);
      el.dispatchEvent(new Event('input', { bubbles: true }));
    }
    if (release) el.dispatchEvent(new PointerEvent('pointerup', { bubbles: true }));
  }, { values, release });
  await move([5, 6, 7, 8, 9], false);
  assert.equal(await page.evaluate(() => savedSettings.length), 0);
  await page.waitForFunction(() => savedSettings.length === 1);
  await move([10, 11, 12], true);
  await page.waitForFunction(() => savedSettings.length === 2);
  await page.evaluate(() => { window.rejectSettings = true; });
  await move([13], true);
  await page.getByText(/Ошибка сохранения.*Диск заполнен/).waitFor();
  assert.equal(await slider.inputValue(), '12');
  await page.evaluate(() => { window.rejectSettings = false; });
  await move([7, 8], false);
  await journal.click();
  await page.waitForFunction(() => savedSettings.length === 3);
  assert.deepEqual(await page.evaluate(() => savedSettings.map(s => s.ocrToastDurationSec)), [9, 12, 8]);
  console.log('Slider debounce, pointer release, disk error rollback and tab switch OK');

  // Delay disabling cleanup, switch tabs and write a Scav layer before the first IPC resolves.
  await page.locator('[title="Настройки"]').click();
  await page.evaluate(() => { window.delaySettings = true; });
  await page.getByLabel('Автоудалять скриншоты после чтения координат').uncheck();
  await page.waitForFunction(() => Boolean(window.finishSettings));
  await page.locator('[title="Карта"]').click();
  await page.evaluate(() => emit('eft:raid-side-changed', { side: 'scav', source: 'ExfilOCR' }));
  const quests = page.locator('.scav-quests');
  await quests.click();
  await page.evaluate(async () => {
    window.delaySettings = false;
    window.finishSettings();
    await framesDone();
  });
  const afterSave = await page.evaluate(() => ({
    writes: savedSettings.slice(3).map(s => [s.autoCleanScreenshots, s.cleanupFolder, s.mapLayersScav?.quests ?? false]),
    checked: document.querySelector('.scav-quests')?.getAttribute('aria-pressed'),
    seed: [activeMap.mapKey, activeMap.fallbackMap?.normalizedName, activeMap.fallbackMap?.extracts.length,
      activeMap.fallbackMap?.spawns?.length ?? 0, activeMap.fallbackMap?.locks?.length ?? 0],
  }));

  // v0.7.6: Zero-flash fullscreen Map Mode overlay, 400/340ms GPU FLIP, split ~80-85% zoom,
  // passive Viewing -> Interactive (click swallow) -> Pinned -> Collapsing -> Idle.
  await overlay.locator('#Ground_Level').waitFor({ state: 'attached' });
  const originRect = {
    top: 760, right: 20, bottom: 20, left: 1540,
    width: 360, height: 300, targetWidth: 1920, targetHeight: 1080, dx: 760, dy: 370,
  };
  await page.setViewportSize({ width: 1920, height: 1080 });
  await page.evaluate(r => {
    emit('ui:toggle-map-mode');
    emit('ui:map-mini-rect', r);
  }, originRect);
  await page.evaluate(async () => {
    await framesDone(4);
    window.map.invalidateSize({ pan: false, animate: false });
    window.map.setView([150, 200], 0.5, { animate: false });
    moveToPoint(200, 150, 4);
    for (let i = 0; i < 4; i++) await framesDone();
  });
  await overlay.locator('#Second_Floor.floor-active').waitFor({ state: 'attached' });
  const beforeHold = await page.evaluate(() => {
    window.prevMap = window.map;
    const st = document.querySelector('.map-stage');
    return {
      center: window.map.getCenter(),
      zoom: window.map.getZoom(),
      miniWidth: st?.clientWidth ?? 0,
      miniHeight: st?.clientHeight ?? 0,
    };
  });
  assert.equal(beforeHold.miniWidth, 360);
  assert.equal(beforeHold.miniHeight, 300);
  await page.evaluate(() => emit('ui:click-through-changed', true));
  await page.locator('.map-mode-lock-hint').waitFor();
  const passiveToggle = await quests.count();
  await page.evaluate(() => emit('ui:click-through-changed', false));
  await quests.waitFor();

  // Ensure clicking the map + pressing H never paints Leaflet's browser focus outline or border
  await page.locator('.leaflet-container').click({ position: { x: 40, y: 40 } });
  await page.keyboard.down('KeyH');
  await page.keyboard.up('KeyH');
  const mapOutline = await page.evaluate(() => {
    const el = document.querySelector('.leaflet-container');
    const vp = document.querySelector('.map-hold-viewport');
    const cs = el ? getComputedStyle(el) : null;
    const vpCs = vp ? getComputedStyle(vp) : null;
    return {
      outlineStyle: cs?.outlineStyle ?? '',
      borderStyle: cs?.borderTopStyle ?? '',
      vpBorderStyle: vpCs?.borderTopStyle ?? '',
      vpOutlineStyle: vpCs?.outlineStyle ?? '',
    };
  });
  assert.equal(mapOutline.outlineStyle, 'none');
  assert.equal(mapOutline.borderStyle, 'none');
  assert.equal(mapOutline.vpBorderStyle, 'none');
  assert.equal(mapOutline.vpOutlineStyle, 'none');

  // 1) Hold H -> Viewing (passive click-through preview, no top bar, 0 OS window resize)
  await page.evaluate(r => emit('ui:map-hold-prepare', r), originRect);
  await page.evaluate(r => emit('ui:map-hold-state', { phase: 'viewing', scanCode: 0x23, pinButton: 'left', originRect: r }), originRect);
  await page.locator('[data-testid="map-hold-viewing-hint"]').waitFor({ state: 'visible' });
  assert.equal(await page.locator('[data-testid="map-hold-interactive-bar"]').count(), 0);
  assert.equal(await page.locator('[data-testid="map-hold-pin-btn"]').count(), 0);
  await page.waitForFunction(() => {
    const vp = document.querySelector('.map-hold-viewport');
    const st = document.querySelector('.map-stage');
    return vp && st && !vp.classList.contains('is-hold-animating') && vp.style.clipPath === '' && st.style.transform === '';
  });
  const duringView = await page.evaluate(() => ({
    sameInstance: window.map === window.prevMap,
    center: window.map.getCenter(),
    zoom: window.map.getZoom(),
    width: document.querySelector('.map-stage')?.clientWidth ?? 0,
    height: document.querySelector('.map-stage')?.clientHeight ?? 0,
  }));
  assert.equal(duringView.sameInstance, true);
  assert.equal(duringView.width, 1920);
  assert.equal(duringView.height, 1080);
  assert(duringView.zoom > beforeHold.zoom, `expected expanded zoom ${duringView.zoom} > mini zoom ${beforeHold.zoom}`);
  await overlay.locator('#Second_Floor.floor-active').waitFor({ state: 'attached' });
  const ctxBlocked = await page.evaluate(() => {
    const ev = new MouseEvent('contextmenu', { bubbles: true, cancelable: true, button: 2 });
    document.querySelector('.map-stage').dispatchEvent(ev);
    return ev.defaultPrevented;
  });
  assert.equal(ctxBlocked, true);

  // Live position + O+O updates arrive on expanded viewing map without stealing focus or collapsing
  await page.evaluate(async id => {
    moveToPoint(210, 160, 4);
    emit('eft:active-exfils', { mapKey: 'customs', extractIds: [id], transitIds: [], raidSecondsLeft: 279,
      confidence: { level: 'high', score: 1 } });
    await framesDone(3);
  }, exit.id);
  await page.locator('[data-testid="active-exfils-badge"]').waitFor({ state: 'visible' });
  assert.match(await page.getByTestId('active-exfils-badge').textContent(), /04:39.*МИА/);
  assert.deepEqual(await page.evaluate(() => layersIn('playerPane')[0].getLatLng()), { lat: 160, lng: 210 });
  await page.locator('[data-testid="map-hold-viewing-hint"]').waitFor({ state: 'visible' });

  // 2) Swallowed LMB click while holding H -> Interactive (top bar + floors + custom zoom memory)
  await page.evaluate(r => emit('ui:map-hold-state', { phase: 'interactive', scanCode: 0x23, pinButton: 'left', originRect: r }), originRect);
  await page.locator('[data-testid="map-hold-interactive-bar"]').waitFor({ state: 'visible' });
  const overlap = await quests.evaluate(button => {
    const b = button.getBoundingClientRect();
    const hint = document.querySelector('.map-hold-viewing-hint').getBoundingClientRect();
    return b.left < hint.right && hint.left < b.right && b.top < hint.bottom && hint.top < b.bottom;
  });
  await page.locator('[data-testid="map-hold-pin-btn"]').waitFor({ state: 'visible' });
  assert.equal(await page.locator('[data-testid="map-hold-viewing-hint"]').count(), 0);
  const customZoom = Math.max(0.75, duringView.zoom - 0.5);
  await page.evaluate(async z => {
    window.map.setZoom(z, { animate: false });
    await framesDone(3);
  }, customZoom);
  await page.locator('[data-testid="map-hold-pin-btn"]').click();
  assert.equal(await page.evaluate(() => window.pinMapHoldCalls), 1);

  // 3) Pinned mode lets user switch floors and smoothly collapses back
  await page.evaluate(r => emit('ui:map-hold-state', { phase: 'pinned', scanCode: 0x23, pinButton: 'left', originRect: r }), originRect);
  await page.locator('[data-testid="map-hold-pinned-bar"]').waitFor({ state: 'visible' });
  await page.locator('.map-hold-floors-pinned').getByText('1-й этаж', { exact: true }).click();
  await overlay.locator('#Ground_Level.floor-active').waitFor({ state: 'attached' });
  await page.locator('[data-testid="map-hold-collapse-btn"]').click();
  assert.equal(await page.evaluate(() => window.exitMapHoldCalls), 1);
  await page.evaluate(r => emit('ui:map-hold-state', { phase: 'collapsing', scanCode: 0x23, pinButton: 'left', originRect: r }), originRect);
  assert.equal(await page.locator('[data-testid="map-hold-pinned-bar"]').count(), 0);
  assert.equal(await page.locator('[data-testid="map-hold-interactive-bar"]').count(), 0);
  assert.equal(await page.locator('[data-testid="map-hold-viewing-hint"]').count(), 0);
  assert.equal(await page.locator('.map-hold-floors-pinned').count(), 0);
  const collapseGeom = await page.evaluate(() => ({
    clipPath: document.querySelector('.map-hold-viewport')?.style.clipPath || '',
    transform: document.querySelector('.map-stage')?.style.transform || '',
  }));
  assert(collapseGeom.clipPath.startsWith('inset('));
  assert(collapseGeom.transform.includes('scale('));

  // 4) Return to Idle (0 OS window resize) -> mini-map geometry & separate mini zoom restored
  await page.evaluate(() => emit('ui:map-hold-state', { phase: 'idle', scanCode: 0x23, pinButton: 'left', originRect: null }));
  await page.evaluate(() => framesDone(4));
  const settled = await page.evaluate(() => {
    const vp = document.querySelector('.map-hold-viewport');
    const st = document.querySelector('.map-stage');
    return {
      sameMap: window.map === window.prevMap,
      anim: vp?.classList.contains('is-hold-animating'),
      clipPath: vp?.style.clipPath ?? null,
      transform: st?.style.transform ?? null,
      miniWidth: st?.clientWidth ?? 0,
      miniHeight: st?.clientHeight ?? 0,
      zoom: window.map.getZoom(),
    };
  });
  assert.equal(settled.sameMap, true);
  assert.equal(settled.anim, false);
  assert.equal(settled.clipPath, '');
  assert.equal(settled.transform, '');
  assert.equal(settled.miniWidth, 360);
  assert.equal(settled.miniHeight, 300);
  assert(Math.abs(settled.zoom - beforeHold.zoom) < 0.01, `expected mini zoom ${settled.zoom} === ${beforeHold.zoom}`);

  // 5) Re-expanding remembers the user's custom expanded zoom separately from mini-map zoom
  await page.evaluate(r => emit('ui:map-hold-state', { phase: 'viewing', scanCode: 0x23, pinButton: 'left', originRect: r }), originRect);
  await page.waitForFunction(() => {
    const vp = document.querySelector('.map-hold-viewport');
    return vp && !vp.classList.contains('is-hold-animating') && vp.style.clipPath === '';
  });
  const secondZoom = await page.evaluate(() => window.map.getZoom());
  assert(Math.abs(secondZoom - customZoom) < 0.01, `expected remembered expanded zoom ${secondZoom} === ${customZoom}`);
  await page.evaluate(() => {
    emit('ui:map-hold-state', { phase: 'idle', scanCode: 0x23, pinButton: 'left', originRect: null });
    emit('ui:map-mini-rect', null);
    emit('ui:toggle-map-mode');
  });
  await page.setViewportSize({ width: 1280, height: 840 });
  await page.evaluate(() => framesDone(3));
  console.log('Map hold zero-flash fullscreen overlay, 400/340ms GPU FLIP, split zoom and 3-stage HUD OK');
  assert.deepEqual({ ...afterSave, passiveToggle, overlap }, {
    writes: [[false, '', false], [false, '', true]], checked: 'true',
    seed: ['customs', 'customs', catalog.maps.find(m => m.normalizedName === 'customs').extracts.length, 0, 0],
    passiveToggle: 0, overlap: false,
  });
  console.log('Delayed settings, cleanup, seed OCR map and Scav HUD geometry OK');
  await checkRaidUi(page);
  await checkMapLayers(page);
  await checkAuditQueues(page);
  await checkCuratedThreats(page);
  await checkHabitatGeometry(page);
  await checkColdHintLoad(page);
}

async function checkColdHintLoad(page) {
  const requests=[];
  const record=req=>{if (/\/quest_hints_ru-[^/]+\.json(?:\?|$)/.test(new URL(req.url()).pathname)) requests.push(req.url());};
  page.on('request',record);
  try {
    await page.goto('http://map.test/');
    await page.locator('.eft-svg-overlay').waitFor();
    await page.waitForLoadState('networkidle');
    assert.equal(requests.length,0,'Default map tab must not fetch hints on cold start');
    const stage=await page.locator('main.workspace').boundingBox();
    assert(stage);
    await page.mouse.move(stage.x+28,stage.y+32);
    await page.waitForFunction(()=>performance.getEntriesByType('resource').some(e=>e.name.includes('/quest_hints_ru-')));
    assert.equal(requests.length,1,'First real map interaction must load hint pack once');
    console.log('Cold default map: 0 hint requests; first interaction: 1 hint request');
  } finally {page.off('request',record);}
}


async function checkAuditQueues(page){
 await page.goto('http://map.test/');await page.locator('[title="Журнал квестов"]').click();
 const row=page.locator('.quest-card').first(), id=await row.getAttribute('data-task-id');
 const task=catalog.tasks.find(t=>t.id===id), obj=task.objectives[0].id;
 await page.evaluate(()=>window.delaySave=true);await row.locator('select').selectOption('completed');
 await page.waitForFunction(()=>!!window.finishSave);await row.getByRole('checkbox').first().click();assert.equal(await page.locator('dialog[open]').count(),0);
 await page.evaluate(()=>{window.delaySave=false;window.finishSave()});
 await page.waitForFunction(async ([id,obj])=>{const p=await window.__TAURI_INTERNALS__.invoke('read_quest_progress');return p.completedQuestIds.includes(id)&&p.completedObjectiveIds.includes(obj)},[id,obj]);
 await page.evaluate(()=>window.mtaError=true);await page.locator('[title="Настройки"]').click();await page.getByText(/OCR недоступен:.*WinRT MTA synthetic/).waitFor();
 await page.locator('[title="Журнал квестов"]').click();await page.getByLabel('Поиск по квестам').waitFor();
 console.log('Delayed ordinary completion + objective saved; synthetic MTA visible, journal usable');
}

async function checkCuratedThreats(page) {
  await page.goto('http://map.test/');
  const pick=async(key, selector) => {
    await page.getByLabel('Выбор локации').selectOption(key);
    await page.waitForFunction(([k,sel])=>document.querySelector('select[aria-label="Выбор локации"]')?.value===k && document.querySelector(sel), [key,selector]);
  };
  const hit=async(sel,terms) => {
    await page.evaluate(s=>{const l=layersIn('habitatsPane').find(x=>x.getElement()?.matches(s)); map.panTo(l.getLatLng(),{animate:false});},sel);
    await page.evaluate(()=>framesDone());
    const el=page.locator(sel); await el.hover(); await el.click();
    const popup=page.locator('.leaflet-popup-content');
    await popup.waitFor(); for(const term of terms) assert((await popup.innerText()).includes(term),sel+' '+term);
    assert.equal(await page.locator('.tactical-tooltip:visible').count(),0);
    await page.locator('.leaflet-popup-close-button').click(); await popup.waitFor({state:'detached'});
  };
  await pick('woods','.sniper-ZoneHighRocks');
  assert.equal(await page.locator('.sniper-ZoneHighRocks').locator('.pilot-shield').getAttribute('data-glyph'),'sniper');
  await hit('.sniper-ZoneHighRocks',['Снайперская скала']);
  await hit('.boss-habitat-circle',['22:00–07:00']);
  assert.equal(await page.locator('.boss-habitat-circle').locator('.pilot-shield').getAttribute('data-glyph'),'cult');
  await pick('shoreline','.sniper-ZoneBunkeSniper');
  assert.equal(await page.locator('.sniper-ZonePowerStationSniper').count(),1);
  await hit('.boss-habitat-terminal-gate',['Временный КПП','100%','сразу открывает огонь']);
  await pick('lighthouse','.sniper-Zone_SniperPeak');
  assert.equal(await page.locator('.boss-habitat-treatment-rogues,.boss-habitat-treatment,.archive-gun').count(),0);
  await hit('.boss-habitat-rocks',['Скалы','Отступник','70%']);
  assert.equal(await page.locator('.boss-habitat-upper-chalet').count(),1);
  assert.equal(await page.locator('.boss-habitat-island').count(),1);
  await pick('factory','.boss-habitat-patrol'); await hit('.boss-habitat-patrol',['Тагилла','патрулирует всю карту']);
  await pick('customs','.sniper-ZoneSnipeFactory');
  const mixed=page.locator('.boss-habitat-fortress');
  assert.equal(await mixed.locator('[href="#icon-cult"]').count(),1); assert.equal(await mixed.locator('[href="#icon-boss"]').count(),1);
  await page.getByRole('button',{name:'Слои',exact:true}).click();
  await setLayer(page,'cultists',false); await page.waitForFunction(()=>!document.querySelector('.boss-habitat-fortress .glyph-secondary'));
  await setLayer(page,'sniperPosts',false);
  await page.waitForFunction(()=>document.querySelectorAll('.sniper-post').length===0);
  assert.equal(await mixed.count(),1);
  await setLayer(page,'cultists',true); await setLayer(page,'sniperPosts',true);
  await pick('streets-of-tarkov','.sniper-ZoneSnipeBuilding');
  await pick('ground-zero','.raw-spawn'); await page.waitForFunction(()=>document.querySelectorAll('.sniper-post,.boss-habitat').length===0);
  assert(await page.locator('.raw-spawn').count()>0,'ordinary Ground Zero points still present');
  assert.equal(await page.locator('.raw-spawn[fill="#e05a5a"],.raw-spawn[fill="#32d5cf"]').count(),0);
  console.log('Curated threats: three independent layers, night note, landmark hits, no raw sniper spam');
}

async function checkHabitatGeometry(page) {
  const customs = catalog.maps.find(m => m.normalizedName === 'customs');
  const exit1013 = customs.extracts.find(e => e.name === 'ЗБ-1013').position;
  const gasDoor = customs.locks.find(k => k.key?.name.includes('кладовки заправки')).position;
  const objectives = catalog.tasks.flatMap(t => t.objectives.flatMap(o=>o.zones ?? []));
  const landmark = id => objectives.find(z=>z.id === id).position;
  const points = { fortress:exit1013, gas:gasDoor, 'dorms-2':landmark('room114'), 'dorms-3':landmark('golden_zibbo_303') };
  for (const viewport of [{width:2560,height:1440},{width:1920,height:1200}]) {
    await page.setViewportSize(viewport);
    await page.goto('http://map.test/');
    await page.waitForFunction(() => window.map && window.layersIn?.('habitatsPane').some(l=>l.options.className?.includes('boss-habitat-fortress')));
    const report=await page.evaluate(refs=>{
      const sites=layersIn('habitatsPane').filter(l=>l.options.className?.includes('boss-habitat-'));
      const raw=layersIn('vectorMarkersPane').filter(l=>l.options.className==='raw-spawn');
      const px=(x,z)=>map.latLngToContainerPoint([z,x]);
      const score={};
      for (const site of sites) {
        const id=site.options.className.split('boss-habitat-').at(-1);
        const anchor=refs[id];
        if (!anchor) throw Error('Unknown Customs habitat '+id);
        const el=site.getElement().getBoundingClientRect(), mr=map.getContainer().getBoundingClientRect();const drawn=L.point(el.x+el.width/2-mr.x,el.y+el.height/2-mr.y);
        const ref=px(anchor.x,anchor.z);
        const metres={fortress:0,gas:2,'dorms-2':16,'dorms-3':18}[id];
        score[id]={ distancePx:+drawn.distanceTo(ref).toFixed(2), maxPx:Math.ceil(ref.distanceTo(px(anchor.x+metres,anchor.z)))+1 };
      }
      return {score,rawHasBoss:raw.some(l=>l.getTooltip()?.getContent().includes('Шанс на карте'))};
    },points);
    assert.deepEqual(Object.keys(report.score).sort(),['dorms-2','dorms-3','fortress','gas']);
    assert(!report.rawHasBoss);
    for (const [id,s] of Object.entries(report.score)) assert(s.distancePx<=s.maxPx,id+' '+JSON.stringify(s));
    // Real pointer path (no programmatic Leaflet open/click). Both the
    // co-located exit label and the circular habitat must remain reachable.
    const circle=page.locator('.boss-habitat-fortress');
    const exitLabel=page.locator('.offset-extract-icon .extract-pill').filter({hasText:'ЗБ-1013'}).first();
    await page.evaluate(()=>{ const m=layersIn('habitatsPane').find(l=>l.options.className?.includes('boss-habitat-fortress')); map.panTo(m.getLatLng(),{animate:false}); });
    await page.evaluate(()=>framesDone());
    await circle.hover();
    await page.locator('.leaflet-tooltip').filter({hasText:'Решала'}).waitFor();
    await circle.click();
    await page.locator('.leaflet-popup-content').filter({hasText:'Шанс на карте'}).waitFor();
    assert.equal(await page.locator('.leaflet-tooltip:visible').filter({hasText:'Решала'}).count(),0);
    await page.locator('.leaflet-popup-close-button').click();
    await page.locator('.leaflet-popup-content').waitFor({state:'detached'});
    await exitLabel.hover();
    const canHitExit=await exitLabel.evaluate(el=>{const r=el.getBoundingClientRect();return el.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2));});
    assert(canHitExit,'Label hit area should still be available');
    // A quest badge at New Gas and a transit label at West Wing can overlap
    // the circle. A small topmost habitat target leaves the rest of each card usable.
    for (const [mapKey, id] of [['customs','gas'],['shoreline','west']]) {
      await page.getByLabel('Выбор локации').selectOption(mapKey);
      await page.waitForFunction(key=>window.map && layersIn('habitatsPane').some(l=>l.options.className?.includes('boss-habitat-'+key)),id);
      await page.evaluate(key=>{const site=layersIn('habitatsPane').find(l=>l.options.className?.includes('boss-habitat-'+key));map.panTo(site.getLatLng(),{animate:false});},id);
      const target=page.locator('.boss-habitat-'+id);
      try{await target.hover()}catch(error){console.log('Pointer collision',id,await target.evaluate(el=>{const r=el.getBoundingClientRect();return document.elementsFromPoint(r.x+r.width/2,r.y+r.height/2).slice(0,6).map(x=>[x.className?.toString(),x.outerHTML.slice(0,180),getComputedStyle(x).pointerEvents])}));throw error}
      await page.locator('.leaflet-tooltip:visible').filter({hasText:'Шанс на карте'}).waitFor();
      await target.click();
      await page.locator('.leaflet-popup-content').filter({hasText:'Шанс на карте'}).waitFor();
      await page.locator('.leaflet-popup-close-button').click();
      await page.locator('.leaflet-popup-content').waitFor({state:'detached'});
    }
    console.log('Customs habitat pixels + real hover/click (Fortress, New Gas, West Wing)', viewport,report.score);
  }
}

async function checkMapLayers(page) {
  await page.setViewportSize({ width: 1280, height: 840 });
  await page.goto('http://map.test/');
  await page.getByLabel('Выбор локации').selectOption('woods');
  const depot = page.locator('.btr-stop').filter({ hasText: 'Депо' });
  await depot.waitFor({ state: 'attached' });
  const result = await page.evaluate(async () => {
    const stop = layersIn('extractsPane').find(m => m.getElement()?.querySelector('.btr-stop')?.textContent.includes('Депо'));
    const zone = layersIn('habitatsPane').find(m => m.options.className?.includes('boss-habitat-mill'));
    const base = document.querySelector('.eft-svg-overlay');
    moveToPoint(-630.21, 145.54);
    await framesDone();
    stop.openTooltip();
    const first = stop.getTooltip().getElement().textContent;
    moveToPoint(-633.21, 145.54);
    await framesDone();
    const second = stop.getTooltip().getElement().textContent;
    stop.closeTooltip();
    emit('eft:active-exfils', { mapKey: 'woods', extractIds: ['test'], transitIds: [] });
    await framesDone();
    zone.openTooltip();
    const tooltip = zone.getTooltip().getElement().innerHTML;
    zone.closeTooltip();
    zone.fire('click', { latlng: zone.getLatLng() });
    const popup = document.querySelector('.leaflet-popup-content')?.innerHTML;
    zone.openTooltip();
    if (zone.isTooltipOpen()) throw Error('Тултип перекрывает открытый popup');
    map.closePopup();
    return { first, second, tooltip, popup, intact: map.hasLayer(stop) && map.hasLayer(zone)
      && base === document.querySelector('.eft-svg-overlay') };
  });
  assert.match(result.first, /Депо.*5 м/);
  assert.match(result.second, /Депо.*4 м/);
  assert.match(result.tooltip, /Лесопилка.*Штурман.*75%/);
  assert.equal(result.popup, result.tooltip);
  assert(result.intact, 'movement and exit filters should reuse BTR stops, spawn zones and SVG');
  await page.getByRole('button', { name: 'Слои', exact: true }).click();
  await setLayer(page,'btrStops',false);
  await depot.waitFor({ state: 'detached' });
  await setLayer(page,'btrStops',true);
  await depot.waitFor({ state: 'attached' });
  console.log('BTR stops, dynamic distance, filtered exits and global boss chance in tooltip and popup OK');
}

async function checkRaidUi(page) {
  await page.setViewportSize({ width: 345, height: 174 });
  await page.goto('http://map.test/toast.html');
  await page.locator('.ocr-toast-buy').waitFor();
  const toast = await page.evaluate(() => {
    const title = document.querySelector('.ocr-toast-title');
    const card = document.querySelector('.ocr-toast-card');
    return {
      titleFits: title.scrollWidth <= title.clientWidth && title.clientHeight <= 33,
      cardFits: card.getBoundingClientRect().bottom <= innerHeight && card.scrollWidth <= card.clientWidth &&
        card.scrollHeight <= card.clientHeight,
      pricesFit: [...document.querySelectorAll('.ocr-toast-val,.ocr-toast-slots,.ocr-toast-buy b')]
        .every(el => el.scrollWidth <= el.clientWidth && el.getBoundingClientRect().bottom <= innerHeight),
    };
  });
  assert.deepEqual(toast, { titleFits: true, cardFits: true, pricesFit: true });
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.goto('http://map.test/');
  await page.locator('.eft-svg-overlay').waitFor();
  const history = page.getByRole('button', { name: 'История рейдов', exact: true });
  await history.click();
  await page.getByRole('heading', { name: 'История рейдов' }).waitFor();
  await page.locator('.nav-tab[title="Журнал квестов"]').click();
  await page.getByLabel('Приоритет Советника').selectOption('lightkeeper');
  await page.locator('.quest-advisor summary').waitFor();
  await page.locator('.nav-tab[title="Карта"]').click();
  await page.locator('.eft-svg-overlay').waitFor();
  const signal = (event, data) => page.evaluate(async ([event, data]) => {
    emit(event, data);
    await framesDone();
  }, [event, data]);
  const panel = { mapKey: 'customs', extractIds: [exit.id], transitIds: [], inferredSide: 'scav' };
  await signal('eft:active-exfils', { ...panel, raidSecondsLeft: 300 });
  const badge = page.getByTestId('active-exfils-badge');
  assert.match(await badge.textContent(), /05:00/);
  assert.doesNotMatch(await badge.textContent(), /МИА/);
  await signal('eft:active-exfils', { ...panel, raidSecondsLeft: 299 });
  assert.match(await badge.textContent(), /04:59.*МИА/);
  await signal('eft:raid-side-changed', { side: 'scav', source: 'ExfilOCR' });
  assert.match(await page.locator('.map-mode-banner[role="status"]').textContent(), /04:59.*МИА/);
  const toggle = page.getByRole('button', { name: 'Показать квесты ЧВК', exact: true });
  assert.equal(await page.locator('.quest-pin-badge').count(), 0);
  await toggle.click();
  await page.locator('.quest-pin-badge').first().waitFor({ state: 'attached' });
  assert.deepEqual(await page.evaluate(() => savedSettings.map(s => [s.mapLayers.spawnsPmc,
    s.mapLayersScav.quests, s.mapLayersScav.showRoute])), [[true, true, false]]);
  await signal('eft:raid-side-changed', { side: 'pmc', source: 'Log' });
  assert.equal(await toggle.count(), 0);
  await signal('eft:raid-side-changed', { side: 'scav', source: 'Log' });
  assert.equal(await toggle.getAttribute('aria-pressed'), 'true');
  await signal('eft:raid-ended', {});
  assert.equal(await badge.count(), 0);
  assert.equal(await toggle.count(), 0);
  assert.equal(await page.evaluate(() => savedSettings.length), 1);
  await page.locator('.topbar [title^="Компактный режим"]').click();
  for (const [width, height] of [[1280, 720], [1366, 768], [1440, 900], [1536, 864], [1600, 900],
    [1680, 1050], [1920, 1080], [1920, 1200], [2560, 1440]]) {
    await page.setViewportSize({ width, height });
    const overflow = await page.locator('.topbar-group').evaluateAll(groups =>
      groups.map(node => node.scrollWidth - node.clientWidth));
    assert.deepEqual(overflow, [0, 0], `TopBar overflow at ${width}×${height}: ${overflow}`);
    assert(await history.locator('span').isVisible());
  }
  console.log('OCR toast, raid navigation, advisor, side presets and O+O timer OK');
}

async function checkGameMode(page) {
  await page.goto('http://map.test/');
  await page.locator('.eft-svg-overlay').waitFor();
  const active = () => page.locator('.app-shell.game-mode').count();
  const signal = (minimized, raidActive) => page.evaluate(async state => {
    window.signals = state;
    emit('ui:game-mode-changed');
    await framesDone();
  }, { minimized, raidActive });
  assert.equal(await active(), 1, 'initial raid should defer stale market refresh');
  assert.equal(await page.locator('.map-toolbar').first().evaluate(el => getComputedStyle(el).backdropFilter), 'none');
  await signal(true, true);
  await signal(true, false);
  assert.equal(await active(), 1);
  assert.deepEqual(await page.evaluate(() => syncRequests), []);
  await signal(false, false);
  assert.equal(await active(), 0);
  assert.deepEqual(await page.evaluate(() => syncRequests), [{ deferMarket: true }]);
  await page.locator('[title="Настройки"]').click();
  const manual = page.getByLabel('Игровой режим (Game Mode)', { exact: true });
  await manual.check();
  await page.locator('.app-shell.game-mode').waitFor();
  await signal(false, true);
  await manual.uncheck();
  assert.equal(await active(), 1);
  await signal(false, false);
  assert.equal(await active(), 0);
  assert.equal(await page.evaluate(() => syncRequests.length), 1);
  await page.evaluate(() => { window.rejectSettings = true; });
  await manual.click();
  await page.getByText(/Ошибка сохранения.*Диск заполнен/).waitFor();
  assert.equal(await manual.isChecked(), false);
  assert.equal(await active(), 0);
  assert.deepEqual(await page.evaluate(() => savedSettings.map(s => s.gameModeEnabled)), [true, false]);
  console.log('Game Mode startup, minimize/raid overlap, manual restore, CSS, deferred sync and rollback OK');
}

async function checkResources(page) {
  const seeds = [], aliasChunks = [];
  page.on('request', request => {
    if (request.url().includes('/seed_')) seeds.push(request.url());
    if (/\/aliasesCoreRu-.*\.js$/.test(request.url())) aliasChunks.push(request.url());
  });
  const tab = title => page.locator(`.nav-tab[title^="${title}"]`).click();
  const read = () => page.evaluate(() => reads);
  await page.goto('http://map.test/');
  await page.locator('.eft-svg-overlay').waitFor();
  assert.equal(await page.evaluate(() => deferredMarket), true);
  assert.equal(seeds.length, 1);
  assert.match(seeds[0], /seed_catalog_ru/);
  assert.equal(aliasChunks.length, 0, 'no alias chunk in cold startup');
  await page.evaluate(() => { window.delayWeapons = true; });
  await tab('Сборка');
  await page.waitForFunction(() => window.finishWeapons);
  await tab('Карта');
  await page.evaluate(() => { window.delayWeapons = false; finishWeapons(); });
  await page.locator('.eft-svg-overlay').waitFor();
  assert.equal(seeds.length, 1, 'a late cache miss should not fetch the seed');
  await tab('Сборка');
  await page.locator('.weapon-card').first().waitFor();
  const spotlight = page.getByPlaceholder(/LEDX/);
  await page.evaluate(() => { window.marketLabel = 'Пример'; emit('ui:spotlight-state', true); });
  await spotlight.waitFor();
  assert.deepEqual(await read(), { weapons: 2, market: 0 });
  for (const q of ['ЗБ-1013', 'квест: ' + task.name, '>настройки']) {
    await spotlight.fill(q);
    await page.waitForTimeout(300);
    assert.equal((await read()).market, 0, 'local search must not read market: ' + q);
  }
  assert.equal(aliasChunks.length, 0, 'pure local queries do not load alias data');
  await spotlight.fill('предмет: Пример');
  await page.getByText('Пример', { exact: true }).first().waitFor();
  assert.equal(aliasChunks.length, 1, 'alias chunk loads only for a relevant query');
  assert.equal((await read()).market, 1);
  await page.evaluate(() => emit('ui:spotlight-state', false));
  await page.locator('.weapon-card').first().waitFor();
  assert.deepEqual(await read(), { weapons: 3, market: 1 });
  await page.evaluate(() => emit('ui:toggle-map-mode'));
  await page.locator('.app-shell.map-mode').waitFor();
  await page.evaluate(() => emit('ui:toggle-map-mode'));
  await page.keyboard.press('Control+k');
  await spotlight.waitFor();
  assert.equal((await read()).market, 1, 'reopening empty Ctrl+K never fetches the market');
  await page.keyboard.press('Escape');
  await tab('Настройки');
  const dictionary = page.locator('.ocr-dictionary');
  await dictionary.waitFor();
  assert.equal((await read()).market, 1);
  assert.equal(await page.evaluate(() => window.dictionaryReads || 0), 0);
  await dictionary.locator('summary').click();
  await page.waitForFunction(() => window.dictionaryReads === 1);
  assert.equal((await read()).market, 1);
  await page.evaluate(() => { window.delayMarket = true; });
  await tab('Цены');
  await page.waitForFunction(() => window.finishMarket);
  await page.getByText('Обновить цены PvE').click();
  await page.getByText('Обновлено', { exact: true }).first().waitFor();
  await page.evaluate(async () => { window.delayMarket = false; finishMarket(); await framesDone(); });
  await page.getByText('Обновлено', { exact: true }).first().waitFor();
  await tab('Рейтинг');
  await page.evaluate(() => framesDone());
  assert.deepEqual(await read(), { weapons: 3, market: 2 });
  assert(!seeds.some(url => url.includes('ammo')), 'valid market should suppress offline seed');
  await page.keyboard.press('Control+k');
  await spotlight.fill('бп');
  await page.getByText(/Несколько значений/).waitFor();
  await spotlight.press('Enter');
  assert(await spotlight.isVisible(), 'ambiguous Enter without a choice must never navigate');
  await spotlight.press('Escape');
  console.log('Deferred market, late replies, Spotlight, Ctrl+K, tab reuse and weapon reload OK');
  await tab('Карта');
  const overlay = page.locator('.eft-svg-overlay');
  await overlay.waitFor();
  await page.evaluate(() => { window.delaySvg = true; });
  const choose = key => page.getByLabel('Выбор локации').selectOption(key);
  await choose('woods');
  await page.waitForFunction(() => window.finishSvg);
  assert.equal(await overlay.count(), 0);
  await page.evaluate(() => { window.delaySvg = false; });
  await choose('customs');
  await overlay.locator('[data-map="customs"]').waitFor({ state: 'attached' });
  await page.evaluate(async () => { finishSvg(); await framesDone(); });
  assert.equal(await overlay.count(), 1);
  assert.equal(await overlay.locator('[data-map="woods"]').count(), 0);
  await page.evaluate(() => {
    window.realMap = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 50 50">
      <defs><rect id="shape" width="10" height="10"/></defs>
      <style>.test {fill: #abc}</style>
      <g id="Ground_Level">
        <use class="test" href="#shape" onclick="bad()"/>
        <text><tspan>А</tspan> <tspan>Б</tspan></text>
        <script>bad()</script>
      </g>
      <g id="Second_Floor"><use href="https://outside.invalid"/></g>
    </svg>`;
  });
  await choose('streets-of-tarkov');
  await overlay.locator('#shape').waitFor({ state: 'attached' });
  assert.equal(await overlay.locator('#Ground_Level').evaluate(el => el.childNodes.length), 2);
  assert.equal(await overlay.locator('text').textContent(), 'А Б');
  assert.equal(await overlay.locator('script, [onclick], #Second_Floor [href]').count(), 0);
  assert.equal(await overlay.locator('.test').getAttribute('href'), '#shape');
  assert.equal(await overlay.locator('.test').evaluate(el => getComputedStyle(el).fill), 'rgb(170, 187, 204)');
  await page.locator('.map-floors-bar button').nth(1).click();
  await overlay.locator('#Second_Floor.floor-active').waitFor({ state: 'attached' });
  assert.equal(await overlay.locator('#Ground_Level.floor-dimmed').count(), 1);
  const redundant = await page.evaluate(async () => {
    const layer = layersIn('vectorMarkersPane')[0];
    const original = layer.setIcon;
    let writes = 0;
    layer.setIcon = function (...args) { writes++; return original.apply(this, args); };
    await framesDone();
    writes = 0;
    map.fire('zoomend');
    await framesDone();
    layer.setIcon = original;
    return writes;
  });
  assert.equal(redundant, 0);
  console.log('Stale map ignored, SVG geometry, text spacing, filtering, floors and unchanged scale OK');
}

async function checkMemory(page) {
  const assets = join(dist, 'assets');
  const bytes = { js: 0, css: 0, json: 0, largestJs: 0 };
  for (const file of readdirSync(assets)) {
    const ext = file.split('.').at(-1);
    if (!['js', 'css', 'json'].includes(ext)) continue;
    const size = statSync(join(assets, file)).size;
    bytes[ext] += size;
    if (ext === 'js') bytes.largestJs = Math.max(bytes.largestJs, size);
  }
  const cdp = await page.context().newCDPSession(page);
  const sample = async stage => {
    await page.evaluate(() => framesDone(6));
    await cdp.send('HeapProfiler.collectGarbage');
    const { usedSize } = await cdp.send('Runtime.getHeapUsage');
    const { nodes, jsEventListeners } = await cdp.send('Memory.getDOMCounters');
    const layers = await page.evaluate(() => document.querySelector('.leaflet-container') ? totals().layers : 0);
    console.log(JSON.stringify({ stage, heapMiB: +(usedSize / 1048576).toFixed(2), nodes, jsEventListeners, layers }));
  };
  console.log(JSON.stringify({ chrome: page.context().browser().version(), viewport: page.viewportSize(), bytes }));
  await page.goto('http://map.test/');
  await page.locator('.eft-svg-overlay').waitFor();
  await sample('customs');
  await page.locator('.nav-tab[title^="Сборка"]').click();
  await page.locator('.weapon-card').first().waitFor();
  await sample('builder');
  await page.locator('.nav-tab[title="Карта"]').click();
  await page.locator('.eft-svg-overlay').waitFor();
  await sample('back');
  await page.getByLabel('Выбор локации').selectOption('streets-of-tarkov');
  await page.locator('.eft-svg-overlay #Underground_Level').waitFor({ state: 'attached' });
  await page.evaluate(() => emit('ui:toggle-map-mode'));
  await page.locator('.app-shell.map-mode').waitFor();
  await sample('streets-map-mode');
  assert.equal(await page.locator('.eft-svg-overlay').count(), 1);
  assert.equal(await page.locator('.eft-svg-overlay path').count(), 30000);
  await page.evaluate(() => emit('ui:toggle-map-mode'));
  await page.getByLabel('Выбор локации').selectOption('customs');
  await page.locator('.eft-svg-overlay [data-map="customs"]').waitFor({ state: 'attached' });
  await sample('released');
  assert.equal(await page.locator('.eft-svg-overlay').count(), 1);
  assert.equal(await page.locator('.eft-svg-overlay path').count(), 0);
}

async function checkVisualRelease(page){
 const dir=resolve('../Tarkov-PvE-Pilot-v0.8.1.2-build'),ref=resolve('../Tarkov-PvE-Pilot-v0.8.0-rc-build/qa-reference-5a8b611');
 const source={customs:'Customs',interchange:'Interchange',lighthouse:'Lighthouse',woods:'Woods','streets-of-tarkov':'StreetsOfTarkov',shoreline:'Shoreline'};
 await page.exposeFunction('fixtureSvg',key=>readFileSync(join(ref,(source[key]??'Customs')+'.svg'),'utf8'));
 await page.exposeFunction('testStash',id=>JSON.parse(readFileSync(join('src-tauri/crates/pilot-core/stash-seed',id+'.json'),'utf8')));
 const select=key=>page.getByLabel('Выбор локации').selectOption(key);
 for (const w of [1600,1440]){
   await page.setViewportSize({width:w,height:900});await page.goto('http://map.test/');
   await page.locator('.eft-svg-overlay').waitFor();await page.getByRole('button',{name:'Слои',exact:true}).click();
   assert.equal(await page.locator('.map-sprite-definitions symbol').count(),12);
   assert.equal((await page.locator('.layer-check-label [data-glyph]').evaluateAll(xs=>new Set(xs.map(x=>x.dataset.glyph)).size)),12);
   const stash=page.getByLabel('Возможные схроны',{exact:true}),guns=page.getByLabel('Архивные установки',{exact:true});
   assert(!await stash.isChecked()&&!await guns.isChecked());await select('lighthouse');await page.locator('.boss-habitat-rocks').waitFor({state:'attached'});await guns.check();assert.equal(await page.locator('.archive-gun').count(),8);
   for(const g of ['spawn-pmc','spawn-scav']){const use='[data-glyph="'+g+'"]';const a=await page.locator('.layer-check '+use).first().evaluate(x=>getComputedStyle(x).color);const b=await page.locator('.raw-spawn '+use).first().evaluate(x=>getComputedStyle(x).color);assert.equal(a,b);}
   await page.screenshot({path:join(dir,'worker-Lighthouse-'+w+'x900.png')});
   await select('interchange');await page.locator('.archive-gun').waitFor({state:'detached'});await stash.check();await page.waitForFunction(()=>document.querySelector('.stash-marker')&&!document.querySelector('.stash-status'));
   await page.waitForFunction(()=>document.querySelector('.stash-marker.cluster'));
   const geometry=await page.locator('.stash-marker.cluster').evaluateAll(xs=>xs.map(m=>{const a=m.querySelector('.pilot-shield>svg').getBoundingClientRect(),b=m.querySelector('.glyph-badge').getBoundingClientRect();return b.left-a.right;}));
   assert(geometry.length&&geometry.every(g=>g>=1),'stash badge touches SVG: '+geometry);
   const overview=await page.locator('.stash-marker').count();assert(overview>0&&overview<89);
   await page.screenshot({path:join(dir,'worker-stashes-'+w+'x900.png')});
   await page.evaluate(()=>emit('ui:toggle-map-mode'));await page.locator('.app-shell.map-mode').waitFor();
   await page.screenshot({path:join(dir,'worker-map-mode-'+w+'x900.png')});await page.evaluate(()=>emit('ui:toggle-map-mode'));
   await page.locator('.app-shell.map-mode').waitFor({state:'detached'});
   if(!await stash.isVisible())await page.getByRole('button',{name:'Слои',exact:true}).click();
   await stash.uncheck();await page.waitForFunction(()=>layersIn('stashPane').length===0);
   for (let i=0;i<5;i++){await stash.check();await page.waitForFunction(()=>layersIn('stashPane').length>0);await stash.uncheck();await page.waitForFunction(()=>layersIn('stashPane').length===0);}
   await page.evaluate(()=>window.deferStash=true);await stash.check();await page.waitForFunction(()=>window.releaseStash);await stash.uncheck();await page.evaluate(()=>{window.deferStash=false;window.releaseStash();delete window.releaseStash});await page.evaluate(()=>framesDone());assert.equal(await page.locator('.stash-marker').count(),0);
   await page.evaluate(()=>window.deferStash=true);await stash.check();await page.waitForFunction(()=>window.releaseStash);await page.evaluate(()=>window.deferStash=false);await select('woods');await page.waitForFunction(()=>document.querySelector('.stash-marker')&&!document.querySelector('.stash-status'));const woodsMarkers=await page.locator('.stash-marker').count();await page.evaluate(()=>window.releaseStash());await page.evaluate(()=>framesDone());assert.equal(await page.locator('.stash-marker').count(),woodsMarkers);
   await stash.uncheck();await page.evaluate(()=>window.rejectStash=true);await stash.check();await page.waitForFunction(()=>document.querySelector('.stash-status')?.textContent.includes('Нет данных о схронах'));assert.equal(await page.locator('.stash-marker').count(),0);await stash.uncheck();
   console.log(w+'x900: 12 matching glyphs, PMC/Scav pigments, 8 archive, Interchange 89 / overview '+overview+', clear badge px '+Math.min(...geometry)+', stale/off/map/error all passed');
 }
}

async function checkSpawnClusters(page) {
  const ref = resolve('../Tarkov-PvE-Pilot-v0.8.0-rc-build/qa-reference-5a8b611');
  const svgs = {customs:'Customs', lighthouse:'Lighthouse', interchange:'Interchange', reserve:'Reserve'};
  await page.exposeFunction('fixtureSvg', key => readFileSync(join(ref,(svgs[key] ?? 'Customs') + '.svg'), 'utf8'));
  const counts = () => page.locator('.raw-spawn .pilot-shield').evaluateAll(nodes => {
    const result = { pmc:[0,0], scav:[0,0] };
    for (const el of nodes) {
      const key = el.dataset.glyph === 'spawn-pmc' ? 'pmc' : 'scav';
      const badge = el.querySelector('.glyph-badge');
      result[key][0]++;
      result[key][1] += badge ? Number(badge.textContent.slice(1)) : 1;
    }
    return result;
  });
  for (const width of [1600,1440]) {
    await page.setViewportSize({width,height:900});
    await page.goto('http://map.test/');
    await page.locator('.eft-svg-overlay').waitFor({state:'attached'});
    await page.getByLabel('Выбор локации').selectOption('lighthouse');
    await page.waitForFunction(()=>document.querySelector('.boss-habitat-island') && document.querySelectorAll('.eft-svg-overlay path').length>100);
    await page.getByRole('button',{name:'Слои',exact:true}).click();
    const pmc=page.getByLabel('Спавны ЧВК',{exact:true}),scav=page.getByLabel('Спавны Диких и ботов',{exact:true});
    await pmc.check();await scav.check();const far=await counts();
    assert.equal(far.pmc[1],65);assert.equal(far.scav[1],95);assert(far.pmc[0]<65 && far.scav[0]<95);
    const selectCount = async () => { await page.evaluate(()=>framesDone(3));return counts(); };
    await page.evaluate(()=>window.testPmc=document.querySelector('.raw-spawn [data-glyph="spawn-pmc"]'));
    await scav.uncheck();assert.deepEqual((await selectCount()).scav,[0,0]);assert(await page.evaluate(()=>window.testPmc.isConnected));
    await scav.check(); await selectCount();
    const before=await page.evaluate(()=>totals());for(let i=0;i<8;i++){await scav.uncheck();await scav.check();}await selectCount();
    assert.deepEqual(await page.evaluate(()=>totals()),before);
    const names=await page.locator('.spawn-cluster').evaluateAll(nodes=>nodes.every(n=>{const badge=n.querySelector('.glyph-badge').getBoundingClientRect(),svg=n.querySelector('svg').getBoundingClientRect();return badge.left>=svg.right}));
    assert(names);
    // This uses the same Leaflet click action that pointer and keyboard invoke.
    await page.evaluate(()=>{const m=layersIn('vectorMarkersPane').find(m=>m.getElement()?.matches('.spawn-cluster'));window.testStartZoom=map.getZoom();m.fire('click')});
    await page.waitForFunction(()=>map.getZoom()>window.testStartZoom);
    await page.evaluate(()=>map.setZoom(map.getMaxZoom(),{animate:false}));await page.waitForFunction(()=>!document.querySelector('.spawn-cluster'));
    assert.deepEqual(await counts(),{pmc:[65,65],scav:[95,95]});
    const expected=catalog.maps.find(m=>m.normalizedName==='lighthouse').spawns.map(s=>[s.position.x,s.position.z].join(',')).sort();
    const actual=await page.evaluate(()=>layersIn('vectorMarkersPane').filter(m=>m.getElement()?.matches('.raw-spawn')).map(m=>[m.getLatLng().lng,m.getLatLng().lat].join(',')).sort());
    assert.deepEqual(actual,expected);
    await pmc.uncheck();await scav.uncheck();await page.waitForFunction(()=>!document.querySelector('.raw-spawn'));
    await page.evaluate(()=>map.fire('zoomend'));assert.deepEqual(await counts(),{pmc:[0,0],scav:[0,0]});
    await pmc.check();await scav.check();await page.getByLabel('Выбор локации').selectOption('interchange');
    await page.waitForFunction(()=>document.querySelector('.boss-habitat-basement'));const other=await counts();
    assert.equal(other.pmc[1],130);assert.equal(other.scav[1],57);
    if(await page.locator('.map-layers-popover').isVisible()) await page.getByRole('button',{name:'Слои',exact:true}).click();
    for (const [index,scavs] of [[1,27],[2,9]]) {
      await page.locator('.map-floors-bar button').nth(index).click();
      const upstairs=await selectCount();assert.equal(upstairs.pmc[1],0);assert.equal(upstairs.scav[1],scavs);
    }
    await page.locator('[title="Журнал квестов"]').click();await page.waitForFunction(()=>!document.querySelector('.leaflet-container'));
    console.log(width+'×900: Lighthouse 65 PMC + 95 Scav → '+far.pmc[0]+' / '+far.scav[0]+' marks; detail 160 exact, filters, switch/unmount OK.');
  }
}


async function checkRelease082(page){
 const dir=resolve('../Tarkov-PvE-Pilot-v0.8.2-build'),ref=resolve('../Tarkov-PvE-Pilot-v0.8.0-rc-build/qa-reference-5a8b611');
 const maps={customs:'Customs',lighthouse:'Lighthouse','streets-of-tarkov':'StreetsOfTarkov'};
 const fresh={state:'fresh',lastAttemptFailed:false,lastSuccessAt:new Date().toISOString()};
 const id='5d494a445b56502f18c98a10',out='59faff1d86f7746c51718c9c',gas='5d1b36a186f7742523398433';
 const item=(id,name,extra)=>({id,name,shortName:name,enSlug:id,width:1,height:1,noFlea:false,pricePerSlot:2000,category:'barter',basePrice:2000,fleaPrice:2000,...extra});
 const market={source:'fixture:pve',updatedAt:new Date().toISOString(),items:[item(gas,'Металлическая канистра',{fleaPrice:20000}),item(out,'Физический биткоин',{noFlea:true,bestTraderPrice:75000,bestTraderName:'Терапевт'}),item('output','Электронный блок',{fleaPrice:9500,buyFromTrader:{priceRub:3200,traderName:'Механик',minTraderLevel:1}}),item('part','Компонент',{fleaPrice:350})]};
 const crafts=[{id:'btc',stationId:id,stationLevel:1,name:'Биткоин-ферма · Физический биткоин',outputItemId:out,outputCount:1,durationSecs:300000,requirements:[]},{id:'board',stationId:'work',stationLevel:2,name:'Верстак · Электронный блок',outputItemId:'output',outputCount:2,durationSecs:3600,requirements:[{item:{id:'part',name:'Компонент'},count:3,foundInRaid:false}]}];
 const progress={activeQuestIds:Object.keys(maps).flatMap(k=>catalog.tasks.filter(t=>t.map?.normalizedName===k&&t.objectives.some(o=>o.zones?.some(z=>z.position||z.outline?.length))).slice(0,3).map(t=>t.id)),completedQuestIds:[],completedObjectiveIds:[],lockedOverrideIds:[],playerLevel:35,lastPveProfileId:null};
 await page.exposeFunction('fixtureBoot082',()=>({cachedCatalog:{...catalog,crafts},questProgress:progress,catalogFreshness:{market:fresh,weapons:fresh,tasks:fresh}}));
 await page.exposeFunction('fixtureMarket082',()=>market);
 await page.exposeFunction('fixtureSvg',key=>readFileSync(join(ref,(maps[key]??'Customs')+'.svg'),'utf8'));
 await page.exposeFunction('testStash',key=>JSON.parse(readFileSync(join('src-tauri/crates/pilot-core/stash-seed',key+'.json'),'utf8')));
 const metrics=[],requests=[];page.on('request',r=>requests.push(r.url()));
 for(const width of [1600,1440]){
   await page.setViewportSize({width,height:900});requests.length=0;await page.goto('http://map.test/');
   await page.locator('.eft-svg-overlay').waitFor();await page.getByRole('button',{name:'Слои',exact:true}).click();
   for(const k of ['Спавны ЧВК','Спавны Диких и ботов','Возможные схроны'])await page.getByLabel(k,{exact:true}).check();
   assert.equal(await page.locator('.map-sprite-definitions symbol').count(),12);
   assert.equal(await page.locator('.layer-check-label [data-glyph="spawn-scav"]').evaluate(x=>x.getBoundingClientRect().width),20);
   await page.getByRole('button',{name:'Слои',exact:true}).click();
   for(const [key,label] of Object.entries(maps)){
     await page.getByLabel('Выбор локации').selectOption(key);
     await page.waitForFunction(k=>window.activeMap?.mapKey===k&&document.querySelector('.eft-svg-overlay path')&&document.querySelector('.stash-marker')&&!document.querySelector('.stash-status'),key);
     await page.waitForFunction(()=>document.querySelector('.raw-spawn')&&document.querySelector('.key-marker')&&document.querySelector('.quest-pin-badge')).catch(async e=>{throw Error(key+' '+JSON.stringify(await page.evaluate(()=>['.raw-spawn','.key-marker','.quest-pin-badge','.stash-marker'].map(s=>[s,document.querySelectorAll(s).length])))+' '+String(e))});
     await page.evaluate(()=>framesDone(5));
     const info=await page.evaluate(()=>{
       const shield=s=>document.querySelector(s);const color=s=>getComputedStyle(shield(s)).color;
       const sizes=[...document.querySelectorAll('.raw-spawn .pilot-shield,.stash-marker .pilot-shield,.key-marker .pilot-shield')].map(x=>x.offsetWidth);
       const quest=shield('.quest-pin-badge [data-glyph=quest]'),q=getComputedStyle(quest),b=getComputedStyle(quest.querySelector('.glyph-badge'));
       return {sizes:[...new Set(sizes)],questSize:quest.offsetWidth,questColor:q.color,outline:q.boxShadow,number:b.color,
         key:color('.key-marker .pilot-shield'),scav:color('.raw-spawn [data-glyph=spawn-scav]'),clusters:document.querySelectorAll('.spawn-cluster').length,keys:document.querySelectorAll('.key-cluster').length,
         zoom:map.getZoom(),maxZoom:map.getMaxZoom(),stash:document.querySelectorAll('.stash-marker').length,stashClusters:document.querySelectorAll('.stash-marker.cluster').length};
     });
     assert.deepEqual(info.sizes,[16]);assert.equal(info.questSize,26);assert.equal(info.questColor,'rgb(255, 200, 61)');assert.equal(info.number,'rgb(16, 27, 30)');assert(info.outline.includes('2px'));assert.equal(info.key,'rgb(214, 200, 158)');assert.equal(info.scav,'rgb(159, 176, 186)');assert(info.clusters>0&&info.keys>0);
     await page.screenshot({path:join(dir,label+'-'+width+'x900.png')});
     await page.evaluate(()=>map.setZoom(map.getMaxZoom(),{animate:false}));await page.waitForFunction(()=>!document.querySelector('.key-cluster,.spawn-cluster,.stash-marker.cluster'));metrics.push({width,map:key,...info});
   }
   assert(!requests.some(url=>/HideoutView-|ProfitLens-/.test(url)));
   await page.locator('[data-tab=hideout]').click();await page.locator('[data-craft=btc]').waitFor();assert((await page.locator('[data-craft=btc]').innerText()).includes('Нет стоимости топлива'));
   await page.getByLabel('Часов на полную металлическую канистру').fill('20');
   assert.equal(await page.getByLabel('Часов на полную металлическую канистру').evaluate(e=>getComputedStyle(e).borderTopWidth),'1px');
   await page.waitForFunction(()=>!document.querySelector('[data-craft=btc]').textContent.includes('Нет стоимости топлива'));
   assert((await page.locator('[data-craft=board]').innerText()).includes('Компонент ×2'));
   await page.screenshot({path:join(dir,'Hideout-'+width+'x900.png')});
   await page.locator('[data-tab=prices]').click();await page.getByRole('button',{name:'Profit Lens · Арбитраж'}).click();await page.locator('[data-deal="cash:output"]').waitFor();assert(await page.locator('[data-deal="barter:plain"]').isVisible());assert.equal(await page.locator('[data-deal="barter:tag"]').count(),0);
   await page.getByLabel('Все варианты, включая ограничения').check();assert((await page.locator('[data-deal="barter:tag"]').innerText()).includes('уровня 25+'));await page.screenshot({path:join(dir,'Profit-Lens-'+width+'x900.png')});
   assert(!requests.some(u=>!u.startsWith('http://map.test/')));assert.equal(await page.evaluate(()=>window.syncRequests.length),0);assert.equal(await page.evaluate(()=>window.reads.weapons),0);
 }
 console.log('v0.8.2 real production DOM, synthetic economic inputs, release screens and local-only reads OK',JSON.stringify(metrics));
}

async function checkMapModeHud(page) {
  const key = 'streets-of-tarkov';
  const city = catalog.maps.find(m => m.normalizedName === key);
  const debtor = catalog.tasks.find(t => t.name === 'Должник');
  const progress = {activeQuestIds:[debtor.id],completedQuestIds:[],completedObjectiveIds:[],lockedOverrideIds:[],playerLevel:40};
  const ref = resolve('../Tarkov-PvE-Pilot-v0.8.0-rc-build/qa-reference-5a8b611');
  let long = false;
  await page.exposeFunction('fixtureBoot082',()=>({
    cachedCatalog: long ? {...catalog,
      maps: catalog.maps.map(m => m===city ? {...m,name:city.name+' · Северо-восточный административный округ'} : m),
      tasks: catalog.tasks.map(t => t===debtor ? {...t,name:'Передать замеры с северо-восточного поста на территории старого промышленного комплекса'} : t)
    } : catalog, questProgress: progress
  }));
  await page.exposeFunction('fixtureSvg',k=>readFileSync(join(ref,(k===key?'StreetsOfTarkov':'Customs')+'.svg'),'utf8'));
  await page.exposeFunction('testStash',id=>JSON.parse(readFileSync(join('src-tauri/crates/pilot-core/stash-seed',id+'.json'),'utf8')));
  const dir=process.argv.find(v=>v.startsWith('--hud-shots='))?.slice('--hud-shots='.length);
  const stage=page.locator('.map-stage'), hud=page.locator('.pilot-hud-strip'), nav=page.locator('.map-mode-nav-bar');
  async function enter(){
    await page.goto('http://map.test/');
    await page.getByLabel('Выбор локации').selectOption(key);
    await page.getByRole('button',{name:'Слои',exact:true}).click();
    await setLayer(page,'stashes',true);
    await page.locator('.stash-marker').first().waitFor({state:'attached'});
    assert.equal(await page.locator('.stash-status').count(),0);
    await page.keyboard.press('Escape');
    await page.locator('.map-mode-switch').click();
    await hud.waitFor();await nav.waitFor();
    assert.match(await nav.textContent(),long?/Передать замеры/:/Должник/);
    assert.match(await hud.textContent(),long?/административный/:/Улицы Таркова/);
  }
  async function size(width){
    await page.evaluate(width=>emit('ui:map-mini-rect',{left:30,top:35,width,height:420,right:1600-30-width,bottom:445,targetWidth:1600,targetHeight:900}),width);
    await page.waitForFunction(w=>document.querySelector('.is-mini-card')?.clientWidth===w,width);
    await page.locator('.fit-all-map').click();
    await page.evaluate(()=>framesDone(4));
  }
  async function layout(label, wrapped){
    const info=await stage.evaluate(el=>{
      const box=n=>n.getBoundingClientRect(), stage=box(el);
      const [s,n,b]=['.pilot-hud-strip','.map-mode-nav-bar','.fit-all-map'].map(k=>box(el.querySelector(k)));
      const tools=[...el.querySelector('.map-mode-footer-tools').children].map(box);
      return {width:stage.width, ends:[s.right,n.right,b.left,b.right,stage.right], wrapped:s.bottom<=n.top, beside:s.right<=n.left && Math.min(s.bottom,n.bottom)>Math.max(s.top,n.top),
        safe:[s,n].every(r=>r.left>=stage.left && r.right<=b.left && r.top>=stage.top && r.bottom<=stage.bottom && tools.every(t=>t.bottom<=r.top))&&b.right<=stage.right,
        markers:el.querySelectorAll('.stash-marker').length};
    });
    assert.equal(info.safe,true,JSON.stringify(info));assert.equal(info.wrapped,wrapped,JSON.stringify(info));assert.equal(info.beside,!wrapped,JSON.stringify(info));
    assert.equal(await page.locator('.stash-status').count(),0);
    assert(info.markers>0,JSON.stringify(info));
    if(dir)await stage.screenshot({path:join(dir,label+'.png')});
    console.log(label,JSON.stringify(info));
  }
  await page.setViewportSize({width:1600,height:900}); await enter();
  await size(800); await layout('hud-wide',false);
  const threshold=await stage.evaluate(el=>{
    const row=el.querySelector('.map-mode-footer-row'), groups=row.querySelector('.pilot-mode-hud');
    const width=el=>el.getBoundingClientRect().width;
    return Math.ceil(width(el)-width(row)+width(groups)+parseFloat(getComputedStyle(row).columnGap)+width(row.querySelector('.fit-all-map')));
  });
  await size(threshold);await layout('hud-just-fits',false);
  await size(threshold-1);await layout('hud-one-pixel-short',true);
  await size(320); await layout('hud-narrow',true);
  await size(800); await layout('hud-reexpanded',false);
  const glyph=page.locator('.stash-marker:not(.cluster)').first();
  await glyph.evaluate(el=>el.dispatchEvent(new MouseEvent('mouseover',{bubbles:true})));
  await page.locator('.leaflet-tooltip').filter({hasText:/бочка|схрон/i}).first().waitFor();
  const opener=page.getByRole('button',{name:'Управление Map Mode',exact:true});
  await opener.click(); await setLayer(page,'stashes',false);
  await page.waitForFunction(()=>!document.querySelector('.stash-marker'));
  await page.evaluate(()=>window.rejectStash=true); await setLayer(page,'stashes',true);
  await page.getByRole('status').filter({hasText:'Нет данных о схронах'}).waitFor();
  await setLayer(page,'stashes',false);await page.evaluate(()=>window.rejectStash=false);await setLayer(page,'stashes',true);
  await page.locator('.stash-marker').first().waitFor({state:'attached'}); assert.equal(await page.locator('.stash-status').count(),0);
  long=true;await enter();
  await size(800);await layout('hud-long',true);
  await size(320);await layout('hud-long-narrow',true);
  await page.evaluate(panel=>emit('eft:active-exfils',panel),{mapKey:key,extractIds:[city.extracts[0].id],transitIds:[],raidSecondsLeft:300});
  await hud.getByTestId('active-exfils-badge').waitFor();
  await layout('hud-active-exfil',true);
  assert((await hud.getByTestId('active-exfils-badge').boundingBox()).height<64,'active O+O badge should not wrap letter by letter');
}

async function checkRelease083(page){
 const captureAt=process.argv.find(s=>s.startsWith('--capture083='))?.slice('--capture083='.length);
 if(captureAt)mkdirSync(captureAt);
 const ref=resolve('../Tarkov-PvE-Pilot-v0.8.0-rc-build/qa-reference-5a8b611');
 const gunzipSync=createRequire(import.meta.url)('node:zlib').gunzipSync;
 const weapons=JSON.parse(gunzipSync(readFileSync('tests/fixtures/weapon_catalog_20261210.json.gz')));
 const task=catalog.tasks.find(t=>t.id==='5ac2428686f77412450b42bf');
 const base=weapons.weapons.find(w=>w.id==='5926bb2186f7744b1c6c6e60')??weapons.weapons[0];
 const progress={activeQuestIds:[task.id],completedQuestIds:[],completedObjectiveIds:[],lockedOverrideIds:[],playerLevel:40,lastPveProfileId:null};
 const rails=[{id:"fixture-raid",mapKey:"customs",side:"pmc",startedAt:new Date().toISOString(),endedAt:new Date().toISOString(),durationSecs:420,outcome:"completed",questsCompleted:["q"],questsStarted:[],questsFailed:[]}];
 const build=(id,name)=>({id,name,weaponId:base.id,slots:{},ammoId:null,updatedAt:new Date().toISOString()});
 await page.exposeFunction('fixtureBoot082',()=>({cachedCatalog:catalog,questProgress:progress,weaponBuilds:[build("a","QA вариант А"),build("b","QA вариант Б")]}));
 await page.exposeFunction('fixtureWeapons083',()=>weapons);
 await page.exposeFunction('fixtureRaid083',()=>rails);
 await page.exposeFunction('fixtureAnnotate083',args=>{assert.equal(args.id,rails[0].id);rails[0].note=args.note;rails[0].tags=args.tags;});
 const svgs={customs:'Customs',shoreline:'Shoreline'};
 await page.exposeFunction('fixtureSvg',key=>readFileSync(join(ref,(svgs[key]??'Customs')+'.svg'),'utf8'));
 for(const [width,height] of [[1440,900],[1600,900],[2560,1440]]){
   await page.setViewportSize({width,height});await page.goto('http://map.test/');
   await page.locator('.eft-svg-overlay path').first().waitFor({state:'attached'});
   await page.getByRole('button',{name:'Слои',exact:true}).click();
   assert.equal(await page.locator('.pilot-layer-group').count(),5);assert.equal(await page.locator('.pilot-layer-pill').count(),17);
   assert.equal(await page.locator('.pilot-layer-group:first-of-type svg').count(),1);
   assert.equal(await page.locator('.pilot-layer-pill svg').count(),13);
   if(captureAt&&width===1440)await page.screenshot({path:join(captureAt,'pilot083-layers-1440x900.png')});
   await page.keyboard.press("Escape");
   {
      await page.evaluate(()=>emit('ui:toggle-map-mode'));
      const opener=page.getByRole('button',{name:'Управление Map Mode',exact:true});
      await opener.click();
      await page.locator('.map-mode-layers-popover .pilot-layer-group').first().waitFor();
      const hud=page.locator('.pilot-hud-strip'),nav=page.locator('.map-mode-nav-bar');
      await hud.waitFor();await nav.waitFor();
      assert.match(await nav.textContent(),/Выход:/);
      assert.match(await hud.textContent(),/O\+O: нет данных/);
      const rects=()=>page.locator('.pilot-mode-hud').evaluate(root=>{
        const bounds=root.closest('.map-stage').getBoundingClientRect();
        const h=root.querySelector('.pilot-hud-strip').getBoundingClientRect(),n=root.querySelector('.map-mode-nav-bar').getBoundingClientRect();
        return {separate:(h.right<=n.left||h.bottom<=n.top)&&h.width>0&&n.width>0,inside:h.top>=bounds.top&&n.bottom<=bounds.bottom&&h.right<=bounds.right};
      });
      assert.deepEqual(await rects(),{separate:true,inside:true});
      if(captureAt&&width===1600)await page.screenshot({path:join(captureAt,'pilot083-map-mode-1600x900.png')});
      await page.evaluate(panel=>emit('eft:active-exfils',panel),{mapKey:'customs',extractIds:[exit.id],transitIds:[],raidSecondsLeft:300});
      await hud.getByTestId('active-exfils-badge').waitFor();
      assert.match(await hud.textContent(),/05:00/);
      assert.deepEqual(await rects(),{separate:true,inside:true});
      await page.evaluate(()=>emit('eft:raid-ended',{}));
      await page.evaluate(()=>emit('ui:toggle-map-mode'));
   }
   await page.locator('.nav-tab[title="Журнал квестов"]').click();
   await page.getByLabel('Поиск по квестам').fill(task.name);
   await page.locator('[data-task-id="'+task.id+'"]').getByRole('button',{name:'Собрать',exact:true}).click();
   const panel=page.getByTestId('gunsmith-panel');
   await panel.waitFor();
   const worker=page.waitForEvent('worker');
   await panel.getByRole('button',{name:'Рассчитать игровые варианты'}).click();
   assert.match((await worker).url(),/weaponBuilder\.worker/);
   await panel.locator('[data-state]').waitFor();
   assert.match(await panel.textContent(),/Проверено/);
   await page.getByRole('button',{name:'Сравнить две сборки'}).click();
   const selects=page.locator('[aria-label="Сравнение игровых сборок"] select');
   await selects.nth(0).selectOption("a"); await selects.nth(1).selectOption("b");
   const table=page.locator('[aria-label="Сравнение игровых сборок"] table');await table.waitFor();
   assert.equal(await table.locator('tbody tr').count(),6);
   if(captureAt&&width===2560)await page.screenshot({path:join(captureAt,'pilot083-compare-2560x1440.png')});
   if(width===1440){
     await page.getByRole('button',{name:'История рейдов',exact:true}).click();
     await page.getByRole('button',{name:'Заметка и теги'}).click();
     await page.getByLabel('Заметка к рейду').fill("QA локально");
     await page.getByLabel('Теги через запятую').fill("квест, вечер");
     await page.getByRole('button',{name:'Сохранить',exact:true}).click();
     await page.locator('.raid-annotation').getByText('QA локально').waitFor();
     assert.deepEqual(rails[0].tags,["квест","вечер"]);
   }
   await page.locator('[data-tab="weapons"]').click();
   await page.locator('.weapon-card').first().click();
   await page.getByTestId('weapon-build-name-input').fill('QA ожидает ответа');
   const saved = page.locator('.weapon-saved-chip').filter({hasText:'QA ожидает ответа'});
   for (const ok of [false,true]) {
     await page.getByTestId('btn-save-weapon-build').click();
     await page.waitForFunction(() => window.pendingCollection?.cmd === 'save_weapon_builds');
     assert.equal(await saved.count(),0);
     assert.equal(await page.getByText('Сборка сохранена').count(),0);
     await page.evaluate(value => window.finishCollection(value),ok);
     if (!ok) {
       await page.getByRole('alert').filter({hasText:'QA отказ записи'}).waitFor();
       assert.equal(await saved.count(),0);
     } else {
       await page.getByText('Сборка сохранена').waitFor();
       await saved.first().waitFor();
     }
   }
   await page.locator('[data-tab="cultist"]').click();
   const toggle = page.getByTestId('cultist-amulet-toggle');
   await toggle.click();
   await page.waitForFunction(() => window.pendingCollection?.cmd === 'save_cultist_state');
   assert.equal(await toggle.isChecked(),false);
   await page.evaluate(() => window.finishCollection(true));
   await page.waitForFunction(() => document.querySelector('[data-testid="cultist-amulet-toggle"]').checked);
   console.log('v0.8.3 production UI',width,height,'worker + compare + delayed IPC OK');
 }
}
const browser = await chromium.launch({ channel: 'chrome', headless: true });
try {
  const viewport = memory ? (process.argv.includes('--16-10') ? { width: 1920, height: 1200 } : { width: 2560, height: 1440 }) : { width: 1280, height: 840 };
  const page = await browser.newPage({ viewport });
  page.setDefaultTimeout(6000);
  const errors = [];
  page.on('pageerror', e => { errors.push(e.message); console.error(e.message); });
  await page.route('**/*', route => {
    const url = new URL(route.request().url());
    if (url.origin !== 'http://map.test') return route.abort();
    const path = join(dist, url.pathname === '/' ? 'index.html' : url.pathname);
    return existsSync(path) ? route.fulfill({ path }) : route.fulfill({ status: 404 });
  });
  await page.addInitScript(mockDesktop, { taskId: task.id, objectiveId: task.objectives[0].id, memory,
    gameTest: process.argv.includes('--game-mode'), reduced: process.argv.includes('--reduced') });
  if (process.argv.includes('--game-mode')) await checkGameMode(page);
  else if (process.argv.includes('--mapmode-hud')) await checkMapModeHud(page);
  else if (process.argv.includes('--release083')) await checkRelease083(page);
  else if (process.argv.includes('--release082')) await checkRelease082(page);
  else if (process.argv.includes('--resources')) await checkResources(page);
  else if (process.argv.includes('--spawn-clusters')) await checkSpawnClusters(page);
  else if (process.argv.includes('--visual-release')) await checkVisualRelease(page);
  else if (memory) await checkMemory(page);
  else if (process.argv.includes('--stability')) await checkStability(page);
  else await checkMap(page);
  assert.deepEqual(errors, []);
} finally { await browser.close(); }
