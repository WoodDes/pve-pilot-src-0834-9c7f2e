import { describe, expect, it } from "vitest";
import { sniperSites } from "../sniperSites";
import { bossHabitats, habitatCategory } from "../bossHabitats";
import type { BossSpawn } from "../../types/models";

const role=(id:string,chance:number):BossSpawn=>({boss:{id,name:id},spawnChance:chance,spawnLocations:[]});
describe("реестр ролей карты",()=>{
  it("содержит проверенные одиночные точки вне сырых списков спавна",()=>{
    expect(sniperSites("woods")).toEqual([["ZoneHighRocks","Снайперская скала · у Горного тайника",-140.8,-206.84]]);
    expect(sniperSites("shoreline").map(s=>s[0])).toEqual(["ZoneBunkeSniper","ZonePowerStationSniper"]);
    expect(sniperSites("lighthouse")[0][0]).toBe("Zone_SniperPeak");
    for(const key of ["ground-zero","ground-zero-21+","Sandbox","sandbox_high","unknown","__proto__","constructor"]) expect(sniperSites(key)).toEqual([]);
    expect(sniperSites("bigmap")).toBe(sniperSites("customs"));
    expect(sniperSites("TarkovStreets")).toBe(sniperSites("streets-of-tarkov"));
  });
  it("роль, отсутствие/доля карты и уровень хранятся раздельно",()=>{
    const tag=role("bossTagilla",0.42),guard=role("Sentry",1), rogue=role("exUsecFree",0.23);
    for(const m of ["factory","night-factory","factory4_day","factory4_night"]) {
      const hits=bossHabitats(m,[tag]).markers;expect(hits).toHaveLength(1);expect(hits[0].bosses[0].spawnChance).toBe(0.42);
    }
    const gate=bossHabitats("shoreline",[guard]).markers[0];expect(gate.id).toBe("terminal-gate");
    expect(habitatCategory(gate.bosses[0])).toBe("sniper");
    expect(habitatCategory(role("sectantPriest",0.17))).toBe("cultist");
    expect(bossHabitats("shoreline",[]).markers).toEqual([]);
    expect(bossHabitats("lighthouse",[rogue]).markers).toEqual([]);
    const rocks={...rogue,spawnLocations:[{name:"Zone_Rocks",chance:1}]};expect(bossHabitats("lighthouse",[rocks]).markers.map(m=>[m.id,m.bosses[0].spawnChance])).toEqual([["rocks",0.23]]);
  });
});
