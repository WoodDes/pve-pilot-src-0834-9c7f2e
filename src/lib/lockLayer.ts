import L from "leaflet";
import type {InteractiveMapViewConfig, MapLock, Vec3} from "../types/models";
import {resolveFloorForPoint} from "./mapProjection";
import {cellSize, groupPoints} from "./pointGrid";
import {glyph} from "./tacticalGlyph";
import {zoomToGroup} from "./zoomToGroup";

export function mountLockLayer(map: L.Map, locks: MapLock[], project: (p:Vec3)=>L.LatLngExpression,
    config:InteractiveMapViewConfig|null, active:string|null) {
  const floor=(p:Vec3)=>resolveFloorForPoint(config,p.x,p.y,p.z);
  const rows=locks.flatMap(source=>source.position && floor(source.position)===active ? [{source,position:source.position}] : []);
  const group=L.layerGroup().addTo(map);
  let last=NaN;
  function draw() {
    const zoom=map.getZoom(); if(!Number.isFinite(zoom)||zoom===last)return;
    last=zoom; group.clearLayers();
    const cells=groupPoints(rows,cellSize(zoom,map.getMaxZoom()),p=>map.project(L.latLng(project(p)),zoom),floor);
    for(const cell of cells) {
      const coords=cell.map(r=>L.latLng(project(r.position))),n=cell.length,key=cell[0].source;
      const label=n>1?"Ключи и замки ×"+n:"Ключ: "+(key.key?.name??key.lockType??"Замок")+(key.needsPower?" · Требуется питание":"");
      const anchor=n>1?L.latLngBounds(coords).getCenter():coords[0];
      const m=L.marker(anchor,{pane:"vectorMarkersPane",alt:label,icon:L.divIcon({className:"tactical-marker key-marker"+(n>1?" key-cluster":""),html:glyph("key",n>1?"×"+n:""),iconSize:[16,16],iconAnchor:[8,8]})}).addTo(group);
      const node=()=>{const el=document.createElement("span");el.textContent=label;return el};
      m.bindTooltip(node,{className:"tactical-tooltip"});
      if(n>1)m.on("click",()=>zoomToGroup(map,coords));else m.bindPopup(node);
    }
  }
  map.on("zoomend",draw);map.whenReady(draw);
  return ()=>{map.off("load",draw).off("zoomend",draw);group.clearLayers().remove()};
}
