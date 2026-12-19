import type { MapHoldOriginRect, MapPinButton } from "../types/models";

/** Physical `H` (`Р` in Russian layout), PS/2 set-1 scancode. */
export const DEFAULT_MAP_HOLD_SCAN = 0x23;
export const DEFAULT_MAP_HOLD_DELAY_MS = 800;
export const MIN_MAP_HOLD_DELAY_MS = 700;
export const MAX_MAP_HOLD_DELAY_MS = 1000;
export const ESCAPE_MAP_HOLD_SCAN = 0x01;

const RESERVED_SCANS = new Set<number>([
  0,
  ESCAPE_MAP_HOLD_SCAN,
  0x1d, // LCtrl
  0x2a, // LShift
  0x36, // RShift
  0x38, // LAlt
  0x57, // F11 (EFT screenshot)
  0xe01d, // RCtrl
  0xe038, // RAlt
  0xe05b, // LWin
  0xe05c, // RWin
]);

export function isReservedMapHoldScan(scan: number): boolean {
  if (!Number.isInteger(scan) || scan <= 0 || scan > 0xffff) return true;
  return RESERVED_SCANS.has(scan);
}

export function sanitizeMapHoldScan(scan: number | undefined | null): number {
  if (typeof scan !== "number" || !Number.isFinite(scan)) {
    return DEFAULT_MAP_HOLD_SCAN;
  }
  const int = Math.trunc(scan);
  return isReservedMapHoldScan(int) ? DEFAULT_MAP_HOLD_SCAN : int;
}

export function clampMapHoldDelay(delayMs: number | undefined | null): number {
  if (typeof delayMs !== "number" || !Number.isFinite(delayMs) || delayMs === 0) {
    return DEFAULT_MAP_HOLD_DELAY_MS;
  }
  return Math.max(MIN_MAP_HOLD_DELAY_MS, Math.min(MAX_MAP_HOLD_DELAY_MS, Math.round(delayMs)));
}

export function normalizeMapPinButton(value: unknown): MapPinButton {
  if (value === "right") return "right";
  if (value === "none") return "none";
  return "left";
}

export interface MapHoldKeyPreset {
  scan: number;
  label: string;
  conflictHint?: string;
}

export const MAP_HOLD_PRESET_KEYS: readonly MapHoldKeyPreset[] = [
  { scan: 0x23, label: "H (Р)" },
  { scan: 0x24, label: "J (О)" },
  { scan: 0x25, label: "K (Л)" },
  { scan: 0x26, label: "L (Д)", conflictHint: "тактический блок в EFT" },
  { scan: 0x22, label: "G (П)", conflictHint: "бросок гранаты в EFT" },
  { scan: 0x32, label: "M (Ь)", conflictHint: "открывает внутриигровую карту в EFT" },
  { scan: 0x31, label: "N (Т)", conflictHint: "ПНВ / забрало в EFT" },
  { scan: 0x30, label: "B (И)", conflictHint: "переключение режима огня" },
  { scan: 0x2f, label: "V (М)", conflictHint: "ближний бой" },
  { scan: 0x29, label: "` (Ё)" },
  { scan: 0x3a, label: "CapsLock", conflictHint: "свободный шаг / медленная ходьба" },
  { scan: 0x0f, label: "Tab", conflictHint: "инвентарь в EFT" },
  { scan: 0x3b, label: "F1" },
  { scan: 0x3c, label: "F2" },
  { scan: 0x3d, label: "F3" },
  { scan: 0x3e, label: "F4" },
  { scan: 0x3f, label: "F5" },
  { scan: 0x40, label: "F6" },
  { scan: 0x41, label: "F7" },
  { scan: 0x42, label: "F8" },
  { scan: 0x43, label: "F9" },
  { scan: 0x44, label: "F10" },
  { scan: 0x58, label: "F12" },
];

const CODE_TO_SCAN: Readonly<Record<string, number>> = {
  Digit1: 0x02,
  Digit2: 0x03,
  Digit3: 0x04,
  Digit4: 0x05,
  Digit5: 0x06,
  Digit6: 0x07,
  Digit7: 0x08,
  Digit8: 0x09,
  Digit9: 0x0a,
  Digit0: 0x0b,
  Minus: 0x0c,
  Equal: 0x0d,
  Backspace: 0x0e,
  Tab: 0x0f,
  KeyQ: 0x10,
  KeyW: 0x11,
  KeyE: 0x12,
  KeyR: 0x13,
  KeyT: 0x14,
  KeyY: 0x15,
  KeyU: 0x16,
  KeyI: 0x17,
  KeyO: 0x18,
  KeyP: 0x19,
  BracketLeft: 0x1a,
  BracketRight: 0x1b,
  KeyA: 0x1e,
  KeyS: 0x1f,
  KeyD: 0x20,
  KeyF: 0x21,
  KeyG: 0x22,
  KeyH: 0x23,
  KeyJ: 0x24,
  KeyK: 0x25,
  KeyL: 0x26,
  Semicolon: 0x27,
  Quote: 0x28,
  Backquote: 0x29,
  Backslash: 0x2b,
  KeyZ: 0x2c,
  KeyX: 0x2d,
  KeyC: 0x2e,
  KeyV: 0x2f,
  KeyB: 0x30,
  KeyN: 0x31,
  KeyM: 0x32,
  Comma: 0x33,
  Period: 0x34,
  Slash: 0x35,
  Space: 0x39,
  CapsLock: 0x3a,
  F1: 0x3b,
  F2: 0x3c,
  F3: 0x3d,
  F4: 0x3e,
  F5: 0x3f,
  F6: 0x40,
  F7: 0x41,
  F8: 0x42,
  F9: 0x43,
  F10: 0x44,
  F12: 0x58,
  Home: 0xe047,
  PageUp: 0xe049,
  End: 0xe04f,
  PageDown: 0xe051,
  Insert: 0xe052,
  Delete: 0xe053,
};

