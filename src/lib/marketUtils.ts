import type { MarketItem, MarketTraderBuyOffer } from "../types/models";

export const POPULAR_CALIBERS: readonly string[] = [
  "5.45×39",
  "5.56×45",
  "7.62×39",
  "7.62×51",
  "7.62×54R",
  "9×19",
  "9×39",
  ".300 BLK",
  ".45 ACP",
  "4.6×30",
  "5.7×28",
  "12/70",
  ".338 LM",
];

export type AmmoRankTier = "tier-s" | "tier-a" | "tier-b" | "tier-c";

export interface FleaStatus {
  allowed: boolean;
  locked: boolean;
  minLevel: number | null;
  label: string;
}

export function formatRub(val?: number | null): string {
  if (val == null || val <= 0) return "—";
  return `${val.toLocaleString("ru-RU")} ₽`;
}

export function formatTraderBuy(
  offer?: MarketTraderBuyOffer | null
): string | null {
  if (!offer || offer.priceRub <= 0) return null;
  const questTag = offer.taskUnlock ? " (квест)" : "";
  return `${offer.traderName} LL${offer.minTraderLevel} · ${formatRub(offer.priceRub)}${questTag}`;
}

export function getBestItemValue(item: MarketItem): number {
  return Math.max(item.fleaPrice ?? 0, item.bestTraderPrice ?? 0);
}

export function getAmmoRankBadge(item: MarketItem): {
  label: string;
  subLabel: string;
  tier: AmmoRankTier;
} | null {
  if (!item.ammo) return null;
  const { rank, totalInCaliber, caliberLabel } = item.ammo;
  let tier: AmmoRankTier = "tier-c";
  if (rank === 1) tier = "tier-s";
  else if (rank <= 3) tier = "tier-a";
  else if (rank <= 5) tier = "tier-b";

  return {
    label: rank <= 10 ? `ТОП-${rank}` : `#${rank}`,
    subLabel: `из ${totalInCaliber} (${caliberLabel})`,
    tier,
  };
}

export function getFleaStatus(
  item: MarketItem,
  playerLevel: number
): FleaStatus {
  if (item.noFlea) {
    return {
      allowed: false,
      locked: false,
      minLevel: null,
      label: "Нет на барахолке",
    };
  }
  const minLevel = Math.max(15, item.minFleaLevel ?? 15);
  const lvl = Math.max(1, playerLevel || 1);
  return {
    allowed: true,
    locked: lvl < minLevel,
    minLevel,
    label: `с ${minLevel} ур.`,
  };
}

export function formatOfferCount(count?: number | null): string | null {
  if (count == null) return null;
  if (count <= 0) return "нет лотов";
  const mod10 = count % 10;
  const mod100 = count % 100;
  const word =
    mod10 === 1 && mod100 !== 11
      ? "лот"
      : mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)
        ? "лота"
        : "лотов";
  return `${count} ${word}`;
}

export function formatScanAge(
  iso?: string | null,
  nowMs: number = Date.now()
): string | null {
  if (!iso) return null;
  const ts = Date.parse(iso);
  if (!Number.isFinite(ts)) return null;
  const diffSec = Math.max(0, Math.floor((nowMs - ts) / 1000));
  if (diffSec < 60) return "< 1м назад";
  const mins = Math.floor(diffSec / 60);
  if (mins < 60) return `${mins}м назад`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 48) return `${hrs}ч назад`;
  const days = Math.floor(hrs / 24);
  return `${days}д назад`;
}

export function formatFleaSubtitle(
  item: MarketItem,
  compact = false,
  nowMs?: number
): string | null {
  if (item.noFlea) return null;
  const parts: string[] = [];
  if (item.avg24hPrice && item.lastLowPrice) {
    parts.push(`мин. ${formatRub(item.lastLowPrice)}`);
  } else if (!item.avg24hPrice && item.lastLowPrice) {
    parts.push("посл. лот");
  }
  const offers = formatOfferCount(item.lastOfferCount);
  if (offers) parts.push(offers);
  if (!compact) {
    const age = formatScanAge(item.lastScan, nowMs);
    if (age) parts.push(age);
  }
  return parts.length > 0 ? parts.join(" · ") : null;
}

