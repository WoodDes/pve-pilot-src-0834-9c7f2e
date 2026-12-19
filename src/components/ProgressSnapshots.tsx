import { useState } from "react";
import { createProgressSnapshot, listProgressSnapshots } from "../lib/tauriBridge";
import type { ProgressSnapshotInfo, QuestProgress } from "../types/models";

const formatDate = (raw: string) => {
  const date = new Date(raw);
  return Number.isNaN(date.getTime()) ? raw : date.toLocaleString("ru-RU");
};

export function ProgressSnapshots({ onRestore }: {
  onRestore: (snapshotId: string, confirmed: boolean) => Promise<QuestProgress>;
}) {
  const [open, setOpen] = useState(false);
  const [items, setItems] = useState<ProgressSnapshotInfo[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [confirming, setConfirming] = useState<string | null>(null);

  const refresh = async () => {
    setBusy(true);
    setError("");
    try {
      setItems(await listProgressSnapshots());
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const toggle = () => {
    setNotice("");
    setConfirming(null);
    if (open) setOpen(false);
    else {
      setOpen(true);
      void refresh();
    }
  };

  const create = async () => {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await createProgressSnapshot("Вручную");
      setItems(await listProgressSnapshots());
      setNotice("Снимок прогресса создан");
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const restore = async (id: string) => {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await onRestore(id, true);
      setConfirming(null);
      setItems(await listProgressSnapshots());
      setNotice("Прогресс восстановлен из снимка");
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  return <div className="snapshots-panel">
    <button type="button" className="btn btn-sm" aria-expanded={open} disabled={busy} onClick={toggle}>
      {open ? "Скрыть снимки прогресса" : "Снимки прогресса"}
    </button>
    {open && <div className="snapshot-options">
      <div className="snapshot-actions">
        <button type="button" className="btn btn-sm" disabled={busy} onClick={() => void create()}>Создать снимок</button>
        <span>Хранятся последние 10 снимков текущего профиля.</span>
      </div>
      {items.length === 0
        ? <small>{busy ? "Загрузка…" : "Снимков пока нет."}</small>
        : <ul className="snapshot-list">
          {items.map(snapshot => <li key={snapshot.id} className="snapshot-item">
            <div className="snapshot-meta">
              <span>{formatDate(snapshot.createdAt)}</span>
              <span>Ур. {snapshot.playerLevel}</span>
              <span>Квестов: {snapshot.questCount}</span>
              <span title={snapshot.reason}>{snapshot.reason}</span>
            </div>
            {confirming === snapshot.id
              ? <div className="snapshot-confirm">
                <span>Текущее состояние будет сохранено в отдельный снимок.</span>
                <button type="button" className="btn btn-sm btn-danger" disabled={busy}
                  onClick={() => void restore(snapshot.id)}>Подтвердить откат</button>
                <button type="button" className="btn btn-sm" disabled={busy}
                  onClick={() => setConfirming(null)}>Отмена</button>
              </div>
              : <button type="button" className="btn btn-sm" disabled={busy}
                onClick={() => { setConfirming(snapshot.id); setNotice(""); }}>Откатить</button>}
          </li>)}
        </ul>}
      {notice && <span role="status">{notice}</span>}
      {error && <span role="alert">{error}</span>}
    </div>}
  </div>;
}