const SCAN_LABELS = new Map<number, string>([
  ...MAP_HOLD_PRESET_KEYS.map((p): [number, string] => [p.scan, p.label]),
  [0x02, "1"],
  [0x03, "2"],
  [0x04, "3"],
  [0x05, "4"],
  [0x06, "5"],
  [0x07, "6"],
  [0x08, "7"],
  [0x09, "8"],
  [0x0a, "9"],
  [0x0b, "0"],
  [0x0c, "-"],
  [0x0d, "="],
  [0x0e, "Backspace"],
  [0x10, "Q (Й)"],
  [0x11, "W (Ц)"],
  [0x12, "E (У)"],
  [0x13, "R (К)"],
  [0x14, "T (Е)"],
  [0x15, "Y (Н)"],
  [0x16, "U (Г)"],
  [0x17, "I (Ш)"],
  [0x18, "O (Щ)"],
  [0x19, "P (З)"],
  [0x1a, "[ (Х)"],
  [0x1b, "] (Ъ)"],
  [0x1e, "A (Ф)"],
  [0x1f, "S (Ы)"],
  [0x20, "D (В)"],
  [0x21, "F (А)"],
  [0x27, "; (Ж)"],
  [0x28, "' (Э)"],
  [0x2b, "\\"],
  [0x2c, "Z (Я)"],
  [0x2d, "X (Ч)"],
  [0x2e, "C (С)"],
  [0x33, ", (Б)"],
  [0x34, ". (Ю)"],
  [0x35, "/"],
  [0x39, "Space"],
  [0xe047, "Home"],
  [0xe049, "PageUp"],
  [0xe04f, "End"],
  [0xe051, "PageDown"],
  [0xe052, "Insert"],
  [0xe053, "Delete"],
]);

export function keyboardCodeToScanCode(code: string): number | null {
  const scan = CODE_TO_SCAN[code];
  if (scan === undefined || isReservedMapHoldScan(scan)) {
    return null;
  }
  return scan;
}

export function formatMapHoldKeyLabel(scan: number): string {
  const normalized = sanitizeMapHoldScan(scan);
  const label = SCAN_LABELS.get(scan);
  if (label) return label;
  if (scan !== normalized) return SCAN_LABELS.get(normalized) ?? "H (Р)";
  return `0x${scan.toString(16).toUpperCase().padStart(2, "0")}`;
}

export function getMapHoldKeyPresetConflict(scan: number): string | null {
  return MAP_HOLD_PRESET_KEYS.find((p) => p.scan === scan)?.conflictHint ?? null;
}

export function formatMapPinButtonLabel(button: MapPinButton): string {
  if (button === "right") return "ПКМ";
  if (button === "none") return "Отключено";
  return "ЛКМ";
}

export interface ContinuousTransformResult {
  top: number;
  right: number;
  bottom: number;
  left: number;
  dx: number;
  dy: number;
  scale: number;
}

export interface ContinuousViewMatch {
  miniZoom: number;
  expandedZoom: number;
  miniCenterInFull: { x: number; y: number };
}

/**
 * Computes exact GPU `clip-path` insets and `translate3d + scale` transform so Frame 0 of expand
 * (and the final frame of collapse) matches the mini-map's exact zoom and screen position
 * pixel-for-pixel with zero size pop or jump.
 */
export function computeContinuousMapTransform(
  rect: MapHoldOriginRect,
  stageW: number,
  stageH: number,
  viewMatch?: ContinuousViewMatch | null
): ContinuousTransformResult {
  const w = Math.max(1, stageW || rect.targetWidth);
  const h = Math.max(1, stageH || rect.targetHeight);
  const sx = rect.targetWidth > 0 ? w / rect.targetWidth : 1;
  const sy = rect.targetHeight > 0 ? h / rect.targetHeight : 1;
  const left = Math.max(0, rect.left * sx);
  const top = Math.max(0, rect.top * sy);
  const right = Math.max(0, rect.right * sx);
  const bottom = Math.max(0, rect.bottom * sy);
  const cardW = Math.max(1, w - left - right);
  const cardH = Math.max(1, h - top - bottom);
  const cardCx = left + cardW * 0.5;
  const cardCy = top + cardH * 0.5;

  if (
    viewMatch &&
    Number.isFinite(viewMatch.miniZoom) &&
    Number.isFinite(viewMatch.expandedZoom) &&
    Number.isFinite(viewMatch.miniCenterInFull.x) &&
    Number.isFinite(viewMatch.miniCenterInFull.y)
  ) {
    const rawScale = Math.pow(2, viewMatch.miniZoom - viewMatch.expandedZoom);
    if (Number.isFinite(rawScale) && rawScale > 0) {
      const scale = Math.max(0.15, Math.min(3.0, rawScale));
      const dx = cardCx - w * 0.5 - (viewMatch.miniCenterInFull.x - w * 0.5) * scale;
      const dy = cardCy - h * 0.5 - (viewMatch.miniCenterInFull.y - h * 0.5) * scale;
      return { top, right, bottom, left, dx, dy, scale };
    }
  }

  const scale = Math.max(0.18, Math.min(1, Math.min(cardW / w, cardH / h)));
  return {
    top,
    right,
    bottom,
    left,
    dx: cardCx - w * 0.5,
    dy: cardCy - h * 0.5,
    scale,
  };
}
