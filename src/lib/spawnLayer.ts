import L from "leaflet";
import type { CatalogMap, InteractiveMapViewConfig, Vec3 } from "../types/models";
import { spawnDetails } from "./mapLabels";
import { eligibleSpawns, spawnCells } from "./spawnGrid";
import { formatSpawnLabel, type SpawnGroup } from "./spawnLabels";
import { zoomToGroup } from "./zoomToGroup";
import { glyph } from "./tacticalGlyph";

export function mountSpawnLayer(
  map: L.Map, data: CatalogMap, side: SpawnGroup, project: (p: Vec3) => L.LatLngExpression,
  config: InteractiveMapViewConfig | null, floor: string | null,
) {
  const { points, floorOf } = eligibleSpawns(data.spawns, side, config, floor);
  const group = L.layerGroup().addTo(map);
  const label = side === "pmc" ? "Спавны ЧВК" : "Спавны Диких и ботов";
  let last = NaN;
  const redraw = () => {
    const zoom = map.getZoom();
    if (!Number.isFinite(zoom) || zoom === last) return;
    last = zoom;
    group.clearLayers();
    const groups = spawnCells(points, zoom, map.getMaxZoom(), p => map.project(L.latLng(project(p)), zoom), floorOf);
    for (const bucket of groups) {
      const count = bucket.length, first = bucket[0];
      const coords = bucket.map(row => L.latLng(project(row.position)));
      // Mean in projected map coordinates, independent of screen pan.
      const anchor = count === 1 ? coords[0] : L.latLng(
        coords.reduce((sum, p) => sum + p.lat, 0) / count,
        coords.reduce((sum, p) => sum + p.lng, 0) / count,
      );
      const { title, subtitle } = formatSpawnLabel(first.source);
      const zone = data.normalizedName === "factory" && first.source.zoneName === "BotZone" ? "Любой респаун диких" : subtitle;
      const name = count === 1 ? title : label + " ×" + count;
      const marker = L.marker(anchor, {
        pane: "vectorMarkersPane", alt: name,
        icon: L.divIcon({ className: "tactical-marker raw-spawn" + (count > 1 ? " spawn-cluster" : ""),
          html: glyph(side === "pmc" ? "spawn-pmc" : "spawn-scav", count > 1 ? "×" + count : ""),
          iconSize: [16,16], iconAnchor: [8,8] }),
      }).addTo(group);
      marker.getElement()?.setAttribute("aria-label", count > 1 || !zone ? name : name + " · " + zone);
      if (count > 1) {
        marker.bindTooltip(name + " · приблизить", { className: "tactical-tooltip" });
        marker.on("click", () => {
          zoomToGroup(map, coords);
        });
      } else {
        const details = spawnDetails(title, zone, []);
        marker.bindTooltip(details, { className: "tactical-tooltip" }).bindPopup(details);
        marker.on("popupopen", () => {
          const tip = marker.getTooltip()?.getElement();
          if (tip) tip.hidden = true;
          marker.closeTooltip();
          map.getContainer().classList.add("threat-popup-open");
        });
        marker.on("popupclose", () => map.getContainer().classList.remove("threat-popup-open"));
        marker.on("tooltipopen", () => {
          const tip = marker.getTooltip()?.getElement();
          if (tip) tip.hidden = marker.isPopupOpen();
        });
      }
    }
  };
  // No pan listener or viewport-sized cache; moving the map just translates Leaflet's pane.
  map.on("zoomend", redraw);
  map.whenReady(redraw);
  return () => { map.off("load", redraw).off("zoomend", redraw); group.clearLayers().remove(); };
}