export function normalizeSearch(raw: string): string {
  return raw.trim().toLowerCase().replace(/[×х]/g, "x");
}

const EN_TO_RU_MAP: Record<string, string> = {
  q: "й", w: "ц", e: "у", r: "к", t: "е", y: "н", u: "г", i: "ш", o: "щ", p: "з",
  "[": "х", "]": "ъ", a: "ф", s: "ы", d: "в", f: "а", g: "п", h: "р", j: "о", k: "л",
  l: "д", ";": "ж", "'": "э", z: "я", x: "ч", c: "с", v: "м", b: "и", n: "т", m: "ь",
  ",": "б", ".": "ю", "`": "ё",
};

const RU_TO_EN_MAP: Record<string, string> = {
  "й": "q", "ц": "w", "у": "e", "к": "r", "е": "t", "н": "y", "г": "u", "ш": "i", "щ": "o", "з": "p",
  "х": "[", "ъ": "]", "ф": "a", "ы": "s", "в": "d", "а": "f", "п": "g", "р": "h", "о": "j", "л": "k",
  "д": "l", "ж": ";", "э": "'", "я": "z", "ч": "x", "с": "c", "м": "v", "и": "b", "т": "n", "ь": "m",
  "б": ",", "ю": ".", "ё": "`",
};

export function swapKeyboardLayout(raw: string): string {
  const chars = [...raw.toLowerCase()];
  let out = "";
  for (let i = 0; i < chars.length; i++) {
    const ch = chars[i];
    if (ch === ".") {
      const prevDigit = i > 0 && /\d/.test(chars[i - 1]);
      const nextDigit = i + 1 < chars.length && /\d/.test(chars[i + 1]);
      if (prevDigit || nextDigit) {
        out += ".";
        continue;
      }
    }
    if (ch in EN_TO_RU_MAP) {
      out += EN_TO_RU_MAP[ch];
    } else if (ch in RU_TO_EN_MAP) {
      out += RU_TO_EN_MAP[ch];
    } else {
      out += ch;
    }
  }
  return out;
}

const CYR_TO_LAT_HOMOGLYPH: Record<string, string> = {
  "а": "a",
  "в": "b",
  "е": "e",
  "к": "k",
  "м": "m",
  "н": "h",
  "о": "o",
  "р": "p",
  "с": "c",
  "т": "t",
  "у": "y",
  "х": "x",
};

export function cyrillicHomoglyphToLatin(raw: string): string {
  return [...raw.toLowerCase()]
    .map((ch) => CYR_TO_LAT_HOMOGLYPH[ch] ?? ch)
    .join("");
}

/**
 * Applies cyrillicHomoglyphToLatin word-by-word ONLY to tokens that look like Latin/mixed codes
 * (contain a digit or Latin letter, or consist solely of Cyrillic homoglyphs) so Russian words
 * like «магазин» or «ключ рб-бк» stay intact in «магазин м4а1» / «ключ рб-бк».
 */
export function cyrillicHomoglyphByWord(raw: string): string {
  return raw
    .toLowerCase()
    .split(/\s+/)
    .map((tok) => {
      if (!tok) return tok;
      let hasHomoglyph = false;
      let hasNonHomoglyphCyr = false;
      let hasDigitOrLatin = false;
      for (const ch of tok) {
        if (ch in CYR_TO_LAT_HOMOGLYPH) {
          hasHomoglyph = true;
        } else if (/[а-яё]/i.test(ch)) {
          hasNonHomoglyphCyr = true;
        } else if (/[a-z0-9]/i.test(ch)) {
          hasDigitOrLatin = true;
        }
      }
      if (!hasHomoglyph) return tok;
      if (hasDigitOrLatin || !hasNonHomoglyphCyr) {
        return cyrillicHomoglyphToLatin(tok);
      }
      return tok;
    })
    .join(" ");
}

