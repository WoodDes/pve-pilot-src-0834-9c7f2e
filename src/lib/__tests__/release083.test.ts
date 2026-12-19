import {describe, expect, it} from "vitest";
import {clusterQuestPins, placeLabel, intersect} from "../mapLayout";
import {layerGroups, setLayerGroup} from "../../components/LayerPanel";
import type {MapLayerVisibility,RaidRecord,TarkovCatalog,WeaponCatalog,WeaponMod} from "../../types/models";
import {exitCode, isExitQuery, searchAlias} from "../aliases";
import {plural} from "../plural";
import {eveningRecap} from "../raidRecap";
import {buildCompare} from "../buildCompare";
import {gameCategoryMembers,gameInventorySizes,gunsmithQuests} from "../../data/gunsmithQuests";
import seed from "../../data/seed_weapons_ru.json";
import tasks from "../../data/seed_catalog_ru.json";
import {solveGunsmith} from "../gunsmithSolver";
import {buildFromPreset,computeWeaponStats,indexWeaponCatalog} from "../weaponBuilder";

describe("v0.8.3 local release",()=>{
 it("single layer hierarchy covers exactly 17 keys, without overwriting the other preset",()=>{
   const keys=layerGroups.flatMap(([,rows])=>rows.map(([key])=>key));expect(layerGroups).toHaveLength(5);expect(new Set(keys).size).toBe(17);
   const pmc=Object.fromEntries(keys.map(k=>[k,true])) as unknown as MapLayerVisibility, scav={...pmc,quests:false};
   const next=setLayerGroup(pmc,["extractsPmc","extractsShared","transits","extractsScav"],false);
   expect(next.extractsScav).toBe(false);expect(next.quests).toBe(true);expect(pmc.extractsScav).toBe(true);expect(scav.quests).toBe(false);
   expect(setLayerGroup({...pmc,cultists:undefined,sniperPosts:undefined},["spawnsBossSniper"],false).cultists).toBe(true);
 });
 it("positioning flips away from each viewport edge and avoids true label intersections",()=>{
   const box=(x:number,y:number,size=10)=>({left:x,top:y,right:x+size,bottom:y+size});
   const view=box(0,0,200);
   expect(placeLabel(box(3,95),50,12,view,[])?.[0]).toBe("right");
   expect(placeLabel(box(185,95),50,12,view,[])?.[0]).toBe("left");
   const x=box(95,2), y=box(95,186), blocked=[{left:0,top:0,right:91,bottom:12},{left:109,top:0,right:200,bottom:12}];
   const btm=[{left:0,top:185,right:91,bottom:200},{left:109,top:185,right:200,bottom:200}];
   expect(placeLabel(x,50,12,view,blocked)?.[0]).toBe("below");
   expect(placeLabel(y,50,12,view,btm)?.[0]).toBe("above");
   const first=placeLabel(box(35,55),65,14,view,[])!;
   const second=placeLabel(box(60,50),65,14,view,[first[1]]);
   expect(second).toBeTruthy();expect(intersect(first[1],second![1],0)).toBe(false);
 });
 it("quest clusters do not mix floors or include the selected target",()=>{
   const rows=[{x:27,y:0,floor:"2nd",selected:false},{x:32,y:0,floor:"2nd",selected:false},{x:29,y:0,floor:"base",selected:false},{x:32,y:0,floor:"2nd",selected:true},{x:60,y:0,floor:"2nd",selected:false}];
   const result=clusterQuestPins(rows,r=>r);expect(result.map(g=>g.length)).toEqual([2,1,1,1]);expect(result.flat()).toEqual(rows);
 });
 it("plurals, game slang, displaced keyboards/search code normalization",()=>{
   expect([1,2,5,11,14,21,-22,1.5].map(n=>plural(n,["рейд","рейда","рейдов"]))).toEqual(["рейд","рейда","рейдов","рейдов","рейдов","рейд","рейда","рейда"]);
   expect(searchAlias(" ЛАБА ")).toBe("лаборатория");expect(searchAlias("__proto__")).toBe("__proto__");
   expect(exitCode("ЗБ–1013")).toBe("zb1013");expect(isExitQuery("zb-1011")).toBe(true);expect(isExitQuery("квест")).toBe(false);
 });
 it("retains only recorded facts in evening totals",()=>{
   const local=new Date(2026,11,18,20);const row=(date:Date,id:string):RaidRecord=>({id,mapKey:"customs",outcome:"unknown",startedAt:date.toISOString(),endedAt:"",side:"unknown",durationSecs:150,questsStarted:["p"],questsCompleted:["q"],questsFailed:[]});
   expect(eveningRecap([row(local,"a"),row(local,"b"),row(new Date(2026,11,17,22),"c")],local)).toEqual({raids:2,seconds:300,maps:1,completedQuests:1});
 });
 it("comparing doesn't invent a price where availability or data is unknown",()=>{
   const catalog=seed as unknown as WeaponCatalog, index=indexWeaponCatalog(catalog), w=catalog.weapons[0],p=catalog.presets.find(p=>p.baseWeaponId===w.id)!;
   const a=computeWeaponStats(index,w.id,buildFromPreset(index,w.id,p.id),null);
   const rows=buildCompare({...a,missingPriceCount:1},a);expect(rows[0].a).toBeNull();expect(rows[2].a).toBe(rows[2].b);
 });
 it("solves a fixture with two independent simultaneous game inventory requirements",()=>{
   const original=(seed as unknown as WeaponCatalog), w0=original.weapons[0], m0=original.mods[0];
   const item=(id:string):WeaponMod=>({...m0,id,slots:[],conflictingItemIds:[],conflictingSlotIds:[],allPrices:[],fleaPrice:null,bestPrice:{sourceType:"trader",priceRub:10,traderName:"Game",traderLevel:1}});
   const slot=(id:string,allowedId:string)=>({id,nameId:id,name:id,required:false,allowedItemIds:[allowedId]});
   const w={...w0,id:"game",slots:[slot("a","x"),slot("b","y")],allPrices:[],fleaPrice:null,bestPrice:{sourceType:"trader",priceRub:100,traderName:"Game",traderLevel:1}};
   const index=indexWeaponCatalog({...original,weapons:[w],mods:[item("x"),item("y")],presets:[]});
   const r=solveGunsmith(index,{objective:{base:"game",id:"o",items:["x","y"],groups:[],attrs:{}},categories:{},sizes:{}},{playerLevel:1,traderLevels:{Game:1}});
   expect(r.status).toBe("available");expect(r.slots).toEqual({a:"x",b:"y"});expect(r.price).toBe(120);
   const u=solveGunsmith(index,{objective:{base:"game",id:"o",items:["x","y"],groups:[],attrs:{width:{value:3,compareMethod:"<="}}},categories:{},sizes:{}},null);
   expect(u.status).toBe("unknown");expect(u.manual).toContain("Нет точного размера в ячейках");
 });
 it("all 25 stable quest IDs and 26 objectives resolve against real bundled data; budgets are bounded",()=>{
   const index=indexWeaponCatalog(seed as unknown as WeaponCatalog),ids=new Set((tasks as unknown as TarkovCatalog).tasks.map(t=>t.id));
   expect(gunsmithQuests.map(q=>q.part)).toEqual(Array.from({length:25},(_,i)=>i+1));
   expect(gunsmithQuests.map(q=>q.legacyKappaRequired)).toEqual([...Array(22).fill(true),false,false,false]);expect(gunsmithQuests.every(q=>!q.kappaRequired)).toBe(true);expect(gunsmithQuests.at(-1)?.id).toBe("64f83bd983cfca080a362c82");
   expect(gunsmithQuests.flatMap(q=>q.objectives)).toHaveLength(26);
   const counts:Record<string,number>={};
   for(const q of gunsmithQuests){expect(ids.has(q.id)).toBe(true);for(const objective of q.objectives){
     const result=solveGunsmith(index,{objective,categories:gameCategoryMembers,sizes:gameInventorySizes},{playerLevel:40,defaultTraderLevel:4,allowQuestLocked:false});
     expect(result.checked).toBeLessThanOrEqual(9000); counts[result.status]=(counts[result.status]??0)+1;
   }}
   console.info("v0.8.3 game objective outcomes (bundled catalog, level 40/LL4):",counts);
   expect(Object.values(counts).reduce((a,b)=>a+b,0)).toBe(26);
 },20000);
});
