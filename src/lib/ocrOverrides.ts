import type { OcrConfidence, OcrOverride, OcrOverrideEdit } from "../types/models";

export const MAX_OCR_BYTES = 256 * 1024;

export function formatOcrConfidence(confidence: OcrConfidence) {
  const label = { high: "высокая", medium: "средняя", low: "низкая" }[confidence.level];
  return label + " " + Math.round(confidence.score * 100) + "%";
}

// Keep this and the dictionary keys in pilot-core/ocr_overrides.rs in sync.
const CONFUSABLES: Record<string, string> = {
  ё: "е",
  a: "а",
  e: "е",
  o: "о",
  p: "р",
  c: "с",
  x: "х",
  y: "у",
  k: "к",
  m: "м",
  t: "т",
  h: "н",
  b: "в",
};

export function normForMatch(s: string, fold: boolean): string {
  let out = "";
  let prevSpace = true;
  for (const ch of s.toLowerCase()) {
    const c = fold ? (CONFUSABLES[ch] ?? ch) : ch === "ё" ? "е" : ch;
    if (/[\p{L}\p{N}]/u.test(c)) {
      out += c;
      prevSpace = false;
    } else if (!prevSpace) {
      out += " ";
      prevSpace = true;
    }
  }
  return out.trim();
}

export function stripNoise(raw: string): string {
  let s = raw.trim().replace(/^[^\p{L}\p{N}("]+/u, "").trim();
  const prefixes = [
    "EXFIL",
    "EXIT",
    "ВЫХОД",
    "ВЫХ0Д",
    "ПЕРЕХОД НА ",
    "ПЕРЕХОД ",
    "TRANSIT TO ",
    "TRANSIT ",
  ];
  const up = s.toUpperCase();
  for (const p of prefixes) {
    if (up.startsWith(p)) {
      const rest = s.slice(p.length).trimStart();
      const suffix = rest.replace(/^\d+/, "");
      const afterSlot = !/^\p{L}/u.test(suffix) ? suffix : rest;
      const trimmed = afterSlot.replace(/^[:\-.) ]+/, "");
      if (trimmed) s = trimmed;
      break;
    }
  }
  const tokens = s.split(/\s+/);
  while (tokens.length > 0) {
    const last = tokens[tokens.length - 1];
    const clean = last.replace(/^[?()]+|[?()]+$/g, "");
    if ((clean.includes(":") && /^[\d:]+$/.test(clean)) || /^\?+$/.test(last)) {
      tokens.pop();
    } else {
      break;
    }
  }
  return tokens
    .join(" ")
    .replace(/3[Бб]-/g, "ЗБ-")
    .replace(/3[Бб] /g, "ЗБ ");
}

export function aliasKey(rule: Pick<OcrOverride, "kind" | "alias">) {
  return normForMatch(rule.kind === "item" ? rule.alias : stripNoise(rule.alias), true);
}

export const validField = (value: unknown): value is string =>
  typeof value === "string" && !!value && value.trim() === value &&
  Array.from(value).length <= 128 && !/\p{Cc}/u.test(value);

export function validateOcrOverrides(data: unknown): asserts data is OcrOverride[] {
  if (!Array.isArray(data) || data.length > 500) throw new Error("В словаре допускается до 500 исправлений");
  const seen = new Set<string>();
  for (const rule of data) {
    if (!rule || typeof rule !== "object" || !["item", "extract", "transit"].includes(rule.kind)
      || Object.keys(rule).some(k => !["kind", "alias", "mapKey", "targetId"].includes(k))) {
      throw new Error("Некорректное исправление OCR");
    }
    if (!validField(rule.alias) || !validField(rule.targetId)) {
      throw new Error("Заполните текст OCR и цель, до 128 символов в каждом поле");
    }
    if (rule.kind === "item" ? rule.mapKey != null : !validField(rule.mapKey)) {
      throw new Error("Карта нужна только для выхода или перехода");
    }
    const key = aliasKey(rule);
    if (!/\p{L}/u.test(key) || (key.match(/[\p{L}\p{N}]/gu)?.length ?? 0) < 2) {
      throw new Error("Введите хотя бы два знака OCR, включая букву");
    }
    const scoped = JSON.stringify([rule.mapKey, key]);
    if (seen.has(scoped)) throw new Error("Для такого текста OCR уже есть исправление");
    seen.add(scoped);
  }
  if (new TextEncoder().encode(JSON.stringify(data, null, 2)).length > MAX_OCR_BYTES) {
    throw new Error("Размер словаря превышает 256 КиБ");
  }
}

export function editOcrOverrides(rules: OcrOverride[], { previous, overrides }: OcrOverrideEdit) {
  const result = rules.slice();
  let insert = result.length;
  for (const old of previous) {
    const index = result.findIndex(row => row.kind === old.kind && row.alias === old.alias &&
      row.targetId === old.targetId && (row.mapKey ?? null) === (old.mapKey ?? null));
    if (index < 0) throw new Error("Правило OCR уже изменено. Откройте словарь заново.");
    result.splice(index, 1);
    insert = Math.min(insert, index);
  }
  result.splice(insert, 0, ...overrides);
  validateOcrOverrides(result);
  return result;
}