const RU_TO_LAT_PHONETIC: Record<string, string> = {
  а: "a", б: "b", в: "v", г: "g", д: "d", е: "e", ё: "e", ж: "zh", з: "z",
  и: "i", й: "y", к: "k", л: "l", м: "m", н: "n", о: "o", п: "p", р: "r",
  с: "s", т: "t", у: "u", ф: "f", х: "x", ц: "ts", ч: "ch", ш: "sh", щ: "shch",
  ъ: "", ы: "y", ь: "", э: "e", ю: "yu", я: "ya",
};

function transliterateRuToLat(raw: string): string {
  return [...raw.toLowerCase()]
    .map((ch) => RU_TO_LAT_PHONETIC[ch] ?? ch)
    .join("");
}

/** True when Levenshtein edit distance between a and b is ≤ 1 (O(n), allocation-free). */
function editDistanceAtMostOne(a: string, b: string): boolean {
  const la = a.length;
  const lb = b.length;
  if (Math.abs(la - lb) > 1) return false;
  if (a === b) return true;
  let i = 0;
  let j = 0;
  let edits = 0;
  while (i < la && j < lb) {
    if (a[i] === b[j]) {
      i++;
      j++;
    } else {
      edits++;
      if (edits > 1) return false;
      if (la > lb) {
        i++;
      } else if (lb > la) {
        j++;
      } else {
        i++;
        j++;
      }
    }
  }
  if (i < la || j < lb) edits++;
  return edits <= 1;
}

function fuzzyHaystackMatches(hay: string, terms: string[]): boolean {
  const words = hay.split(/[^a-zа-яё0-9]+/i).filter(Boolean);
  return terms.every((t) => {
    if (hay.includes(t)) return true;
    if (t.length < 5) return false;
    for (const w of words) {
      if (editDistanceAtMostOne(t, w)) return true;
      // Also allow 1-edit match against the word prefix when the haystack word has a Russian case ending.
      if (w.length > t.length + 1) {
        if (editDistanceAtMostOne(t, w.slice(0, t.length)) || editDistanceAtMostOne(t, w.slice(0, t.length + 1))) {
          return true;
        }
      }
    }
    return false;
  });
}

const QUERY_FILLER_TOKENS = new Set([
  "топ",
  "top",
  "лучшие",
  "лучший",
  "лучшее",
  "best",
  "патрон",
  "патроны",
  "патр",
  "ammo",
  "калибр",
  "caliber",
]);

/** Filler-token check that also recognises a filler typed in the wrong layout («njg» → «топ»). */
function isFillerToken(t: string): boolean {
  if (QUERY_FILLER_TOKENS.has(t)) return true;
  const swapped = swapKeyboardLayout(t);
  return swapped !== t && QUERY_FILLER_TOKENS.has(swapped);
}

/** Words that express a «top / best ammo» intent (subset of the fillers). */
const TOP_INTENT_TOKENS = new Set([
  "топ",
  "top",
  "лучшие",
  "лучший",
  "лучшее",
  "best",
  "патроны",
  "патрон",
]);

export function stripQueryFillers(terms: string[]): {
  terms: string[];
  hadAmmoIntent: boolean;
} {
  let hadAmmoIntent = false;
  const kept: string[] = [];
  for (const t of terms) {
    if (isFillerToken(t)) {
      hadAmmoIntent = true;
    } else {
      kept.push(t);
    }
  }
  return {
    terms: kept.length > 0 ? kept : terms,
    hadAmmoIntent,
  };
}

const CALIBER_QUERY_RE =
  /(5\.?45|5\.?56|7\.?62|9x19|9x18|9x21|9x39|12\/70|20\/70|\.300|300\s*blk|\.308\s*me|\b308\b|\.45|45\s*acp|\.338|338|4\.?6|5\.?7|12\.?7|9\.?3|\.366|366|6\.?8|5\.?8|23x|40x|\.50|50\s*ae|50\s*bmg|вог|патрон)/i;

