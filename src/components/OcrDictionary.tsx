import { useEffect, useMemo, useState } from "react";
import type { CatalogMap, MarketItem, OcrOverride, OcrOverrideEdit, RecentOcrLine } from "../types/models";
import type { ProgressQueue } from "../lib/progressQueue";
import { aliasKey } from "../lib/ocrOverrides";
import { getOcrOverrides, saveOcrOverrides, getRecentOcr, listenRecentOcr } from "../lib/tauriBridge";

type Sources = { maps: CatalogMap[]; items: Pick<MarketItem, "id" | "name">[] };
const labels = { item: "Предмет", extract: "Выход", transit: "Переход" };

export function OcrDictionary({ maps, items, writes }: Sources & { writes: ProgressQueue }) {
  const [rules, setRules] = useState<OcrOverride[] | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [open, setOpen] = useState(false);
  const [recent, setRecent] = useState<RecentOcrLine[]>([]);
  const [recentError, setRecentError] = useState("");
  useEffect(() => {
    if (!open) return;
    let active = true;
    let request = 0;
    let unsubscribe: (() => void) | undefined;
    const refresh = () => {
      const id = ++request;
      void getRecentOcr().then(lines => {
        if (active && id === request) { setRecent(lines); setRecentError(""); }
      }).catch(err => {
        if (active && id === request) setRecentError("Не удалось получить последние строки. " + String(err));
      });
    };
    void listenRecentOcr(refresh).then(off => {
      if (!active) { off(); return; }
      unsubscribe = off;
      refresh();
    }).catch(err => { if (active) setRecentError("Нет обновлений OCR. " + String(err)); });
    return () => { active = false; unsubscribe?.(); };
  }, [open]);
  useEffect(() => {
    let active = true;
    setError("");
    void writes.run(getOcrOverrides).then(data => {
      if (active) setRules(data);
    }).catch(err => {
      if (active) setError("Не удалось открыть словарь. " + String(err));
    });
    return () => { active = false; };
  }, [writes, attempt]);

  async function save({ overrides, previous }: OcrOverrideEdit) {
    setError("");
    setBusy(true);
    try {
      const updated = await writes.write(() => saveOcrOverrides(overrides, previous), "ocr");
      setRules(updated);
      return true;
    } catch (err) {
      setError("Исправления не сохранены. " + String(err));
      return false;
    } finally {
      setBusy(false);
    }
  }

  return <details className="ocr-dictionary" onToggle={e => setOpen(e.currentTarget.open)}>
    <summary>Словарь исправлений OCR{rules && " · " + rules.length}</summary>
    <p>Введите строку, которую распознаёт OCR, и выберите правильный результат из кэша.
      Например, «Кaбeль» или «Зав0д». Исправление действует со следующего сканирования.</p>
    {recentError && <div role="alert">{recentError}</div>}
    {rules ? <OcrDictionaryForm maps={maps} items={items} recent={open ? recent : undefined}
      rules={rules} onSave={save} error={error} busy={busy} />
      : error ? <div role="alert">{error}{" "}
        <button type="button" className="btn" onClick={() => setAttempt(a => a + 1)}>Повторить</button>
      </div> : <span role="status">Читаем словарь…</span>}
  </details>;
}

interface FormProps extends Sources {
  recent?: RecentOcrLine[];
  rules: OcrOverride[];
  busy: boolean;
  error: string;
  onSave: (edit: OcrOverrideEdit) => Promise<boolean>;
}

type Names = (kind: OcrOverride["kind"], mapKey?: string | null) => Map<string, string> | undefined;

