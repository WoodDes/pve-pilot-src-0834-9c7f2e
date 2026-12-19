import { expect, it } from "vitest";
import { eligibleSpawns, spawnCells } from "../spawnGrid";
import { formatSpawnLabel } from "../spawnLabels";
import type { InteractiveMapViewConfig, MapSpawn, Vec3 } from "../../types/models";

const config: InteractiveMapViewConfig = { key: "test", projection: "interactive", bounds: [[0,0],[50,50]], minZoom: 0, maxZoom: 6,
  layers: [{ name: "Roof", extents: [{ height: [8,20] }] }] };
const project = (p: Vec3) => ({x:p.x,y:p.z});
const row = (x: number,y: number,z: number,s: string,c:string): MapSpawn => ({position:{x,y,z},sides:[s],categories:[c]});

it("grid preserves each original record once; no cross-role or cross-floor merges", () => {
  const a=row(4,1,4,"all","player"), b=row(5,1,4,"pmc","player"),roof=row(4,10,4,"pmc","player");
  const bot=row(5,1,4,"scav","botpmc"),onlyBoss=row(3,1,4,"scav","boss"),same=row(4,1,4,"pmc","player");
  const rows=[a,b,roof,bot,onlyBoss,same,{categories:[],sides:[]}];
  const pmc=eligibleSpawns(rows,"pmc",config,null),scav=eligibleSpawns(rows,"scav",config,null);
  const groups=spawnCells(pmc.points,1,6,project,pmc.floorOf);
  expect(groups.map(g=>g.map(p=>p.source))).toEqual([[a,b,same]]);
  expect(groups.flat().length).toBe(pmc.points.length);
  expect(scav.points.map(r=>r.source)).toEqual([bot]);
  expect(formatSpawnLabel(scav.points[0].source).title).toContain("ЧВК-бота");
  expect(eligibleSpawns(rows,"pmc",config,"Roof").points.map(p=>p.source)).toEqual([roof]);
  expect(eligibleSpawns(rows,"scav",config,"Roof").points).toHaveLength(0);
  const detail=spawnCells(pmc.points,6,6,project,pmc.floorOf);
  expect(detail.every(g=>g.length===1)).toBe(true);
  expect(detail.flat().map(p=>p.source)).toEqual([a,b,same]);
  expect(detail.flat()[0].position).toBe(a.position);
});

it("world cell origin does not depend on camera pan, and negative cells do not merge across zero", () => {
  const points=eligibleSpawns([-1,1,55,90].map(x=>row(x,0,2,"pmc","player")),"pmc",null,null);
  const sizes=(z:number)=>spawnCells(points.points,z,6,project,points.floorOf).map(g=>g.length);
  expect(sizes(2)).toEqual([1,3]);
  expect(sizes(4)).toEqual([1,2,1]);
  expect(sizes(5)).toEqual([1,1,2]);
  expect(sizes(6)).toEqual([1,1,1,1]);
});
