import { describe,it,expect,vi } from "vitest";
const rawShards=import.meta.glob<string>("../../../src-tauri/crates/pilot-core/stash-seed/*.json",{query:"?raw",import:"default",eager:true});
import sprite from "../../assets/tactical-icons.svg?raw";
import {glyph,glyphColor,layerGlyph} from "../tacticalGlyph";
import {clusterStashes,validateShard,type StashShard} from "../stashData";
import {safeExternalUrl} from "../externalUrl";
import {openExternalUrl} from "../tauriBridge";
import {blockedBranches} from "../../data/questForks";
import {computeQuestStatuses} from "../questEngine";
import {planFork} from "../questForkGuard";
import {bossHabitats} from "../bossHabitats";
import type {CatalogTask,QuestProgress,TarkovCatalog} from "../../types/models";
import seed from "../../data/seed_catalog_ru.json?raw";
describe("v0.8.1.2",()=>{
 it("twelve matching, independent symbols and pigments; both spawns differ even in monochrome",()=>{
 const paths=(id:string)=>sprite.match(new RegExp('<symbol id="icon-'+id+'" viewBox="0 0 24 24">([\\s\\S]*?)</symbol>'))?.[1];expect(sprite.match(/<symbol /g)?.length).toBe(12);
 for(const k of Object.keys(glyphColor) as (keyof typeof glyphColor)[]) {expect(paths(k)).toContain("currentColor");expect(glyph(k)).toContain('href="#icon-'+k+'"');}
 expect(layerGlyph("spawnsPmc")).toBe("spawn-pmc");expect(layerGlyph("spawnsScav")).toBe("spawn-scav");expect(paths("spawn-scav")).not.toEqual(paths("spawn-pmc"));expect(glyphColor["spawn-pmc"]).toBe("#8CD4A4");expect(glyphColor["spawn-scav"]).toBe("#9FB0BA");
 });
 it("17 individual seed shards, 319 originals; grid preserves members and separates floors",()=>{
 const shards=Object.entries(rawShards).map(([f,raw])=>validateShard(JSON.parse(raw),f.split("/").at(-1)!.split(".")[0]));
 expect(shards.length).toBe(17);expect(shards.map(r=>r.positions.length).filter(Boolean).sort((a,b)=>a-b)).toEqual([24,32,46,63,65,89]);
 const m=shards.find(s=>s.positions.length===89)!;const floor=(p:{y:number})=>p.y<0?"lower":"upper";const cs=clusterStashes(m.positions,64,p=>({x:p.x,y:p.z}),floor);
 expect(cs.length).toBeLessThan(89);expect(new Set(cs.flat().map(r=>r.id)).size).toBe(89);expect(cs.every(c=>new Set(c.map(r=>floor(r.position))).size===1)).toBe(true);
 expect(()=>validateShard({...m,mapId:"x"},"real")).toThrow();expect(()=>validateShard({...m,positions:[m.positions[0],m.positions[0]]},m.mapId)).toThrow();
 expect(()=>validateShard({...m,positions:[{...m.positions[0],position:{x:NaN,y:0,z:0}}]} as StashShard,m.mapId)).toThrow();
 });
 it("exact zonal offline rules in Chalet and Rocks, without guessed patrols",()=>{ const m=(JSON.parse(seed) as TarkovCatalog).maps.find(m=>m.normalizedName==="lighthouse")!;const h=bossHabitats("lighthouse",m.bosses);
 const rules=h.displayed.filter(b=>b.boss.id==="exUsecFree");expect(rules.map(b=>b.spawnChance)).toEqual([1,.9,.5,.5,.7]);expect(h.markers.find(m=>m.id==="rocks")?.bosses[0].spawnChance).toBe(.7);expect(h.markers.map(r=>r.id)).not.toContain("treatment-rogues");});
 it("one branch blocks availability and new manual activation; recorded completion kept",()=>{
 const id="597a160786f77477531d39d2";const p:QuestProgress={activeQuestIds:[],completedQuestIds:[],completedObjectiveIds:[],lockedOverrideIds:[],playerLevel:70,lastPveProfileId:null,forkChoices:{chemical4:"skier"}};
 const t={id,taskRequirements:[]} as unknown as CatalogTask;expect(blockedBranches(p.forkChoices).has(id)).toBe(true);expect(computeQuestStatuses([t],p).get(id)).toBe("locked");
 expect(()=>planFork(p,{...p,activeQuestIds:[id]},[t])).toThrow();expect(computeQuestStatuses([t],{...p,completedQuestIds:[id]}).get(id)).toBe("completed");
 });
 it("all external adapters reject unsupported or relative wiki links before opening",async()=>{const open=vi.fn();vi.stubGlobal("window",{open});try {
 expect(safeExternalUrl("HTTPS://example.org/wiki")).toBe("https://example.org/wiki");await openExternalUrl(" https://example.org/wiki ");expect(open).toHaveBeenCalledOnce();
 for(const value of ["http://example.org/","/wiki",""])await expect(openExternalUrl(value)).rejects.toThrow("HTTPS");
 expect(open).toHaveBeenCalledOnce();}finally{vi.unstubAllGlobals()}});
});
