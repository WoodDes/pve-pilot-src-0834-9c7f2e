import { describe,it,expect } from "vitest";
import { liveIndex } from "./harness";
import { gameCategoryMembers,gameInventorySizes,gunsmithQuests } from "../../src/data/gunsmithQuests";
import type { WeaponMod, WeaponSlotDef } from "../../src/types/models";
import type { GameBuildObjective, GameBuildResult } from "../../src/lib/gunsmithSolver";
import { solveGunsmith } from "../../src/lib/gunsmithSolver";

// Check the final graph directly against fixture records, independently of
// the production traversal, conflict index, stats and constraint evaluator.
function audit(objective: GameBuildObjective, result: GameBuildResult) {
  const index = liveIndex(), base = index.weaponsById.get(objective.base)!;
  const parts = new Map<string,WeaponMod>();
  let capacity: number | undefined;
  function walk(defs: WeaponSlotDef[], prefix = "") {
    for (const slot of defs) {
      const path = prefix + slot.id, id = result.slots[path];
      if (!id) {
        expect(slot.required, path).toBe(false);
        continue;
      }
      expect(slot.allowedItemIds).toContain(id);
      const part = index.modsById.get(id)!;
      expect(part).toBeDefined();
      parts.set(path,part);
      if (slot.nameId === "mod_magazine") capacity = part.capacity ?? undefined;
      walk(part.slots,path + "/");
    }
  }
  walk(base.slots);
  expect(parts.size).toBe(Object.keys(result.slots).length);
  for (const [a,part] of parts) for (const [b,other] of parts) {
    if (a === b || a.startsWith(b+"/") || b.startsWith(a+"/")) continue;
    if (part.conflictingItemIds.includes(other.id) || part.conflictingSlotIds.includes(b.split("/").pop()!))
      throw Error("Conflict " + a + " / " + b);
  }
  const mods = [...parts.values()], ids = mods.map(m => m.id);
  for (const item of objective.items) expect(ids).toContain(item);
  for (const group of objective.groups) expect(gameCategoryMembers[group].some(id => ids.includes(id))).toBe(true);
  const factor = 1 + mods.reduce((n,m) => n + m.recoilModifier,0)/100;
  const range = Math.max(base.sightingRange,...mods.map(m => m.sightingRange));
  const values: Record<string,number|undefined> = {
    effectiveDistance: range || undefined,
    magazineCapacity: capacity,
    ergonomics: Math.round(10 * (base.ergonomics + mods.reduce((n,m) => n + m.ergonomicsModifier,0)))/10,
    recoil: Math.round(base.recoilVertical*factor) + Math.round(base.recoilHorizontal*factor),
    weight: [base,...mods].every(m => m.weight > 0)
      ? Math.round(1000 * mods.reduce((n,m) => n + m.weight,base.weight))/1000 : undefined,
  };
  for (const [name,rule] of Object.entries(objective.attrs)) {
    if (rule.value === 0 && rule.compareMethod === ">=") continue;
    if (name === "durability") {
      expect(result.manual).toContain("Проверьте прочность экземпляра в игре");
      continue;
    }
    if (name === "width" || name === "height") {
      expect(result.status).toBe("unknown");
      expect(result.manual).toContain("Нет точного размера в ячейках");
      continue;
    }
    const value = values[name];
    expect(Number.isFinite(value), objective.id+" "+name).toBe(true);
    if (rule.compareMethod === ">=") expect(value!).toBeGreaterThanOrEqual(rule.value);
    else {
      expect(rule.compareMethod).toBe("<=");
      expect(value!).toBeLessThanOrEqual(rule.value);
    }
  }
  return range;
}

describe("Gunsmith, December full game catalog snapshot",()=>{
 it("tests each of the 26 real virtual objectives without silently marking unknown constraints as passed",()=>{
  const index=liveIndex(), tally:Record<string,number>={};
  const profile={playerLevel:40,defaultTraderLevel:4,allowQuestLocked:false};
  const early={playerLevel:1,defaultTraderLevel:1,allowQuestLocked:false};
  const earlyTally:Record<string,number>={};
  for(const q of gunsmithQuests)for(const objective of q.objectives){
    expect(index.weaponsById.has(objective.base)).toBe(true);
    const r=solveGunsmith(index,{objective,categories:gameCategoryMembers,sizes:gameInventorySizes},profile);
    const earlyResult=solveGunsmith(index,{objective,categories:gameCategoryMembers,sizes:gameInventorySizes},early);
    earlyTally[earlyResult.status]=(earlyTally[earlyResult.status]??0)+1;
    expect(r.checked).toBeLessThanOrEqual(9000);
    const uncertain = [1,2,8,10,17,25].includes(q.part);
    expect(r.status,objective.id).toBe(uncertain ? "unknown" : "available");
    expect(r.price).toBeGreaterThan(0);
    const range = audit(objective,r);
    if (q.part === 14) {
      expect(range).toBeGreaterThanOrEqual(300);
      console.info("HK sighting range",range,"price",r.price);
    }
    if(earlyResult.price !== null) audit(objective,earlyResult);
    if(earlyResult.status==="available")expect(earlyResult.price).toBeGreaterThan(0);
    if(earlyResult.checked===0&&r.checked>0)expect(earlyResult.status).toBe("unknown");
    console.info("Gunsmith part",q.part,r.status,r.checked,r.bounded,r.manual.join("; "));
    tally[r.status]=(tally[r.status]??0)+1;
  }
  expect(Object.values(tally).reduce((a,b)=>a+b,0)).toBe(26);
  console.info("Full fixture outcomes",tally,"early profile",earlyTally);
  expect(Object.values(earlyTally).reduce((a,b)=>a+b,0)).toBe(26);
 }, 60000);
});