function RecentRow({ line, mapName, names, disabled, onChoose }: {
  line: RecentOcrLine; mapName?: string; names: Names; disabled: boolean; onChoose: (rule: OcrOverride) => void;
}) {
  const [search, setSearch] = useState<string | null>(null);
  const { alias, kind, mapKey, targetId, score } = line;
  const suggestion = targetId && names(kind, mapKey)?.get(targetId);
  const choose = (kind: OcrOverride["kind"], id: string) =>
    onChoose({ kind, alias, targetId: id, ...(mapKey ? { mapKey } : {}) });
  const results: OcrOverride[] = [];
  if (search !== null) {
    const needle = search.trim().toLowerCase();
    const kinds: OcrOverride["kind"][] = mapKey ? ["extract", "transit"] : ["item"];
    for (const type of kinds) {
      for (const [id, name] of names(type, mapKey) ?? []) {
        if (results.length >= 12) break;
        if ((name + " " + id).toLowerCase().includes(needle)) results.push({ alias, kind: type, targetId: id });
      }
    }
  }
  return <li>
    <div>
      <span>{mapName ?? mapKey ?? "Предмет"} · {alias} · {score === null ? "нет совпадения" : Math.round(score * 100) + "%"}</span>
      <div className="ocr-dictionary-actions">
        {targetId && suggestion && <button className="btn btn-sm" type="button" disabled={disabled}
          onClick={() => choose(kind, targetId)}>Принять · {suggestion}</button>}
        <button className="btn btn-sm" type="button" disabled={disabled}
          onClick={() => setSearch(search === null ? "" : null)}>
          {search === null ? "Выбрать цель" : "Свернуть"}
        </button>
      </div>
      {search !== null && <>
        <input className="input" type="search" aria-label="Найти исправление" placeholder="Название или ID"
          value={search} onChange={e => setSearch(e.target.value)} />
        <div className="ocr-dictionary-actions">
          {!results.length && "Нет совпадений в кэше"}
          {results.map(option => <button className="btn btn-sm" type="button" disabled={disabled}
            key={option.kind + option.targetId} title={option.targetId} onClick={() => choose(option.kind, option.targetId)}>
            {labels[option.kind]} · {names(option.kind, mapKey)?.get(option.targetId)}
          </button>)}
        </div>
      </>}
    </div>
  </li>;
}

