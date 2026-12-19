import type {
  ActiveExfilsPayload,
  OcrMap,
  MapExtract,
  MapLayerVisibility,
  MapTransit,
  OcrOverride,
  RecentOcrLine,
  RaidSide,
} from "../types/models";
import { aliasKey, normForMatch, stripNoise, validField } from "./ocrOverrides";

export function raidClock(seconds: number | null | undefined) {
  if (seconds == null) return null;
  const time = String(Math.floor(seconds / 60)).padStart(2, "0") + ":" + String(seconds % 60).padStart(2, "0");
  const low = seconds < 5 * 60;
  return { low, text: `На снимке ${time}${low ? " · При МИА в соло PvE страховка сгорит" : ""}` };
}

function recognized(active:ActiveExfilsPayload|null,key:string):active is ActiveExfilsPayload {return !!active && active.mapKey===key && !!(active.extractIds.length || active.transitIds.length);}
export function eligibleOcrExtracts(active: ActiveExfilsPayload | null, mapKey: string): ReadonlySet<string> | null {
  return recognized(active,mapKey) ? new Set(active.extractIds) : null;
}

export function isExtractVisible(
  extract: MapExtract,
  layers: MapLayerVisibility,
  raidSide: RaidSide | "all",
  autoFilterBySide: boolean,
  activeExfils: ActiveExfilsPayload | null,
  mapKey: string
): boolean {
  if (recognized(activeExfils,mapKey)) {
    return activeExfils.extractIds.includes(extract.id);
  }

  const f = extract.faction.toLowerCase();
  if (f === "pmc" && !layers.extractsPmc) return false;
  if (f === "scav" && !layers.extractsScav) return false;
  if (f !== "pmc" && f !== "scav" && !layers.extractsShared) return false;

  if (autoFilterBySide && raidSide !== "all" && raidSide !== "unknown") {
    if (raidSide === "pmc" && f === "scav") return false;
    if (raidSide === "scav" && f === "pmc") return false;
  }

  return true;
}

export function isTransitVisible(
  transit: MapTransit,
  layers: MapLayerVisibility,
  activeExfils: ActiveExfilsPayload | null,
  mapKey: string
): boolean {
  if (recognized(activeExfils,mapKey)) {
    return activeExfils.transitIds.includes(transit.id);
  }
  return layers.transits;
}

function levSim(a: string, b: string): number {
  if (!a.length || !b.length) return 0;
  const maxLen = Math.max(a.length, b.length);
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  const curr = new Array<number>(b.length + 1).fill(0);
  for (let i = 0; i < a.length; i++) {
    curr[0] = i + 1;
    for (let j = 0; j < b.length; j++) {
      const cost = a[i] === b[j] ? 0 : 1;
      curr[j + 1] = Math.min(prev[j + 1] + 1, curr[j] + 1, prev[j] + cost);
    }
    prev = [...curr];
  }
  return 1 - prev[b.length] / maxLen;
}

function scoreCandidate(line: string, cand: string): number {
  const cRaw = normForMatch(cand, false);
  if (cRaw.length < 3) return 0;
  const lRaw = normForMatch(line, false);
  if (!lRaw) return 0;

  const cFold = normForMatch(cand, true);
  const lFold = normForMatch(line, true);
  const cCompRaw = cRaw.replace(/ /g, "");
  const lCompRaw = lRaw.replace(/ /g, "");
  const cCompFold = cFold.replace(/ /g, "");
  const lCompFold = lFold.replace(/ /g, "");

  if (lCompRaw === cCompRaw || lCompFold === cCompFold) return 1.0;

  for (const [la, ca] of [
    [lCompRaw, cCompRaw],
    [lCompFold, cCompFold],
  ]) {
    const minL = Math.min(la.length, ca.length);
    const maxL = Math.max(la.length, ca.length);
    if (minL >= 5 && minL / maxL >= 0.65 && (la.includes(ca) || ca.includes(la))) {
      return 0.92;
    }
  }

  const a = new Set(lFold.split(" "));
  const b = new Set(cFold.split(" "));
  const overlap = [...a].filter(token => b.has(token)).length / Math.max(a.size, b.size);
  return Math.max(levSim(lCompRaw, cCompRaw), levSim(lCompFold, cCompFold), overlap);
}

function noisyLine(clean: string) {
  const alphas = clean.match(/\p{L}/gu)?.length ?? 0;
  const alnums = clean.match(/[\p{L}\p{N}]/gu)?.length ?? 0;
  if (alphas < 1 || alnums < 3) return true;
  const low = clean.toLowerCase();
  return /^(fps|loss|rtt)/.test(low) || low.includes("escapefromtarkov") || /^\d+x\d+$/.test(low);
}

type Target = { kind: "ex" | "tr"; id: string; score: number };
type PanelTarget = Target | { kind: "bySide"; pmc: string; scav: string; score: number };