function scoreMarketCandidate(
  it: MarketItem,
  q: string,
  terms: string[],
  isCaliberQuery: boolean,
  nameL: string,
  shortL: string,
  slugL: string,
  hay: string,
  fuzzy = false
): number | null {
  const matched = fuzzy ? fuzzyHaystackMatches(hay, terms) : terms.every((t) => hay.includes(t));
  if (!matched) return null;

  let score = getBestItemValue(it) / 1_000_000;
  // BUG-13: on ammo intent / short ammo-code queries («топ бп», «бп»), never let exact `shortL === q`
  // override caliber/rank ordering among ammo items.
  const isExactOrPrefixShort =
    shortL === q || shortL.startsWith(`${q} `) || shortL.startsWith(`${q}-`);
  const isAmmoShortMatch = Boolean(it.ammo) && (isCaliberQuery || isExactOrPrefixShort);
  if (isAmmoShortMatch && it.ammo) {
    // Rank ammo from TOP-1..TOP-10 ahead of misc packs/guns and exact-shortName collisions (e.g. «БП» = Блок питания),
    // while preferring exact/prefix shortName matches (e.g. «M995» over «ТТ 995», and keeping «БП гж» rank 1 ahead of «БП» rank 5).
    const base = (isCaliberQuery ? 260 : 220) + (isExactOrPrefixShort ? 30 : 0);
    score += base - Math.min(it.ammo.rank, 99) * 0.5;
  } else if (shortL === q || nameL === q || slugL === q) {
    score += 200;
  } else if (
    shortL.startsWith(q) ||
    nameL.startsWith(q) ||
    slugL.startsWith(q)
  ) {
    score += 30;
  } else if (nameL.includes(q)) {
    score += 10;
  }
  return fuzzy ? score - 20 : score;
}

// Catalog refreshes replace the items. Share their text across filtered views without
// keeping old catalogs alive or caching prices and scores between searches.
const searchableItems = new WeakMap<MarketItem, ReturnType<typeof prepareSearchText>>();

function prepareSearchText(it: MarketItem) {
  const nameL = normalizeSearch(it.name);
  const shortL = normalizeSearch(it.shortName);
  const slugL = normalizeSearch(it.enSlug);
  const calL = it.ammo ? normalizeSearch(it.ammo.caliberLabel) : "";
  return { nameL, shortL, slugL, hay: `${nameL} ${shortL} ${slugL} ${calL}` };
}

function searchText(it: MarketItem) {
  let row = searchableItems.get(it);
  if (!row) {
    row = prepareSearchText(it);
    searchableItems.set(it, row);
  }
  return row;
}