export function OcrDictionaryForm({ maps, items, rules, busy, error, onSave, recent }: FormProps) {
  const [editing, setEditing] = useState<number | null>(null);
  const [confirm, setConfirm] = useState<number | null>(null);
  const [kind, setKind] = useState<OcrOverride["kind"]>("item");
  const [mapKey, setMapKey] = useState(maps[0]?.normalizedName ?? "");
  const [alias, setAlias] = useState("");
  const [query, setQuery] = useState("");
  const [targetId, setTargetId] = useState("");
  const [invalid, setInvalid] = useState("");

  const itemNames = useMemo(() => new Map(items.map(item => [item.id, item.name])), [items]);
  const mapNames = useMemo(() => new Map(maps.map(map => [map.normalizedName, map.name])), [maps]);
  const targets = useMemo(() => {
    const choices = new Map<string, Map<string, string>>();
    for (const map of maps) {
      choices.set("extract:" + map.normalizedName, new Map(map.extracts.map(e => [e.id, e.name])));
      choices.set("transit:" + map.normalizedName, new Map(map.transits.map(t =>
        [t.id, t.description || t.to?.name || t.descriptionEn || t.toNameEn || t.id])));
    }
    return choices;
  }, [maps]);
  const names = (type: OcrOverride["kind"], key?: string | null) =>
    type === "item" ? itemNames : targets.get(type + ":" + key);
  const options = names(kind, mapKey);
  const visible = useMemo(() => {
    const needle = query.trim().toLowerCase();
    const result = [];
    for (const [id, name] of options ?? []) {
      if ((name + " " + id).toLowerCase().includes(needle)) result.push([id, name]);
      if (result.length === 60) break;
    }
    if (targetId && options?.has(targetId) && !result.some(([id]) => id === targetId)) {
      result.unshift([targetId, options.get(targetId)!]);
    }
    return result;
  }, [query, options, targetId]);

  function edit(index: number | null) {
    const rule = index === null ? null : rules[index];
    setEditing(index);
    setConfirm(null);
    setKind(rule?.kind ?? "item");
    setMapKey(rule?.mapKey ?? maps[0]?.normalizedName ?? "");
    setAlias(rule?.alias ?? "");
    setTargetId(rule?.targetId ?? "");
    setQuery("");
    setInvalid("");
  }

  async function apply(index: number | null, rule: OcrOverride | null) {
    setInvalid("");
    try {
      const previous = index === null ? [] : [rules[index]];
      if (await onSave({ previous, overrides: rule ? [rule] : [] })) edit(null);
    } catch (err) {
      setInvalid(err instanceof Error ? err.message : String(err));
    }
  }

  return <div>
    {recent && <>
      <strong>Недавние строки OCR · {recent.length} из 10</strong>
      {!recent.length && <p>Нет неточных строк с начала сеанса.</p>}
      <ul>
        {recent.map(line => <RecentRow key={JSON.stringify([line.mapKey, line.alias])} line={line}
          mapName={line.mapKey ? mapNames.get(line.mapKey) : undefined} names={names} disabled={busy || editing !== null}
          onChoose={rule => {
            const key = aliasKey(rule);
            const old = rules.findIndex(old => (old.mapKey ?? null) === line.mapKey && aliasKey(old) === key);
            void apply(old < 0 ? null : old, rule);
          }} />)}
      </ul>
    </>}
    <form onSubmit={event => {
      event.preventDefault();
      if (busy || !options?.has(targetId)) return;
      void apply(editing, { kind, alias: alias.trim(), targetId, ...(kind === "item" ? {} : { mapKey }) });
    }}>
      <fieldset disabled={busy}>
        <label>Текст OCR
          <input className="input" required maxLength={128} value={alias}
            onChange={e => setAlias(e.target.value)} placeholder="Как распознал сканер" />
        </label>
        <label>Тип
          <select className="input" value={kind} onChange={e => {
            setKind(e.target.value as OcrOverride["kind"]); setTargetId(""); setQuery("");
          }}>
            {Object.entries(labels).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
          </select>
        </label>
        {kind !== "item" && <label>Карта
          <select className="input" value={mapKey} onChange={e => {
            setMapKey(e.target.value); setTargetId(""); setQuery("");
          }}>
            {!mapNames.has(mapKey) && <option value={mapKey}>Выберите карту</option>}
            {maps.map(map => <option key={map.normalizedName} value={map.normalizedName}>{map.name}</option>)}
          </select>
        </label>}
        <label>Поиск по названию или ID
          <input type="search" className="input" value={query} placeholder="Поиск в кэше" onChange={e => {
            setQuery(e.target.value); setTargetId("");
          }} />
        </label>
        <label>Правильный результат
          <select className="input" required value={targetId} onChange={e => setTargetId(e.target.value)}>
            <option value="">{visible.length ? "Выберите из списка" : "Совпадений в кэше нет"}</option>
            {visible.map(([id, name]) => <option key={id} value={id}>{name} · {id}</option>)}
          </select>
        </label>
        <div className="ocr-dictionary-actions">
          <button className="btn btn-primary" type="submit" disabled={!alias.trim() || !options?.has(targetId)}>
            {editing === null ? "Добавить" : "Сохранить"}
          </button>
          {editing !== null && <button type="button" className="btn" onClick={() => edit(null)}>Отмена</button>}
        </div>
      </fieldset>
    </form>
    {busy && <span role="status">Сохраняем…</span>}
    {(invalid || error) && <div role="alert">{invalid || error}</div>}
    <ul>
      {rules.map((rule, i) => (
        <li key={i}>
          <span>{labels[rule.kind]}{rule.mapKey && " · " + (mapNames.get(rule.mapKey) ?? rule.mapKey)}
            {" · "}{rule.alias} → {names(rule.kind, rule.mapKey)?.get(rule.targetId) ?? "Нет в кэше · " + rule.targetId}</span>
          <div className="ocr-dictionary-actions">
            {confirm === i ? <>
              <button type="button" className="btn btn-sm" disabled={busy}
                onClick={() => void apply(i, null)}>Подтвердить удаление</button>
              <button type="button" className="btn btn-sm" disabled={busy}
                onClick={() => setConfirm(null)}>Отмена</button>
            </> : <>
              <button type="button" className="btn btn-sm" disabled={busy || editing !== null}
                onClick={() => edit(i)}>Изменить</button>
              <button type="button" className="btn btn-sm" disabled={busy || editing !== null}
                onClick={() => setConfirm(i)}>Удалить</button>
            </>}
          </div>
        </li>
      ))}
    </ul>
  </div>;
}
