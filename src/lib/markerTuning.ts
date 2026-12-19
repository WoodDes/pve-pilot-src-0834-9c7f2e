// Stable across application upgrades in the same WebView2 profile.
export const markerKey = "tarkov_pve_pilot_marker_style_v1";
export const groups = ["quest", "sniper", "boss"] as const;
export const fields = ["far", "fit", "near", "opacity"] as const;
type Style = Record<typeof fields[number], number>;
export type MarkerStyles = Record<typeof groups[number], Style>;

export function readMarkerStyles(): MarkerStyles {
  const styles = {} as MarkerStyles;
  let saved: Partial<MarkerStyles> = {};
  try { saved = JSON.parse(localStorage.getItem(markerKey) ?? "{}"); } catch { /* use defaults */ }
  for (const group of groups) {
    const style: Style = {far:100, fit:100, near:100, opacity:100};
    for (const key of fields) {
      const n = saved?.[group]?.[key];
      if (typeof n === "number" && n >= 20 && n <= (key === "opacity" ? 100 : 160)) style[key] = n;
    }
    styles[group] = style;
  }
  return styles;
}

export function applyMarkerStyles(stage: HTMLElement, styles: MarkerStyles, delta: number) {
  const t = Math.min(1, Math.abs(delta) / (delta < 0 ? 1 : 3));
  for (const group of groups) {
    const {far, fit, near, opacity} = styles[group];
    const size = fit + ((delta < 0 ? far : near) - fit) * t;
    stage.style.setProperty("--" + group + "-size", String(size / 100));
    stage.style.setProperty("--" + group + "-alpha", String(opacity / 100));
  }
}