export function searchMarketItems(
  items: MarketItem[],
  query: string,
  category: string = "all",
  limit = 100
): MarketItem[] {
  if (limit === 0) return [];
  const filterCategory = category && category !== "all";
  const q = normalizeSearch(query);
  if (!q) {
    return (filterCategory ? items.filter(it => it.category === category) : items).slice(0, limit);
  }

  // v0.6.3/v0.6.4: strip filler words BEFORE layout-swap / word-level homoglyph conversion.
  const rawTokens = q.split(/\s+/).filter(Boolean);
  const rawStrip = stripQueryFillers(rawTokens);
  const qCore = rawStrip.terms.join(" ");
  const rawVariants = [
    { text: q, bonus: 5 },
    { text: normalizeSearch(swapKeyboardLayout(query)), bonus: 0 },
    { text: normalizeSearch(cyrillicHomoglyphByWord(q)), bonus: 0 },
    { text: qCore, bonus: 4 },
    { text: normalizeSearch(swapKeyboardLayout(qCore)), bonus: 0 },
    { text: normalizeSearch(cyrillicHomoglyphByWord(qCore)), bonus: 0 },
  ];
  const seenVariants = new Set<string>();
  const variants: Array<{
    qEff: string;
    terms: string[];
    isCaliber: boolean;
    bonus: number;
  }> = [];
  for (const v of rawVariants) {
    if (!v.text || seenVariants.has(v.text)) continue;
    seenVariants.add(v.text);
    const split = v.text.split(/\s+/).filter(Boolean);
    const { terms, hadAmmoIntent } = stripQueryFillers(split);
    const qEff = terms.join(" ");
    const isCaliber =
      hadAmmoIntent || rawStrip.hadAmmoIntent || CALIBER_QUERY_RE.test(qEff) || CALIBER_QUERY_RE.test(v.text);
    variants.push({ qEff, terms, isCaliber, bonus: v.bonus });
  }

  const scored: Array<{ item: MarketItem; score: number }> = [];
  // Stable sorting preserves catalog order for equal scores, including at the cutoff.
  // After each batch, discarded candidates cannot enter the top K in later batches.
  const k = Number.isInteger(limit) && limit > 0 ? limit : Infinity;
  const byScore = (a: { score: number }, b: { score: number }) => b.score - a.score;
  let cutoff = -Infinity;
  const keep = (item: MarketItem, score: number) => {
    if (score <= cutoff) return;
    scored.push({ item, score });
    if (scored.length >= 2 * k) {
      scored.sort(byScore);
      scored.length = k;
      cutoff = scored[k - 1].score;
    }
  };

  for (const it of items) {
    if (filterCategory && it.category !== category) continue;
    const row = searchText(it);
    let best: number | null = null;
    for (const v of variants) {
      const sc = scoreMarketCandidate(
        it,
        v.qEff,
        v.terms,
        v.isCaliber,
        row.nameL,
        row.shortL,
        row.slugL,
        row.hay
      );
      if (sc !== null) {
        const total = sc + v.bonus;
        if (best === null || total > best) best = total;
      }
    }

    if (best !== null) {
      keep(it, best);
    }
  }

  // BUG-13: light fuzzy fallback (phonetic RU->LAT for queries like «ледх» -> «ledx» + edit distance ≤ 1 for terms ≥ 5 chars)
  // only when the exact pass returned 0 results.
  if (scored.length === 0) {
    const translitQ = normalizeSearch(transliterateRuToLat(qCore));
    const translitTerms = translitQ.split(/\s+/).filter(Boolean);
    const hasTranslit = translitQ.length > 0 && translitQ !== qCore;
    const hasLongTerm = variants.some((v) => v.terms.some((t) => t.length >= 5));

    if (hasTranslit || hasLongTerm) {
      for (const it of items) {
        if (filterCategory && it.category !== category) continue;
        const row = searchText(it);
        let best: number | null = null;
        if (hasTranslit) {
          const sc = scoreMarketCandidate(
            it,
            translitQ,
            translitTerms,
            rawStrip.hadAmmoIntent || CALIBER_QUERY_RE.test(translitQ),
            row.nameL,
            row.shortL,
            row.slugL,
            row.hay,
            false
          );
          if (sc !== null) best = sc - 10;
        }
        if (hasLongTerm) {
          for (const v of variants) {
            if (!v.terms.some((t) => t.length >= 5)) continue;
            const sc = scoreMarketCandidate(
              it,
              v.qEff,
              v.terms,
              v.isCaliber,
              row.nameL,
              row.shortL,
              row.slugL,
              row.hay,
              true
            );
            if (sc !== null) {
              const total = sc + v.bonus;
              if (best === null || total > best) best = total;
            }
          }
        }
        if (best !== null) {
          keep(it, best);
        }
      }
    }
  }

  scored.sort(byScore);
  return scored.slice(0, limit).map((s) => s.item);
}

export interface CaliberAmmoGroup {
  caliberLabel: string;
  items: MarketItem[];
}

export function groupAmmoByCaliber(items: MarketItem[]): CaliberAmmoGroup[] {
  const byCal = new Map<string, MarketItem[]>();
  for (const it of items) {
    if (!it.ammo) continue;
    const label = it.ammo.caliberLabel;
    const arr = byCal.get(label);
    if (arr) arr.push(it);
    else byCal.set(label, [it]);
  }

  for (const arr of byCal.values()) {
    arr.sort((a, b) => (a.ammo?.rank ?? 999) - (b.ammo?.rank ?? 999));
  }

  const orderIdx = new Map(POPULAR_CALIBERS.map((c, idx) => [c, idx]));
  return [...byCal.entries()]
    .map(([caliberLabel, list]) => ({ caliberLabel, items: list }))
    .sort((a, b) => {
      const ia = orderIdx.get(a.caliberLabel);
      const ib = orderIdx.get(b.caliberLabel);
      if (ia !== undefined && ib !== undefined) return ia - ib;
      if (ia !== undefined) return -1;
      if (ib !== undefined) return 1;
      return a.caliberLabel.localeCompare(b.caliberLabel, "ru");
    });
}

