import L from "leaflet";
export function zoomToGroup(map: L.Map, coords: L.LatLng[]) {
  const bounds = L.latLngBounds(coords);
  const next = map.getBoundsZoom(bounds, false, L.point(84, 84));
  map.setView(bounds.getCenter(), Math.min(map.getMaxZoom(), Math.max(map.getZoom() + 1, next)), {animate:true});
}
