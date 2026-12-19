import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { useEffect, useState } from "react";
import { Lock } from "lucide-react";
import {
  formatFleaSubtitle,
  formatRub,
  formatTraderBuy,
  getAmmoRankBadge,
  getFleaStatus,
} from "../lib/marketUtils";
import type { OcrToastPayload } from "../types/models";
import { formatOcrConfidence } from "../lib/ocrOverrides";

export function newestToast(prev: OcrToastPayload | null, next: OcrToastPayload) {
  return !prev || next.nonce > prev.nonce ? next : prev;
}

export function OcrToastApp() {
  const [payload, setPayload] = useState<OcrToastPayload | null>(null);

  useEffect(() => {
    document.body.style.background = "transparent";
    let cancelled = false;
    let unlisten: (() => void) | null = null;
    const apply = (next: OcrToastPayload | null) => {
      if (!cancelled && next) setPayload(prev => newestToast(prev, next));
    };
    // Subscribe before pulling the snapshot. An older reply cannot replace a newer event.
    void listen<OcrToastPayload>("ocr:toast-payload", ev => apply(ev.payload))
      .then(async fn => {
        if (cancelled) return fn();
        unlisten = fn;
        apply(await invoke<OcrToastPayload | null>("get_ocr_toast_payload"));
      }).catch(err => console.error("Toast initialization failed", err));

    return () => {
      cancelled = true;
      if (unlisten) unlisten();
    };
  }, []);

  return payload ? <OcrToastCard payload={payload} /> : null;
}

export function OcrToastCard({ payload }: { payload: OcrToastPayload }) {
  const item = payload.item ?? null;
  const badge = item ? getAmmoRankBadge(item) : null;
  const slots = item ? Math.max(1, item.width * item.height) : 1;
  const playerLevel = payload.playerLevel ?? 1;
  const durationMs = Math.max(1500, Math.min(20000, payload.durationMs ?? 4000));
  const flea = item ? getFleaStatus(item, playerLevel) : null;
  const fleaSub = item ? formatFleaSubtitle(item, true) : null;
  const buyLine = item ? formatTraderBuy(item.buyFromTrader) : null;

  return (
    <div className="ocr-toast-root">
      <div className="ocr-toast-card" key={payload.nonce}>
        {item ? (
          <>
            <div className="ocr-toast-head">
              <div className="ocr-toast-title">{item.name}</div>
              <span className="ocr-toast-slots">
                {item.width}×{item.height} ({slots} яч.)
                {payload.confidence && (
                  <strong className={"ocr-confidence " + payload.confidence.level}>
                    OCR · {formatOcrConfidence(payload.confidence)}
                  </strong>
                )}
              </span>
            </div>

            {(badge || flea) && (
              <div className="ocr-toast-badges">
                {badge && (
                  <div className="ocr-toast-ammo">
                    <span className={`ammo-rank-badge ${badge.tier}`}>
                      {badge.label}
                    </span>
                    <span>{badge.subLabel}</span>
                  </div>
                )}
                {flea && (
                  <span
                    className={`flea-lvl-badge ${
                      !flea.allowed
                        ? "banned"
                        : flea.locked
                          ? "locked"
                          : "unlocked"
                    }`}
                  >
                    {flea.locked && <Lock size={10} />}
                    {flea.allowed ? `Барахолка: ${flea.label}` : flea.label}
                  </span>
                )}
              </div>
            )}

            <div className="ocr-toast-prices">
              <div>
                <div className="ocr-toast-lbl">Барахолка (ср. 24ч)</div>
                <div className="ocr-toast-val">
                  {item.noFlea ? "Нет" : formatRub(item.fleaPrice)}
                </div>
                {fleaSub && <div className="ocr-toast-sub">{fleaSub}</div>}
              </div>
              <div>
                <div className="ocr-toast-lbl">₽ / слот</div>
                <div className="ocr-toast-val pps-value">
                  {formatRub(item.pricePerSlot)}
                </div>
              </div>
              <div>
                <div className="ocr-toast-lbl">
                  {item.bestTraderName ?? "Торговец"}
                </div>
                <div className="ocr-toast-val">
                  {formatRub(item.bestTraderPrice)}
                </div>
              </div>
            </div>
            {buyLine && (
              <div className="ocr-toast-buy">
                <span>Купить у торговца</span>
                <b>{buyLine}</b>
              </div>
            )}
            {payload.hint && <div className="ocr-toast-hint">{payload.hint}</div>}
          </>
        ) : (
          <>
            <div className="ocr-toast-title">{payload.queryText}</div>
            {payload.hint && <div className="ocr-toast-hint">{payload.hint}</div>}
          </>
        )}
        <div
          className="ocr-toast-timer"
          style={{ animationDuration: `${durationMs}ms` }}
        />
      </div>
    </div>
  );
}
