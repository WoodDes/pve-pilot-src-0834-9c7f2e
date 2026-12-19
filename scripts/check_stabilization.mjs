// Production entry point, synthetic journal and temporary Chromium storage.
import { strict as assert } from "node:assert";
import { readFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { gunzipSync } from "node:zlib";
import { chromium } from "playwright-core";

const {tasks} = JSON.parse(readFileSync("src/data/seed_catalog_ru.json"));
const weapons = gunzipSync(readFileSync("tests/fixtures/weapon_catalog_20261210.json.gz"));
const browser = await chromium.launch({channel:"chrome",headless:true});
try {
  for (const [width,height] of [[1440,900],[1600,900],[2560,1440]]) {
    const page = await browser.newPage({viewport:{width,height}});
    page.setDefaultTimeout(8000);
    const errors = [];
    page.on("pageerror",e => errors.push(e.message));
    await page.route("**/*",route => {
      const url = new URL(route.request().url());
      if (url.origin !== "http://localhost:48932") return route.abort();
      if (url.pathname === "/e2e-live-weapons.json")
        return route.fulfill({body:weapons,contentType:"application/json"});
      const path = join("dist",url.pathname === "/" ? "index.html" : url.pathname);
      return existsSync(path) ? route.fulfill({path}) : route.fulfill({status:404});
    });
    await page.addInitScript(() => {
      const prefix = "tarkov_pve_pilot_";
      if (!localStorage.getItem(prefix+"progress"))
        localStorage.setItem(prefix+"progress",JSON.stringify({playerLevel:40,activeQuestIds:[],
          completedQuestIds:[],completedObjectiveIds:[],lockedOverrideIds:[],lastPveProfileId:null}));
      const original = Storage.prototype.setItem;
      Storage.prototype.setItem = function(key,value) {
        if (window.deny && /_(cultist_state|weapon_builds)$/.test(key))
          throw new DOMException("test","QuotaExceededError");
        original.call(this,key,value);
      };
    });
    const tab = id => page.locator('[data-tab="'+id+'"]').click();
    const journal = async task => {
      await page.getByLabel("Поиск по квестам").fill(task.name);
      return page.locator('[data-task-id="'+task.id+'"]');
    };
    const alert = page.locator(".map-mode-banner[role=alert]");
    const save = page.getByRole("button",{name:"Сохранить",exact:true});
    const amulet = page.getByTestId("cultist-amulet-toggle");
    await page.goto("http://localhost:48932/");
    await tab("quests");
    const ids = [];
    for (const name of ["Закрыть небо","Навести мосты","Опасная дорога"]) {
      const task = tasks.find(t => t.name === name);
      await (await journal(task)).getByText("С цепочкой предыдущих").click();
      ids.push(task.id);
      await page.waitForFunction(id => JSON.parse(localStorage.tarkov_pve_pilot_progress).completedQuestIds.includes(id) || document.querySelector("dialog[open]"),task.id);
      if (await page.locator("dialog[open]").count()) await page.getByText("Сдать квест",{exact:true}).click();
      await page.waitForFunction(id => JSON.parse(localStorage.tarkov_pve_pilot_progress).completedQuestIds.includes(id),task.id);
      const progress = await page.evaluate(() => JSON.parse(localStorage.tarkov_pve_pilot_progress));
      assert.deepEqual(progress.completedQuestIds,ids);
      assert.deepEqual(progress.forkChoices ?? {},{});
    }
    await (await journal(tasks.find(t => t.id === "597a0f5686f774273b74f676"))).locator("select").selectOption("completed");
    await page.getByRole("dialog").waitFor();
    await page.evaluate(() => {
      const p = JSON.parse(localStorage.tarkov_pve_pilot_progress);
      localStorage.tarkov_pve_pilot_progress = JSON.stringify({...p,completedObjectiveIds:["peer"]});
    });
    await page.getByText("Создать снимок и сдать").click();
    await alert.filter({hasText:"Прогресс изменился"}).waitFor();
    assert.deepEqual(await page.evaluate(() => JSON.parse(localStorage.tarkov_pve_pilot_progress).completedObjectiveIds),["peer"]);
    await (await journal(tasks.find(t => t.id === "639872fe8871e1272b10ccf6"))).getByText("Собрать",{exact:true}).click();
    const panel = page.getByTestId("gunsmith-panel");
    await panel.getByText("Рассчитать игровые варианты").click();
    await panel.locator("[data-state]").waitFor();
    await panel.getByText("Открыть игровой вариант").click();
    await page.getByText("300 м",{exact:true}).first().waitFor();
    await page.evaluate(() => window.deny = true);
    await save.click();
    await alert.filter({hasText:"QuotaExceededError"}).waitFor();
    assert.equal(await page.getByText("Сборка сохранена").count(),0);
    await page.evaluate(() => window.deny = false);
    await save.click();
    await page.getByText("Сборка сохранена").waitFor();
    await tab("cultist");
    await page.evaluate(() => window.deny = true);
    await amulet.click();
    await alert.filter({hasText:"Круг Сектантов"}).waitFor();
    assert.equal(await amulet.isChecked(),false);
    await page.evaluate(() => window.deny = false);
    await amulet.click();
    await page.waitForFunction(() => JSON.parse(localStorage.tarkov_pve_pilot_cultist_state).amuletEnabled);
    await page.evaluate(() => {
      localStorage.tarkov_pve_pilot_cultist_state = "{";
      localStorage.tarkov_pve_pilot_weapon_builds = "[";
    });
    await page.reload();
    await alert.filter({hasText:"Запись отключена"}).waitFor();
    await tab("cultist");
    await amulet.click();
    assert.equal(await amulet.isChecked(),false);
    await tab("weapons");
    await page.locator(".weapon-card").first().click();
    await save.click();
    await alert.filter({hasText:"Сборки"}).waitFor();
    assert.deepEqual(await page.evaluate(() => [localStorage.tarkov_pve_pilot_cultist_state,localStorage.tarkov_pve_pilot_weapon_builds]),["{","["]);
    assert.equal(await page.getByText("Сборка сохранена").count(),0);
    assert.deepEqual(errors,[]);
    console.log(width,height,"OK chains, stale fork, HK, quota, retry, corrupt collections");
    await page.close();
  }
} finally { await browser.close(); }
