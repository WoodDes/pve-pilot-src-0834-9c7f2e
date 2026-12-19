import type {Vec3} from "../types/models";
export interface Stash {id:string;templateId:string;sourceIndex:number;position:Vec3;kind:"barrel"|"ground"|"shturman"}
export interface StashShard {schema:1;mapId:string;revision:string;positions:Stash[]}
export const names={ground:"Наземный схрон",barrel:"Закопанная бочка",shturman:"Схрон Штурмана"};
const ids={ground:"5d6d2b5486f774785c2ba8ea",barrel:"5d6d2bb386f774785b07a77a",shturman:"5d07b91b86f7745a077a9432"};
export function validateShard(s:StashShard,mapId:string){const seen=new Set<string>();if(s?.schema!==1||s.mapId!==mapId||typeof s.revision!=="string"||!Array.isArray(s.positions)||s.positions.some(p=>!p||!Object.hasOwn(ids,p.kind)||p.templateId!==ids[p.kind]||!Number.isInteger(p.sourceIndex)||p.sourceIndex<0||!/^[a-f\d]{16}$/i.test(p.id)||seen.has(p.id)||!seen.add(p.id)||!p.position||![p.position.x,p.position.y,p.position.z].every(Number.isFinite)))throw Error("Повреждены локальные данные схронов");return s;}
export { groupPoints as clusterStashes } from "./pointGrid";
