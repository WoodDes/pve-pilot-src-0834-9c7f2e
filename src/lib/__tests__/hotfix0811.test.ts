import { describe, it, expect, afterEach, vi } from "vitest";
import { getWeaponBuilds, saveWeaponBuilds, saveCultistState, DEFAULT_CULTIST_STATE, saveQuestProgress, readQuestProgress, importQuestProgress, createProgressSnapshot, restoreProgressSnapshot,
  listProgressSnapshots, saveQuestPinOverrides, saveUserMarkers, saveCustomMaps, getBootstrapState } from "../tauriBridge";
import { planFork } from "../questForkGuard";
import type { QuestProgress } from "../../types/models";

const base: QuestProgress = { playerLevel: 3, activeQuestIds: [], completedQuestIds: [], lockedOverrideIds: [],
  completedObjectiveIds: [], lastPveProfileId:"A" };
const prefix = "tarkov_pve_pilot_";
function setup(locks = true) {
  const data = new Map([[prefix+"progress",JSON.stringify(base)]]);
  const storage = { getItem: vi.fn((key: string) => data.get(key) ?? null),
    setItem: vi.fn((key: string, value: string) => { data.set(key,value); }),
    removeItem: vi.fn((key: string) => { data.delete(key); }) };
  vi.stubGlobal("localStorage", storage);
  let tail = Promise.resolve();
  const request = vi.fn((_k: string, fn: () => unknown) => {
    const job = tail.then(fn); tail = job.then(()=>{},()=>{}); return job;
  });
  vi.stubGlobal("window",{navigator: locks ? {locks:{request}} : {}});
  return {data,storage,request};
}
afterEach(()=>vi.unstubAllGlobals());
describe("v0.8.1.1: данные пользователя", () => {
  it.each([false,true])("независимые дельты вкладок с общей базой (%s)", async reverse => {
    setup(); const edits = [{...base,playerLevel:9,activeQuestIds:["q"]}, {...base,completedObjectiveIds:["o"],lockedOverrideIds:["lock"]}];
    if(reverse) edits.reverse();
    await Promise.all(edits.map(next=>saveQuestProgress(base,next)));
    expect(await readQuestProgress()).toMatchObject({playerLevel:9,activeQuestIds:["q"],completedObjectiveIds:["o"],lockedOverrideIds:["lock"]});
  });
  it("блокирует stale legacy и переход владельца обычной записью",async()=>{
    const {data}=setup(); const peer={...base,lastPveProfileId:"B"};
    await importQuestProgress(JSON.stringify(peer)); const raw=data.get(prefix+"progress");
    await expect(saveQuestProgress(base,{...base,playerLevel:8})).rejects.toThrow(/профил/i);
    await expect(saveQuestProgress(peer,base)).rejects.toThrow(/профил/i);
    expect(data.get(prefix+"progress")).toBe(raw);
  });
  it("все изменения журнала, снимок и import/restore без Web Locks безопасно отказывают",async()=>{
    const {storage}=setup(false);
    for(const run of [()=>saveQuestProgress(base,{...base,playerLevel:5}),()=>createProgressSnapshot(),()=>importQuestProgress(JSON.stringify(base)),()=>restoreProgressSnapshot("x",true)])
      await expect(run()).rejects.toThrow(/HTTPS|localhost/i);
    expect(storage.setItem).not.toHaveBeenCalled();
  });
  it("снимок берётся после захвата lock; ошибка чтения не разрешает замену",async()=>{
    const {data,request,storage}=setup();
    request.mockImplementationOnce(async (_,fn)=>{data.set(prefix+"progress",JSON.stringify({...base,playerLevel:19}));return fn();});
    await importQuestProgress(JSON.stringify({...base,playerLevel:22}));
    const snap=(await listProgressSnapshots())[0];expect(snap.playerLevel).toBe(19);
    await restoreProgressSnapshot(snap.id,true);
    expect((await readQuestProgress()).playerLevel).toBe(19);
    expect((await listProgressSnapshots())[0].playerLevel).toBe(22);
    storage.getItem.mockImplementation(()=>{throw Error("I/O");});
    await expect(importQuestProgress(JSON.stringify(base))).rejects.toThrow();
  });
  it("отвергает нечитаемую карту выбора во входном JSON до изменения журнала",async()=>{
    const {data}=setup(), raw=data.get(prefix+"progress");
    const bad = {...base,forkChoices:{" ": "branch"}};
    await expect(importQuestProgress(JSON.stringify(bad))).rejects.toThrow();
    expect(data.get(prefix+"progress")).toBe(raw);expect(await listProgressSnapshots()).toHaveLength(0);
  });
  it("при ошибке публикации отменяет лишний снимок, не вытесняя старые",async()=>{
    const {data,storage}=setup();
    for(let i=0;i<10;i++) await createProgressSnapshot(String(i));
    const progress=data.get(prefix+"progress"), history=data.get(prefix+"progress_snapshots");
    const setter=storage.setItem.getMockImplementation()!;
    storage.setItem.mockImplementation((k,v)=>{ if(k===prefix+"progress") throw Error("нет места"); setter(k,v); });
    await expect(importQuestProgress(JSON.stringify({...base,playerLevel:8}))).rejects.toThrow("нет места");
    expect(data.get(prefix+"progress")).toBe(progress); expect(data.get(prefix+"progress_snapshots")).toBe(history);
  });
  it("явное восстановление после повреждения сохраняет исходный текст; отказ архива не уничтожает его",async()=>{
    const {data,storage}=setup(), key=prefix+"progress";
    const old="{ плохой JSON";
    const snap=await createProgressSnapshot();
    data.set(key,old); await expect(saveQuestProgress(base,{...base,playerLevel:4})).rejects.toThrow();
    const setter=storage.setItem.getMockImplementation()!;
    storage.setItem.mockImplementationOnce(()=>{throw Error("нет места для копии");});
    await expect(importQuestProgress(JSON.stringify(base))).rejects.toThrow("нет места"); expect(data.get(key)).toBe(old);
    storage.setItem.mockImplementation(setter);
    await restoreProgressSnapshot(snap.id,true); expect(await readQuestProgress()).toEqual(base);
    expect([...data].filter(([k,v])=>k.startsWith(prefix+"progress_recovery_") && v===old)).toHaveLength(1);
    data.set(key,"null"); await importQuestProgress(JSON.stringify(base));
    expect([...data].filter(([k,v])=>k.startsWith(prefix+"progress_recovery_") && v==="null")).toHaveLength(1);
  });
  it("ошибки старой формы/чтения/записи меток показываются отдельно, чистая калибровка остаётся доступна",async()=>{
    const {data,storage}=setup();data.set(prefix+"markers","[{}]");
    expect((await getBootstrapState()).mapDataErrors.markers).toContain("Пользовательские метки");
    await expect(saveUserMarkers([])).rejects.toThrow(); expect(data.get(prefix+"markers")).toBe("[{}]");
    await saveCustomMaps([]); expect(data.get(prefix+"custom_maps")).toBe("[]");
    storage.getItem.mockImplementationOnce(()=>{throw Error("I/O");}); await expect(saveQuestPinOverrides({})).rejects.toThrow("I/O");
    storage.setItem.mockImplementationOnce(()=>{throw Error("quota");}); await expect(saveCustomMaps([])).rejects.toThrow("quota");
  });
  it("не стирает повреждённые пользовательские коллекции или соседние данные", async()=>{
    const {data}=setup();for (const key of ["markers","overrides","custom_maps"]) data.set(prefix+key,"{bad");
    const boot=await getBootstrapState();expect(boot.userMarkers).toEqual([]);
    for(const call of [()=>saveQuestPinOverrides({}),()=>saveUserMarkers([]),()=>saveCustomMaps([])]) await expect(call()).rejects.toThrow();
    for (const key of ["markers","overrides","custom_maps"]) expect(data.get(prefix+key)).toBe("{bad");
  });
});
describe("проверенные развилки PvE",()=>{
  it.each([["596a0e1686f7741ddf17dbee","596a101f86f7741ddb481582"],
    ["669fa38fad7f1eac2607ed46","669fa3910c828825de06d69f"]])("две стороны %s / %s", (a,b)=>{
    for(const [yes,no] of [[a,b],[b,a]]) {
      const next={...base,completedQuestIds:[yes]};
      const decision=planFork(base,next,[]);
      expect(decision.warnings).toHaveLength(1);
      expect(decision.progress).not.toEqual(next);
      expect(()=>planFork(decision.progress,{...decision.progress,completedQuestIds:[yes,no]},[])).toThrow();
      expect(()=>planFork(base,{...base,completedQuestIds:[yes,no]},[])).toThrow();
    }
  });
  it("независимые задания не создают развилку",()=>expect(planFork(base,{...base,completedQuestIds:["solo"]},[]).warnings).toEqual([]));
});

