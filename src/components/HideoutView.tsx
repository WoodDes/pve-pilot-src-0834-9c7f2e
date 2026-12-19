import {useMemo,useState} from "react";
import type {CatalogFreshnessEntry,ItemProject,MarketCatalog,QuestProgress} from "../types/models";
import {calculateCraft,economyContext,fuelPerHour} from "../lib/hideoutProfit";
import {rub,useEconomyProfile} from "../lib/economyState";
export function HideoutView({crafts,market,progress,traders,freshness}:{crafts:ItemProject[];market:MarketCatalog;progress:QuestProgress;traders?:Record<string,number>;freshness?:CatalogFreshnessEntry}){
 const {value,error}=useEconomyProfile(progress,true);
 const [duration,setDuration]=useState(""),[search,setSearch]=useState(""),[limit,setLimit]=useState(60);
 const c=useMemo(()=>economyContext(market,progress.playerLevel,traders??{},value?.prefs.levels??{},Date.now(),freshness?.state==="fresh"),[market,progress.playerLevel,traders,value,freshness]);
 const fuel=fuelPerHour(c,Number(duration));
 const rows=useMemo(()=>value?crafts.map(p=>calculateCraft(p,c,value.stock,fuel)).sort((a,b)=>(b.perHour??-Infinity)-(a.perHour??-Infinity)):[],[crafts,c,value,fuel]);
 const list=rows.filter(r=>r.name.toLocaleLowerCase().includes(search.toLocaleLowerCase()));
 return <section className="page-container economy-page"><header><small>ЭКОНОМИКА PvE / 01</small><h1 className="page-title">Убежище · прибыль крафтов</h1><p>Полная себестоимость, даже если ингредиенты уже в схроне. Топливо относится к одному крафту; параллельные производства не делят расход.</p></header>
 <div className="economy-controls"><label>Часов на полную металлическую канистру <input className="input" placeholder="Фактические часы" type="number" min="0.01" step="0.1" value={duration} onChange={e=>setDuration(e.target.value)}/></label><span>Топливо: <b>{rub(fuel)}/ч</b> · оценка по цене канистры</span><label>Поиск крафта <input className="input" placeholder="Название" value={search} onChange={e=>setSearch(e.target.value)}/></label></div>
 <p>Уровни модулей и запасы берутся из «Нужных предметов». Длительность из каталога; число GPU и персональные бонусы не вычисляются. Введите собственную длительность полной канистры. Торговая комиссия для стандартного предмета.</p>
 {error?<p role="alert">{error}</p>:!value?<p role="status">Загрузка локальных остатков…</p>:!crafts.length?<p>В локальном каталоге нет крафтов. Обновите данные обычной синхронизацией.</p>:<div className="table-wrap"><table className="price-table"><thead><tr><th>Производство</th><th>Продажа / комиссия</th><th>Топливо</th><th>Прибыль</th><th>₽/ч</th><th>Что докупить</th></tr></thead><tbody>{list.slice(0,limit).map(r=><tr key={r.id} data-craft={r.id}><td>{r.name}{r.reason&&<small>{r.reason}</small>}</td><td>{r.channel??"—"}<small>{rub(r.fee)}</small></td><td>{rub(r.fuelCost)}</td><td>{rub(r.profit)}</td><td><b>{rub(r.perHour)}</b></td><td>{r.missing.map(x=><small key={x.id}>{x.name} ×{x.count}{x.fir?" · FiR "+x.fir:""}</small>)}{!r.missing.length&&"Ничего"}</td></tr>)}</tbody></table>{list.length>limit&&<button className="btn" onClick={()=>setLimit(n=>n+60)}>Показать ещё</button>}</div>}</section>;
}