/** Compact caliber key for matching: «7.62×39» / «7.62x54р» → «762x39» / «762x54r». */
function caliberKey(raw: string): string {
  const norm = normalizeSearch(raw).replace(/54р(?=$|[\s.,/-])/g, "54r");
  return cyrillicHomoglyphToLatin(norm).replace(/[.\s]/g, "");
}

const CALIBER_TOKEN_RE = /^(\.?\d+([.,]\d+)?([x×х]\d+[a-zа-я]*)?|\d+\/\d+)$/i;
const CALIBER_SECOND_NUM_RE = /^\d+[a-zа-я]*$/i;
const CALIBER_SECOND_SUFFIX_RE = /^[a-zа-я]{2,6}$/i;

export interface AmmoTopQuery {
  /** Compact caliber key of the request (e.g. «762» for «top 7.62»). */
  caliberKey: string;
  /** Raw caliber text from the query. */
  caliberText: string;
}

/**
 * Detects «top 7.62» / «топ 5.45» / «патроны .300 blk» / «топ 7.62 51» / «лучшие 12/70» / «njg 7.62».
 * Returns null unless the query is top/ammo intent word(s) + one- or two-word caliber token.
 */
export function parseAmmoTopQuery(query: string): AmmoTopQuery | null {
  const tokens = normalizeSearch(query).split(/\s+/).filter(Boolean);
  if (tokens.length < 2) return null;
  let topIntent = false;
  const rest: string[] = [];
  for (const t of tokens) {
    const swapped = swapKeyboardLayout(t);
    if (TOP_INTENT_TOKENS.has(t) || TOP_INTENT_TOKENS.has(swapped)) topIntent = true;
    else if (isFillerToken(t)) continue;
    else rest.push(t);
  }
  if (!topIntent || rest.length < 1 || rest.length > 2) return null;

  let cal: string;
  if (rest.length === 1) {
    cal = rest[0].replace(",", ".");
    if (!CALIBER_TOKEN_RE.test(cal) || !/\d/.test(cal)) return null;
  } else {
    const first = rest[0].replace(",", ".");
    const second = rest[1].replace(",", ".");
    if (!CALIBER_TOKEN_RE.test(first) || !/\d/.test(first)) return null;
    if (CALIBER_SECOND_NUM_RE.test(second) && !/[x×х/]/.test(first)) {
      const sep = (first === "12" || first === "20") && second === "70" ? "/" : "x";
      cal = `${first}${sep}${second}`;
    } else if (CALIBER_SECOND_SUFFIX_RE.test(second)) {
      cal = `${first} ${second}`;
    } else {
      return null;
    }
  }
  return { caliberKey: caliberKey(cal), caliberText: cal };
}

/**
 * «top 7.62» → ammo blocks grouped by caliber (7.62×39, 7.62×51, 7.62×54R, 7.62×25 TT …),
 * each sorted by ammo rank and limited to TOP-N (default 10). null = not a top-caliber query.
 */
export function searchAmmoTopBlocks(
  items: MarketItem[],
  query: string,
  perCaliber = 10
): CaliberAmmoGroup[] | null {
  const parsed = parseAmmoTopQuery(query);
  if (!parsed) return null;
  const key = parsed.caliberKey;
  const matching = items.filter((it) => {
    if (!it.ammo) return false;
    const ck = caliberKey(it.ammo.caliberLabel);
    // Prefix match on the compact key, also after a leading dot (« .300 BLK» ↔ «300»).
    return ck.startsWith(key) || ck.replace(/^\./, "").startsWith(key.replace(/^\./, ""));
  });
  if (matching.length === 0) return null;
  return groupAmmoByCaliber(matching).map((g) => ({
    caliberLabel: g.caliberLabel,
    items: g.items.slice(0, Math.max(1, perCaliber)),
  }));
}