describe("Подтверждение записи", () => {
  it.each(["{", "null", "42", ""])("не заменяет повреждённые коллекции %s", async raw => {
    const {data,storage} = setup();
    for (const key of ["weapon_builds", "cultist_state"]) data.set(prefix+key,raw);
    const boot = await getBootstrapState();
    expect(boot.mapDataErrors.weapon_builds).toBeTruthy();
    expect(boot.mapDataErrors.cultist_state).toBeTruthy();
    await expect(getWeaponBuilds()).rejects.toThrow();
    await expect(saveWeaponBuilds([])).rejects.toThrow();
    await expect(saveCultistState(DEFAULT_CULTIST_STATE)).rejects.toThrow();
    expect(storage.setItem).not.toHaveBeenCalled();
    for (const key of ["weapon_builds", "cultist_state"]) expect(data.get(prefix+key)).toBe(raw);
  });
  it.each(["[]", '{"other":true}'])("отклоняет неверный формат Круга %s", async raw => {
    const {data} = setup();
    data.set(prefix+"cultist_state",raw);
    await expect(saveCultistState(DEFAULT_CULTIST_STATE)).rejects.toThrow();
    expect(data.get(prefix+"cultist_state")).toBe(raw);
  });
  it("сливает независимую правку после выбора и отклоняет устаревший повтор", async () => {
    setup();
    const next = {...base, forkChoices:{chemical4:"skier"}, completedQuestIds:["chosen"]};
    await saveQuestProgress(base,next);
    await saveQuestProgress(base,{...base,completedObjectiveIds:["peer"]});
    await expect(saveQuestProgress(base,next)).rejects.toThrow("изменился");
    expect(await readQuestProgress()).toEqual({...next,completedObjectiveIds:["peer"]});
    expect(await listProgressSnapshots()).toHaveLength(1);
  });
  it("проверяет чтение перед записью и возвращает ошибку квоты", async () => {
    const {storage} = setup();
    await saveWeaponBuilds([]);
    await saveCultistState(DEFAULT_CULTIST_STATE);
    storage.setItem.mockImplementation(() => { throw Error("QuotaExceededError"); });
    await expect(saveWeaponBuilds([])).rejects.toThrow("QuotaExceededError");
    await expect(saveCultistState(DEFAULT_CULTIST_STATE)).rejects.toThrow("QuotaExceededError");
    storage.getItem.mockImplementation(() => { throw Error("I/O"); });
    await expect(saveWeaponBuilds([])).rejects.toThrow("I/O");
    await expect(saveCultistState(DEFAULT_CULTIST_STATE)).rejects.toThrow("I/O");
  });
  it.each([{playerLevel:8}, {activeQuestIds:["a"]}, {completedObjectiveIds:["b"]},
    {lockedOverrideIds:["c"]}, {completedQuestIds:["d"]}])("устаревший выбор при %j", async delta => {
    setup();
    const peer = {...base,...delta};
    await saveQuestProgress(base,peer);
    const choice = {...base, forkChoices:{chemical4:"skier"}, completedQuestIds:["chosen"]};
    await expect(saveQuestProgress(base,choice)).rejects.toThrow("изменился");
    expect(await readQuestProgress()).toEqual(peer);
    expect(await listProgressSnapshots()).toHaveLength(0);
  });
});
