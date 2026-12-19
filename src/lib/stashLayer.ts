import L from "leaflet";
import {zoomToGroup} from "./zoomToGroup";
import type {InteractiveMapViewConfig,Vec3} from "../types/models";
import {resolveFloorForPoint} from "./mapProjection";
import {cellSize} from "./pointGrid";
import {glyph} from "./tacticalGlyph";
import {clusterStashes,names,validateShard,type Stash,type StashShard} from "./stashData";
export type { StashShard } from "./stashData";
// The cleanup owns the only coordinate reference and Leaflet group. A late IPC never recreates either.
export function mountStashes(map:L.Map,key:string,load:()=>Promise<StashShard>,project:(p:Vec3)=>L.LatLngExpression,config:InteractiveMapViewConfig|null,floor:()=>string|null,onError:(s:string)=>void){
 let rows:Stash[]|null=null,group:L.LayerGroup|null=null,alive=true;
 const floorOf=(p:Vec3)=>resolveFloorForPoint(config,p.x,p.y,p.z);
 const redraw=()=>{if(!rows||!group)return; group.clearLayers();const zoom=map.getZoom();const size=cellSize(zoom,map.getMaxZoom());
 const active=floor();const cells=clusterStashes(rows.filter(r=>floorOf(r.position)===active),size,p=>map.project(L.latLng(project(p)),zoom),floorOf);
 const bounds=map.getBounds().pad(.2);
 for(const cell of cells){let x=0,z=0;for(const r of cell){x+=r.position.x;z+=r.position.z}const point=project({x:x/cell.length,y:0,z:z/cell.length});if(!bounds.contains(L.latLng(point)))continue;
 const count=cell.length,r=cell[0];const title=count>1?"Схроны: "+count:names[r.kind];const marker=L.marker(point,{pane:"stashPane",title,alt:title,icon:L.divIcon({className:"tactical-marker stash-marker "+(count>1?"cluster":r.kind),html:glyph("stash",count>1?"×"+count:r.kind==="shturman"?"★":""),iconSize:[16,16],iconAnchor:[8,8]})}).addTo(group);
 marker.bindTooltip(title);if(count>1&&size)marker.on("click",()=>zoomToGroup(map,cell.map(r=>L.latLng(project(r.position)))));
 else marker.bindPopup(()=>{const node=document.createElement("div");node.textContent=cell.map(r=>names[r.kind]+" · "+(floorOf(r.position)??"этаж не подтверждён")+" · XYZ: "+[r.position.x,r.position.y,r.position.z].join(", ")).join("; ")+". Возможное место, не гарантия появления.";return node});}};
 void load().then(raw=>{if(!alive)return;const shard=validateShard(raw,key);rows=shard.positions;group=L.layerGroup().addTo(map);map.on("zoomend moveend",redraw);redraw();}).catch(()=>{if(alive)onError("Нет данных о схронах");});
 return ()=>{alive=false;map.off("zoomend moveend",redraw);group?.clearLayers();group?.remove();group=null;rows=null};
}
