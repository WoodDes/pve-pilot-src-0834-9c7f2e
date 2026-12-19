// Headless Chrome regression, synthetic IPC only. Run from the repo after build.
// Optional: node scripts/check_builder_memory.mjs --dist <dir> --reference <svg-dir> --scratch <dir> --output <json>
// Separate browser/profile per scenario. Cycle 1 and 20 share the same baseline in each process.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
const {chromium} = createRequire(import.meta.url)("playwright-core");
const arg = (n, fallback) => { const i=process.argv.indexOf("--"+n); return i<0 ? fallback : process.argv[i+1]; };
const repo=resolve("."), dist=resolve(arg("dist","dist"));
const reference=resolve(arg("reference","../Tarkov-PvE-Pilot-v0.8.0-rc-build/qa-reference-5a8b611"));
const scratch=resolve(arg("scratch","../qa-temp-0831")), origin="http://memory-fixture.test";
if (!relative(repo,scratch).startsWith(".."+sep) || scratch===dirname(repo)) throw Error("Scratch must be a dedicated directory outside checkout");
const assets=join(dist,"assets");
const seed=stem=>JSON.parse(readFileSync(join(assets,readdirSync(assets).find(x=>x.startsWith(stem+"-")&&x.endsWith(".json"))),"utf8"));
const tasks=seed("seed_catalog_ru").tasks, weapons=seed("seed_weapons_ru");
const task=tasks.find(t=>t.map?.normalizedName==="customs" && t.objectives[0].zones?.length);
const witnesses=Object.fromEntries(["weapons","mods","ammos","presets"].map(k=>[weapons[k][0].id,k]));
const harness=readFileSync("scripts/check_map.mjs","utf8");
const a=harness.indexOf("function mockDesktop("), end=/^}\r?$/m.exec(harness.slice(a));
assert(a>=0 && end,"mockDesktop fixture missing"); const mock=harness.slice(a,a+end.index+1);
const fixtureImage=readFileSync("src-tauri/icons/128x128.png");
const maps=Object.fromEntries([["customs","Customs"],["streets-of-tarkov","StreetsOfTarkov"]].map(([key,file])=>[key,readFileSync(join(reference,file+".svg"),"utf8").replace(/<path\b/,'<path data-memory-map="'+key+'"')]));
mkdirSync(scratch,{recursive:true}); const own=mkdtempSync(join(scratch,"chrome-search-"));
const chrome=arg("chrome",process.platform==="win32"?"C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe":undefined);
const mb=n=>Math.round(n/1048576*100)/100;
function addProbe(ids) {
  // Weak witnesses for maps populated with a known catalog ID AND the original item.
  // Distinguishes retained JS indices from allocator/process high-water marks.
  const indices=[], seen=new WeakSet(), set=Map.prototype.set;
  Map.prototype.set=function(k,v) {
    if(typeof k==="string" && Object.hasOwn(ids,k) && v?.id===k && !seen.has(this)){
      seen.add(this);indices.push([ids[k],new WeakRef(this)]);
    }
    return set.call(this,k,v);
  };
  const rpt={started:0,terminated:0,dispatched:0,returned:0};
  const NativeWorker=window.Worker;
  window.Worker=class extends NativeWorker {
    constructor(...args){ super(...args);rpt.started++;this.addEventListener("message",e=>{if(e.data?.type==="result")rpt.returned++;}); }
    postMessage(...args){if(args[0]?.type==="build")rpt.dispatched++;return super.postMessage(...args);}
    terminate(){rpt.terminated++;super.terminate();}
  };
  window.probeMemory=()=> {
    const indexLive={}, indexObserved={};
    for(const [kind,ref] of indices){indexObserved[kind]=(indexObserved[kind]||0)+1;if(ref.deref())indexLive[kind]=(indexLive[kind]||0)+1;}
    const images=[...document.images];
    return {indexLive,indexObserved,workers:{...rpt},attachedElements:document.querySelectorAll("*").length,
      images:images.length,completeImages:images.filter(i=>i.complete&&i.naturalWidth).length,
      // Estimated visible RGBA surface, NOT decoded-cache memory or GPU allocation.
      imagePixelProxyBytes:images.reduce((s,i)=>s+i.naturalWidth*i.naturalHeight*4,0),
      svgPaths:document.querySelectorAll(".eft-svg-overlay path").length};
  };
}
let counterExe, counterError;
function prepareCounter() {
  if(process.platform!=="win32")return;
  // PROCESS_MEMORY_COUNTERS_EX2, query-limited access. Never enumerate other applications.
  const cs=join(own,"ProcessCounters.cs");counterExe=join(own,"ProcessCounters.exe");
  writeFileSync(cs,`using System; using System.Runtime.InteropServices;
class P {
 [StructLayout(LayoutKind.Sequential)] struct M {public uint size,faults;public UIntPtr peakWS,ws,peakPaged,paged,peakNonPaged,nonPaged,commit,peakCommit,privateBytes,privateWS; public ulong sharedCommit;}
 [DllImport("kernel32.dll")] static extern IntPtr OpenProcess(uint access,bool inherit,int id);
 [DllImport("kernel32.dll")] static extern bool CloseHandle(IntPtr h);
 [DllImport("kernel32.dll")] static extern bool K32GetProcessMemoryInfo(IntPtr h,ref M m,uint size);
 static int Main(string[] args) {foreach(var id in args){int pid=int.Parse(id);if(pid<=0)return 1;IntPtr h=OpenProcess(0x1000,false,pid);if(h==IntPtr.Zero)return 2;try{M m=new M();m.size=(uint)Marshal.SizeOf(typeof(M));if(!K32GetProcessMemoryInfo(h,ref m,m.size)||m.privateWS==UIntPtr.Zero)return 3;Console.WriteLine(pid+" "+m.privateWS.ToUInt64()+" "+m.privateBytes.ToUInt64());}finally{CloseHandle(h);}}return 0;}
}`);
  try{execFileSync(join(process.env.SystemRoot,"Microsoft.NET","Framework64","v4.0.30319","csc.exe"),["/nologo","/platform:x64","/out:"+counterExe,cs],{env:{...process.env,TEMP:own,TMP:own,APPDATA:own,LOCALAPPDATA:own},windowsHide:true});}
  catch(e){counterError=String(e);counterExe=null;}
}
async function workingSet(control,attempt=0){
  if(!counterExe)return {privateWorkingSetMiB:null,note:counterError || "Windows process counter unavailable"};
  try{
    const {processInfo}=await control.send("SystemInfo.getProcessInfo");
    const ids=processInfo.map(x=>Number(x.id));assert(ids.every(x=>Number.isSafeInteger(x)&&x>0));
    const lines=execFileSync(counterExe,ids.map(String),{encoding:"utf8",windowsHide:true,timeout:12000}).trim().split(/\r?\n/);
    const rows=lines.map(line=>{const [IDProcess,WorkingSetPrivate,PrivateBytes]=line.split(" ").map(Number);return {IDProcess,WorkingSetPrivate,PrivateBytes};});
    const perProcess=Object.fromEntries(processInfo.map(info=>{const r=rows.find(x=>x.IDProcess==info.id);
      assert(r&&Number.isFinite(Number(r.WorkingSetPrivate)));return [info.id,{kind:info.type,pws:Number(r.WorkingSetPrivate),privateBytes:Number(r.PrivateBytes)}];}));
    return {privateWorkingSetMiB:mb(Object.values(perProcess).reduce((a,v)=>a+v.pws,0)), perProcess};
  }catch(e){
    // A Chrome utility process may exit between the two APIs. Retake the entire group, never sum partial PID data.
    if(attempt<2){await new Promise(r=>setTimeout(r,150));return workingSet(control,attempt+1);}
    return {privateWorkingSetMiB:null,note:"Windows private counters unavailable: "+String(e).slice(0,200)};
  }
}
const result={engine:"Headless Chrome; not native WebView2/EFT",viewport:"1600x900@1",scenarioRuns:[],method:"Same seed catalog and real local Streets SVG, fresh browser/profile per arm. Forced GC before JS/DOM samples; 1 and 20 are paired repeated measures. Index weak witnesses run only on page thread. Primary arms block image requests; idle-images supplies the same local 128x128 PNG at each requested art URL, never external traffic. Image count/surface are proxies, GPU decoded cache is not measured. No additive attribution of process bytes."};
const report=arg("output",null);
try{
 prepareCounter();
 for(const mode of ["neutral","idle","solve","idle-images"]){
  const work=join(own,mode); for(const dir of ["user","roaming","local","tmp","downloads","traces"])mkdirSync(join(work,dir),{recursive:true});
  const env={...process.env,APPDATA:join(work,"roaming"),LOCALAPPDATA:join(work,"local"),TEMP:join(work,"tmp"),TMP:join(work,"tmp"),TMPDIR:join(work,"tmp")};
  const ctx=await chromium.launchPersistentContext(join(work,"user"),{env,headless:true,...(chrome?{executablePath:chrome}:{}),
    viewport:{width:1600,height:900},deviceScaleFactor:1,downloadsPath:join(work,"downloads"),tracesDir:join(work,"traces"),
    args:["--disable-background-networking","--disable-component-update","--disable-sync","--no-first-run"]});
  try{
   const browser=ctx.browser(), control=await browser.newBrowserCDPSession(), page=ctx.pages()[0], cdp=await ctx.newCDPSession(page), errors=[];
   let imageRequests=0, fixtureResponses=0;
   page.setDefaultTimeout(15000);page.on("pageerror",e=>{errors.push(e.message);console.error("Page:",e.message);});
   await ctx.route("**/*",r=>{const u=new URL(r.request().url());
    if(u.origin==="https://assets.tarkov.dev" && r.request().resourceType()==="image") {
      imageRequests++; if(mode==="idle-images"){fixtureResponses++;return r.fulfill({body:fixtureImage,contentType:"image/png"});} return r.abort();
    }
    if(u.origin!==origin)return r.abort();
    const f=resolve(dist,"."+(u.pathname==="/"?"/index.html":u.pathname)), rel=relative(dist,f);
    if(isAbsolute(rel)||rel.startsWith(".."+sep)||!existsSync(f))return r.fulfill({status:404});return r.fulfill({path:f});});
   await ctx.exposeFunction("fixtureSvg",k=>{assert(maps[k],"Unexpected map "+k);return maps[k];});
   await ctx.addInitScript({content:"("+mock+")("+JSON.stringify({taskId:task.id,objectiveId:task.objectives[0].id,memory:false,gameTest:false,reduced:false})+");"});
   await ctx.addInitScript(addProbe,witnesses);
   await page.goto(origin);
   const ready=async k=>{try{await page.waitForFunction(v=>window.activeMap?.mapKey===v && !!document.querySelector(".eft-svg-overlay path"),k);} catch(e){console.error("Map",k,await page.locator("body").innerText().then(s=>s.slice(0,1200)),await page.evaluate(()=>({active:window.activeMap?.mapKey,count:document.querySelectorAll(".eft-svg-overlay path").length})));throw e;}};
   await ready("customs");await page.getByLabel("Выбор локации").selectOption("streets-of-tarkov");await ready("streets-of-tarkov");
   const run={mode,version:browser.version(),samples:[]};result.scenarioRuns.push(run);
   async function sample(stage,cycle){
    await page.waitForTimeout(1250);await page.evaluate(()=>window.framesDone(8));await cdp.send("HeapProfiler.collectGarbage");
    const heap=await cdp.send("Runtime.getHeapUsage"),dom=await cdp.send("Memory.getDOMCounters");
    const probe=await page.evaluate(()=>window.probeMemory());
    const row={stage,cycle,heapMiB:mb(heap.usedSize),dom,...probe,imageRequests,fixtureResponses,liveWorkers:page.workers().length,...await workingSet(control)};
    run.samples.push(row);console.log(JSON.stringify({mode,stage,cycle,heapMiB:row.heapMiB,pwsMiB:row.privateWorkingSetMiB,dom:dom.nodes,liveIndices:row.indexLive,images:row.images,workers:row.liveWorkers}));
   }
   await sample("baseline",0);
   for(let cycle=1;cycle<=20;cycle++){
    if(mode==="neutral"){await page.getByRole("button",{name:"История рейдов",exact:true}).click();await page.getByRole("heading",{name:"История рейдов"}).waitFor();}
    else{
     await page.locator('.nav-tab[title^="Сборка"]').click();const cards=page.locator(".weapon-card");await cards.first().waitFor();
     if(mode==="solve"){
      await cards.first().click();await page.getByTestId("autobuild-balanced").click();await page.locator("[data-build-status]").first().waitFor();
      await page.waitForFunction(n=>window.probeMemory().workers.returned===n,cycle);
     }
    }
    // Fixture otherwise retains the last Leaflet map, not a production retention.
    await page.evaluate(()=>{delete window.map;window.savedSettings.length=0;});
    if(cycle===1||cycle===20)await sample("away",cycle);
    await page.locator('.nav-tab[title="Карта"]').click();await ready("streets-of-tarkov");
    if(cycle===1||cycle===20){
     await sample("returned",cycle);const s=run.samples.at(-1);assert.equal(s.liveWorkers,0,"worker still alive after returning");
     assert.equal(s.workers.dispatched,mode==="solve"?cycle:0);assert.equal(s.svgPaths,run.samples[0].svgPaths);
    }
   }
   if(mode==="idle-images")assert(run.samples.some(s=>s.stage==="away" && s.completeImages>0 && s.fixtureResponses>0),"missing decoded fixture images, cannot compare");
   assert.deepEqual(errors,[]);await cdp.detach();await control.detach();
  }finally{await ctx.close();}
 }
 const baseline=result.scenarioRuns[0];
 for(const run of result.scenarioRuns)for(const row of run.samples.filter(r=>r.stage==="returned")){
  const b=run.samples[0], nb=baseline.samples[0], n=baseline.samples.find(r=>r.stage==="returned"&&r.cycle===row.cycle);
  row.versusNeutral={heapMiB:+(row.heapMiB-b.heapMiB-(n.heapMiB-nb.heapMiB)).toFixed(2),
   privateWorkingSetMiB:[row,b,n,nb].every(r=>r.privateWorkingSetMiB!==null)?+(row.privateWorkingSetMiB-b.privateWorkingSetMiB-(n.privateWorkingSetMiB-nb.privateWorkingSetMiB)).toFixed(2):null};
 }
 if(report)writeFileSync(resolve(report),JSON.stringify(result,null,2));
 console.log(JSON.stringify(result));
} finally {
 // Only the fresh, private directory we created; never operate on the scratch parent.
 assert(dirname(own)===scratch && basename(own).startsWith("chrome-search-"));
 rmSync(own,{recursive:true,force:true,maxRetries:4,retryDelay:200});
}
