// Browser acceptance against production assets, isolated synthetic profile, zero external requests.
import assert from "node:assert/strict";
import {createRequire} from "node:module";
import {existsSync,readFileSync} from "node:fs";
import {join,resolve} from "node:path";
const {chromium}=createRequire(import.meta.url)("playwright-core");
const dist=resolve("dist"), prefix="tarkov_pve_pilot_";
const seed=JSON.parse(readFileSync("src/data/seed_catalog_ru.json","utf8"));
const first=seed.tasks.find(t=>t.id==="5c51aac186f77432ea65c552").objectives[0].items[0].id;
const q=seed.tasks.find(t=>t.id==="597a0f5686f774273b74f676");
const browser=await chromium.launch({channel:"chrome",headless:true});
try {
  const page=await browser.newPage({viewport:{width:1440,height:900}});
  const requests=[],errors=[];
  page.on("pageerror",e=>errors.push(e.message));
  await page.route("**/*",r=>{
    const u=new URL(r.request().url()); requests.push(u.href);
    if(u.origin!=="http://localhost:48931")return r.abort();
    const p=join(dist,u.pathname==="/"? "index.html":u.pathname);
    return existsSync(p)?r.fulfill({path:p}):r.fulfill({status:404});
  });
  await page.goto("http://localhost:48931/");
  await page.evaluate(({prefix,first})=>localStorage.setItem(prefix+"item_stock_[null,null,null]",JSON.stringify({[first]:{fir:1,regular:0}})),{prefix,first});
  await page.locator('[title="Журнал квестов"]').click();
  const toggle=page.getByRole("button",{name:"Путь к Каппе"});
  await toggle.waitFor();
  assert(!requests.some(r=>/KappaRunway-|questForkGuard-/.test(r)));
  await toggle.click(); const panel=page.getByRole("region",{name:"Витрина Коллекционера"});
  await panel.getByText(/Целей: 44.*Готово к сдаче: 1/).waitFor();
  assert.equal(await panel.locator("ul li").count(),44); assert.equal(await panel.locator("ol li").count(),22);
  await toggle.click();
  const search=page.getByLabel("Поиск по квестам"),stat=page.getByLabel("Статус квеста «"+q.name+"»");
  await search.fill(q.name); await stat.selectOption("completed");
  const dlg=page.getByRole("dialog",{name:"Необратимая развилка"});
  await dlg.getByRole("button",{name:"Отмена"}).click();
  const snapshots=()=>page.evaluate(k=>JSON.parse(localStorage.getItem(k)??"[]"),prefix+"progress_snapshots");
  assert.equal((await snapshots()).length,0);
  await stat.selectOption("completed");
  await dlg.getByRole("button",{name:"Создать снимок и сдать"}).click();
  await page.waitForFunction(k=>JSON.parse(localStorage.getItem(k)??"{}").forkChoices?.chemical4==="skier",prefix+"progress");
  assert.equal((await snapshots()).length,1);
  assert(!requests.some(r=>r.includes("json.tarkov.dev")));
  assert.deepEqual(errors,[]);
  console.log("Offline Kappa 44/22, FiR stock, lazy chunks, fork cancel/commit, one pre-change snapshot: OK");
} finally {await browser.close();}
