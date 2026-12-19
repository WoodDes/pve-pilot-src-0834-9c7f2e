import {useEffect,useMemo,useState} from "react";
import type {MarketCatalog,QuestProgress,CatalogFreshnessEntry} from "../types/models";
import {economyContext,profitLens,type Barter} from "../lib/hideoutProfit";
import {rub,useEconomyProfile} from "../lib/economyState";
import {readBarterSlice} from "../lib/tauriBridge";
export function ProfitLens({market,progress,traders,freshness}:{market:MarketCatalog;progress:QuestProgress;traders?:Record<string,number>;freshness?:CatalogFreshnessEntry}){
 const {value,error}=useEconomyProfile(progress,false);
 const [cache,setCache]=useState<{updatedAt:string;barters:Barter[]}|null>(null),[failure,setFailure]=useState(""),[all,setAll]=useState(false),[term,setTerm]=useState(""),[limit,setLimit]=useState(60);
 useEffect(()=>{let alive=true;void readBarterSlice().then(v=>{if(alive)setCache(v)}).catch(e=>{if(alive)setFailure(String(e))});return()=>{alive=false}},[market.updatedAt]);
 const c=useMemo(()=>economyContext(market,progress.playerLevel,traders??{},value?.prefs.levels??{},Date.now(),freshness?.state==="fresh"),[market,progress.playerLevel,traders,value,freshness]);
 const age=Date.now()-Date.parse(cache?.updatedAt??""),barterFresh=Number.isFinite(age)&&age>=-300000&&age<=86400000;
 const rows=useMemo(()=>value?profitLens(c,barterFresh?cache?.barters??[]:[],progress.completedQuestIds):[],[c,cache,barterFresh,progress.completedQuestIds,value]);
 const list=rows.filter(r=>(all||(r.profit??0)>0)&&r.name.toLocaleLowerCase().includes(term.toLocaleLowerCase()));
 return <section className="economy-page"><header><small>ЭКОНОМИКА PvE / 02</small><h2>Profit Lens · торговец → барахолка</h2><p>Прибыль после комиссии. Непроверенные ингредиенты, квестовые условия и устаревшие цены не попадают в выгодные сделки. Без указанного LL предполагается только LL1.</p></header>
 {!c.fresh&&<p role="status">Цены отсутствуют или устарели. Рекомендаций нет.</p>}
 {failure||error?<p role="alert">{failure||error}</p>:!cache||!value?<p role="status">Читаю локальные данные…</p>:!barterFresh&&<p>Нет актуального кэша бартеров. Денежные предложения считаются отдельно.</p>}
 <div className="economy-controls"><label>Найти предмет <input className="input" placeholder="Название" value={term} onChange={e=>setTerm(e.target.value)}/></label><label><input type="checkbox" checked={all} onChange={e=>setAll(e.target.checked)}/> Все варианты, включая ограничения</label><span>Показано {Math.min(list.length,limit)} из {list.length}</span></div>
 <div className="table-wrap"><table className="price-table"><thead><tr><th>Предмет</th><th>Источник</th><th>Затраты</th><th>Комиссия</th><th>Прибыль</th></tr></thead><tbody>{list.slice(0,limit).map(r=><tr key={r.id} data-deal={r.id}><td>{r.name}{r.reason&&<small>{r.reason}</small>}</td><td>{r.source}</td><td>{rub(r.cost)}</td><td>{rub(r.fee)}</td><td><b>{rub(r.profit)}</b></td></tr>)}</tbody></table>{!list.length&&<p>Подходящих предложений нет.</p>}{list.length>limit&&<button className="btn" onClick={()=>setLimit(n=>n+60)}>Показать ещё</button>}</div></section>;
}
