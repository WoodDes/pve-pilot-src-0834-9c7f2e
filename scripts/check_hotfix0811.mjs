// Production UI, isolated Chrome contexts. No installed app or game profile is used.
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { existsSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
const { chromium } = createRequire(import.meta.url)("playwright-core");
const dist = resolve("dist"), origin = "http://localhost:48933", prefix = "tarkov_pve_pilot_";
const tasks = JSON.parse(readFileSync("src/data/seed_catalog_ru.json", "utf8")).tasks;
const pairs = [["596a0e1686f7741ddf17dbee","596a101f86f7741ddb481582"],["669fa38fad7f1eac2607ed46","669fa3910c828825de06d69f"]];
const browser = await chromium.launch({ channel: "chrome", headless: true });
const errors = [];
async function context(seed = {}) {
  const ctx = await browser.newContext({ viewport:{width:1440,height:900} });
  ctx.setDefaultTimeout(8000);
  await ctx.route("**/*", r => {
    const url = new URL(r.request().url());
    if (url.origin !== origin) return r.abort();
    const file = join(dist, url.pathname === "/" ? "index.html" : url.pathname);
    return existsSync(file) ? r.fulfill({path:file}) : r.fulfill({status:404});
  });
  await ctx.addInitScript(({values,site}) => { if (location.origin !== site) return; for(const [k,v] of Object.entries(values)) if(localStorage.getItem(k) === null) localStorage.setItem(k,v); }, {values:seed,site:origin});
  ctx.on("page", p => p.on("pageerror", e => errors.push(e.message)));
  return ctx;
}
async function open(ctx) {
  const p = await ctx.newPage(); await p.goto(origin);
  await p.locator('[title="Журнал квестов"]').click(); return p;
}
async function select(p,task,kind) {
  await p.getByLabel("Поиск по квестам").fill(task.name);
  await p.getByLabel("Статус квеста «" + task.name + "»").selectOption(kind);
}
const get = (p,key) => p.evaluate(k => localStorage.getItem(k),prefix+key);
try {
  for (const rev of [false,true]) {
    const ctx = await context(), pages = [await open(ctx),await open(ctx)];
    const edits = tasks.filter(t=>t.name && !pairs.flat().includes(t.id)).slice(0,2);
    for (const i of rev?[1,0]:[0,1]) {
      await select(pages[i],edits[i],"active");
      await pages[i].waitForFunction(([k,id])=>JSON.parse(localStorage.getItem(k)??"{}").activeQuestIds?.includes(id),[prefix+"progress",edits[i].id]);
    }
    const final = JSON.parse(await get(pages[0],"progress"));
    assert(edits.every(t=>final.activeQuestIds.includes(t.id)));
    await ctx.close();
  }
  for (const [a,b] of pairs) for (const [yes,no] of [[a,b],[b,a]]) {
    const ctx = await context(), page = await open(ctx);
    const task = tasks.find(t => t.id === yes), other = tasks.find(t => t.id === no);
    await select(page,task,"completed");
    const dlg=page.getByRole("dialog",{name:"Необратимая развилка"});
    assert((await dlg.textContent()).includes(other.name));
    await dlg.getByRole("button",{name:"Отмена"}).click();
    assert.equal(await get(page,"progress"),null); assert.equal(await get(page,"progress_snapshots"),null);
    await select(page,task,"completed"); await dlg.getByRole("button",{name:"Создать снимок и сдать"}).click();
    await page.waitForFunction(([k,id])=>JSON.parse(localStorage.getItem(k)??"{}").completedQuestIds?.includes(id),[prefix+"progress",yes]);
    const snaps=JSON.parse(await get(page,"progress_snapshots")); assert.equal(snaps.length,1);
    assert(!snaps[0].progress.completedQuestIds.includes(yes));
    await select(page,other,"completed");
    await page.getByRole("alert").waitFor();
    assert(!JSON.parse(await get(page,"progress")).completedQuestIds.includes(no));
    assert.equal(JSON.parse(await get(page,"progress_snapshots")).length,1); await ctx.close();
  }
  const bad = "{damaged", ctx = await context({[prefix+"markers"]:bad});
  const p = await ctx.newPage(); await p.goto(origin);
  await p.getByRole("alert").filter({hasText:"Пользовательские метки"}).waitFor();
  await p.locator('[title="Журнал квестов"]').click(); await p.getByLabel("Поиск по квестам").waitFor();
  assert.equal(await get(p,"markers"),bad); await ctx.close();
  assert.deepEqual(errors,[]);
  console.log("Two real tabs, both orders; all 4 fork choices/cancel/confirm/conflict; corrupted markers isolated: OK.");
} finally { await browser.close(); }
