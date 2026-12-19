import type { BossSpawn, BtrStop, CatalogMap, QuestHint, Vec3 } from "../types/models";
import { distanceMeters } from "./mapProjection";

const CRITICAL_HINT_TAGS: ReadonlySet<string> = new Set([
  "btr",
  "transit",
  "fork_warning",
  "sniper_mines",
  "night",
  "power",
  "one_raid",
  "survive_same_raid",
]);

export function escapeHtml(text: string): string {
  return text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

import { safeExternalUrl } from "./externalUrl";
export { safeExternalUrl } from "./externalUrl";
export function isCriticalHint(hint: Pick<QuestHint, "tags">): boolean {
  return hint.tags.some((tag) => CRITICAL_HINT_TAGS.has(tag));
}

function hintTag(hint: QuestHint): string {
  return escapeHtml(hint.tags[0] ?? "default");
}

/** One compact line for the pin hover tooltip: coloured badge chip by the first tag. */
export function hintChipHtml(hint: QuestHint): string {
  const tag = hintTag(hint);
  return `<br/><span class="quest-hint-chip" data-tag="${tag}">${escapeHtml(hint.badge)}</span>`;
}

/** Popup block: badge, up to 3 bullets and an optional https-only source button. */
export function hintDetailsHtml(hint: QuestHint): string {
  const tag = hintTag(hint);
  const bullets = hint.bullets
    .slice(0, 3)
    .map((bullet) => `<li>${escapeHtml(bullet)}</li>`)
    .join("");
  const source = hint.sourceUrls.map(safeExternalUrl).find((url): url is string => url !== null);
  const link = source
    ? `<button type="button" class="quest-hint-src" data-url="${escapeHtml(source)}">Источник</button>`
    : "";
  const open = isCriticalHint(hint) ? " open" : "";
  return `<details class="quest-hint-details" data-tag="${tag}"${open}>`
    + `<summary><span class="quest-hint-chip" data-tag="${tag}">${escapeHtml(hint.badge)}</span></summary>`
    + `<ul>${bullets}</ul>${link}</details>`;
}

// Older catalogs and the bundled seed bypass a fresh sync. Keep the verified local
// coordinates from json.tarkov.dev/pve/maps (translated via maps_ru) for both taxi maps.
const woods: readonly BtrStop[] = [
  { name: "КПП USEC", x: 240.12, y: -2.088, z: -65.14 },
  { name: "Лесопилка", x: -2.15, y: 8.128, z: -139.15 },
  { name: "Бункер Диких", x: 178.1, y: 23.95, z: -718.51 },
  { name: "Затопленная деревня", x: -175.84, y: 12.32, z: -667.2 },
  { name: "Старая лесопилка", x: -495.36, y: 21.834, z: -262.64 },
  { name: "Депо", x: -633.21, y: 8.19, z: 141.54 },
  { name: "Развилка", x: -94.28, y: 26.15, z: -389.26 },
  { name: "База МЧС", x: -138.877, y: -6.755, z: 243.119 },
];

const streets: readonly BtrStop[] = [
  { name: "Кинотеатр «Родина»", x: -146.502, y: 2.122, z: 402.771 },
  { name: "Трамвай", x: -225.285, y: 2.135, z: 236.344 },
  { name: "Отель «Пайнвуд»", x: -125.01, y: 0.737, z: 72.014 },
  { name: "Бывший БП Диких", x: 126.23, y: -2.559, z: 35.47 },
  { name: "Упавший кран", x: 207.25, y: 3.2, z: 248.83 },
  { name: "Центр города", x: -4.03, y: 2.189, z: 202.88 },
];

const fallbackStops: Readonly<Record<string, readonly BtrStop[]>> = {
  woods,
  "streets-of-tarkov": streets,
};

export function btrStopsFor(map: Pick<CatalogMap, "normalizedName" | "btrStops">): readonly BtrStop[] {
  if (map.btrStops?.length) return map.btrStops;
  // Own keys only: inherited names like "constructor" must never resolve to a function.
  return Object.hasOwn(fallbackStops, map.normalizedName) ? fallbackStops[map.normalizedName] : [];
}

export function btrTooltip(stop: BtrStop, player: Vec3 | null) {
  const label = `<b>БТР · ${escapeHtml(stop.name)}</b>`;
  return player ? `${label}<br/>Дистанция: ${Math.round(distanceMeters(player, stop))} м` : label;
}

export function spawnDetails(title: string, zone: string | null, bosses: readonly BossSpawn[]) {
  let html = `<b>${escapeHtml(title)}</b>`;
  if (zone) html += `<br/>${escapeHtml(zone)}`;
  if (bosses.length) {
    html += "<br/>Шанс на карте";
    for (const entry of bosses) {
      html += `<br/>${escapeHtml(entry.boss.name)} · <span style="white-space:nowrap">${Math.round(entry.spawnChance * 100)}%</span>`;
    }
  }
  return html;
}