function fuzzyExfil(clean: string, map: OcrMap): PanelTarget | undefined {
  const cands: Target[] = [];
  for (const ex of map.extracts) {
    let s = scoreCandidate(clean, ex.name);
    if (ex.nameEn) s = Math.max(s, scoreCandidate(clean, ex.nameEn));
    if (s >= 0.74) cands.push({ kind: "ex", id: ex.id, score: s });
  }
  for (const tr of map.transits) {
    let s = 0;
    if (tr.description) s = Math.max(s, scoreCandidate(clean, tr.description));
    if (tr.descriptionEn) s = Math.max(s, scoreCandidate(clean, tr.descriptionEn));
    if (tr.to?.name) {
      s = Math.max(
        s,
        scoreCandidate(clean, tr.to.name),
        scoreCandidate(clean, `Переход на ${tr.to.name}`)
      );
    }
    if (tr.toNameEn) {
      s = Math.max(
        s,
        scoreCandidate(clean, tr.toNameEn),
        scoreCandidate(clean, `Transit to ${tr.toNameEn}`)
      );
    }
    if (s >= 0.74) cands.push({ kind: "tr", id: tr.id, score: s });
  }

  cands.sort((a, b) => b.score - a.score);
  if (!cands.length) return undefined;
  if (cands.length >= 2 && cands[0].score - cands[1].score < 0.03 && cands[0].score < 0.9) {
    return undefined;
  }
  const best = cands[0];
  if (best.kind === "ex" && cands[1]?.score === best.score) {
    const first = map.extracts.find(e => e.id === best.id)?.faction.toLowerCase();
    for (let i = 1; i < cands.length && cands[i].score === best.score; ++i) {
      const other = cands[i];
      if (other.kind !== "ex") continue;
      const second = map.extracts.find(e => e.id === other.id)?.faction.toLowerCase();
      if (first === "pmc" && second === "scav") return { kind: "bySide", pmc: best.id, scav: other.id, score: best.score };
      if (first === "scav" && second === "pmc") return { kind: "bySide", pmc: other.id, scav: best.id, score: best.score };
    }
  }
  return best;
}

export function matchExfilLinesTs(
  lines: string[],
  map: OcrMap,
  overrides: OcrOverride[] = [],
  onRecent?: (line: RecentOcrLine) => void,
  logSide?: RaidSide,
): ActiveExfilsPayload {
  const aliases = new Map<string, Target>();
  for (const rule of overrides) {
    if (rule.kind === "item" || rule.mapKey !== map.normalizedName) continue;
    const extract = rule.kind === "extract";
    const targets = extract ? map.extracts : map.transits;
    if (targets.some(t => t.id === rule.targetId)) {
      aliases.set(aliasKey(rule), { kind: extract ? "ex" : "tr", id: rule.targetId, score: 1 });
    }
  }
  const extractIds: string[] = [];
  const transitIds: string[] = [];
  const bestScores = new Map<string, number>();
  const targets: PanelTarget[] = [];
  let hasPmc = false;
  let hasScav = false;
  let raidSecondsLeft: number | null = null;
  let ambiguousClock = false;
  for (const raw of lines) {
    // Match Rust before stripNoise removes times. Ignore exit-specific countdowns.
    const clock = /^\s*(\d{2})\s*:\s*([0-5]\d)\s*$/.exec(raw);
    if (clock) {
      // Text-only simulation has no row bounds. A standalone time after an exit can be its countdown.
      if (targets.length && targets.at(-1)?.kind !== "tr") continue;
      const seconds = Number(clock[1]) * 60 + Number(clock[2]);
      if (raidSecondsLeft !== null && seconds !== raidSecondsLeft) ambiguousClock = true;
      raidSecondsLeft = seconds;
      continue;
    }
    const clean = stripNoise(raw);
    const alias = aliases.get(normForMatch(clean, true));
    if (!alias && noisyLine(clean)) continue;
    const best = alias ?? fuzzyExfil(clean, map);
    if (onRecent && best?.kind !== "bySide" && (!best || best.score < 0.8) && validField(raw.trim()) && validField(map.normalizedName)
      && (!best || validField(best.id))) {
      onRecent({ alias: raw.trim(), mapKey: map.normalizedName, kind: best?.kind === "tr" ? "transit" : "extract",
        targetId: best?.id ?? null, score: best?.score ?? null });
    }
    if (!best) continue;
    targets.push(best);
    if (best.kind === "ex") {
      const faction = map.extracts.find(e => e.id === best.id)?.faction.toLowerCase();
      if (faction === "pmc") hasPmc = true;
      if (faction === "scav") hasScav = true;
    }
  }
  const inferredSide: RaidSide | null =
    hasPmc && !hasScav ? "pmc" : hasScav && !hasPmc ? "scav" : null;
  const side = logSide ?? inferredSide;
  for (const target of targets) {
    const id = target.kind === "bySide" ? (side === "pmc" || side === "scav" ? target[side] : null) : target.id;
    if (id === null) continue;
    const transit = target.kind === "tr";
    const key = (transit ? "tr" : "ex") + id;
    if (!bestScores.has(key)) (transit ? transitIds : extractIds).push(id);
    bestScores.set(key, Math.max(bestScores.get(key) ?? 0, target.score));
  }
  const score = Math.min(...bestScores.values());

  return {
    mapKey: map.normalizedName,
    confidence: bestScores.size ? { score, level: score >= 0.9 ? "high" : score >= 0.8 ? "medium" : "low" } : null,
    extractIds,
    transitIds,
    inferredSide,
    raidSecondsLeft: bestScores.size && !ambiguousClock ? raidSecondsLeft : null,
    rawLines: lines,
  };
}
