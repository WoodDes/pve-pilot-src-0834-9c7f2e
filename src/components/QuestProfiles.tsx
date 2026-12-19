import { useState } from "react";
import { listQuestProfiles } from "../lib/tauriBridge";
import type { ProfileSlot } from "../types/models";

const asDate = (wipe: number) => String(wipe).replace(/^(\d{4})(\d{2})(\d{2})$/, "$1-$2-$3");
const label = (slot: ProfileSlot) => `…${slot.profileId.slice(-8)} · с ${asDate(slot.wipe)}`;

export function QuestProfiles({ current, select }: {
  current?: ProfileSlot | null;
  select: (slot: ProfileSlot | null, copyLegacy: boolean) => Promise<void>;
}) {
  const [open, setOpen] = useState(false);
  const [slots, setSlots] = useState<ProfileSlot[]>([]);
  const [id, setId] = useState(current?.profileId ?? "");
  const [date, setDate] = useState(asDate(current?.wipe ?? 20240101));
  const [copy, setCopy] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const refresh = async () => {
    setOpen(true);
    setBusy(true);
    setCopy(false);
    setError("");
    try { setSlots(await listQuestProfiles()); }
    catch (err) { setError(String(err)); }
    finally { setBusy(false); }
  };
  const apply = async (slot: ProfileSlot | null) => {
    setBusy(true);
    setError("");
    try {
      await select(slot, !!slot && copy);
      setOpen(false);
    } catch (err) { setError(String(err)); }
    finally { setBusy(false); }
  };
  return <div className="profile-picker">
    <button type="button" className="btn btn-sm" aria-expanded={open} disabled={busy}
      onClick={() => open ? setOpen(false) : void refresh()}>
      {current ? `Профиль ${label(current)}` : "Выбрать профиль PvE"}
    </button>
    {!current && <span>Исходный журнал · сверка с логами приостановлена</span>}
    {open && <form className="profile-options" onSubmit={e => {
      e.preventDefault();
      void apply({ profileId: id.trim().toLowerCase(), wipe: Number(date.replaceAll("-", "")) });
    }}>
      <label>Из логов и сохранений <select className="input" aria-label="Найденные профили" disabled={busy}
        value={slots.findIndex(s => s.profileId === id && asDate(s.wipe) === date)}
        onChange={e => {
          const slot = slots[Number(e.target.value)];
          setId(slot?.profileId ?? "");
          if (slot) setDate(asDate(slot.wipe));
          setCopy(false);
        }}>
        <option value={-1}>{busy ? "Загрузка…" : "Указать вручную"}</option>
        {slots.map((s, i) => <option key={i} value={i}>{label(s)}</option>)}
      </select></label>
      <label>ID PvE <input className="input" required size={26} pattern="[a-fA-F0-9]{24}" value={id}
        placeholder="24 символа" onChange={e => { setId(e.target.value); setCopy(false); }} /></label>
      <label>Начало вайпа <input className="input" type="date" required min="2024-01-01" value={date}
        onChange={e => { setDate(e.target.value); setCopy(false); }} /></label>
      <label><input type="checkbox" checked={copy} onChange={e => setCopy(e.target.checked)} /> Скопировать исходный журнал в новый профиль</label>
      <button className="btn btn-primary" disabled={busy}>Открыть профиль</button>
      {current && <button type="button" className="btn" disabled={busy} onClick={() => void apply(null)}>Исходный журнал</button>}
      <small>Каждая дата создаёт отдельный журнал. После выбора нажмите «Сканировать логи PvE» для загрузки истории.</small>
      {error && <span role="alert">{error}</span>}
    </form>}
  </div>;
}
