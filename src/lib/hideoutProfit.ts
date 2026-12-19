import type {ItemProject, ItemStock, MarketCatalog, MarketItem, WeaponCatalog} from "../types/models";
import {fleaFee} from "./fleaFee";

export const INTEL="5d484fdf654e7600691aadf8", FUEL="5d1b36a186f7742523398433", BITCOIN="59faff1d86f7746c51718c9c";
export type Barter=NonNullable<WeaponCatalog["barters"]>[number];
type Levels=Record<string,number>;
const hours24=86_400_000;
const positive=(n:unknown):n is number=>typeof n==="number"&&Number.isFinite(n)&&n>0;
const qty=(n:unknown):n is number=>positive(n)&&Number.isSafeInteger(n);
const nowish=(date:string|undefined|null,now:number)=>{const age=now-Date.parse(date??"");return Number.isFinite(age)&&age>=-300000&&age<=hours24};
const aliases:Record<string,string>={"54cb50c76803fa8b248b4571":"Прапор","54cb57776803fa99248b456e":"Терапевт","58330581ace78e27b8b10cee":"Лыжник","5935c25fb3acc3127c3d8cd9":"Миротворец","5a7c2eca46aef81a7ca2145d":"Механик","5ac3b934156ae10c4430e83c":"Барахольщик","5c0647fdd443bc2504c2d371":"Егерь","6617beeaa9cfa777ca915b7c":"Реф"};
export function traderName(id:string){return aliases[id]??id}
function hasLL(levels:Levels,id:string,threshold:number|null|undefined){
  const required=threshold??1,level=levels[id]??levels[traderName(id)]??1;
  return qty(required)&&qty(level)&&level>=required;
}
export function economyContext(market:MarketCatalog, level:number,traders:Levels,stations:Levels,now=Date.now(),fresh=true){
  return {byId:new Map(market.items.map(i=>[i.id,i])),fresh:fresh&&!market.source.startsWith("seed")&&nowish(market.updatedAt,now),now,level,traders,stations};
}
export type Economy=ReturnType<typeof economyContext>;
function flea(item:MarketItem|undefined,c:Economy){
  if (!c.fresh||!item||item.noFlea||item.isQuestItem||c.level<Math.max(15,item.minFleaLevel??15)||!positive(item.fleaPrice)) return null;
  if(item.lastScan&&!nowish(item.lastScan,c.now))return null;
  return item.fleaPrice;
}
function traderCost(item:MarketItem|undefined,c:Economy) {
  const o=item?.buyFromTrader;
  return c.fresh&&o&&!o.taskUnlock&&hasLL(c.traders,o.traderName,o.minTraderLevel)&&positive(o.priceRub)?o.priceRub:null;
}
export function acquisition(id:string,c:Economy):number|null {
  const i=c.byId.get(id),a=flea(i,c),b=traderCost(i,c);return a==null?b:b==null?a:Math.min(a,b);
}
function sell(item:MarketItem|undefined,n:number,c:Economy,onlyFlea:boolean){
  if(!item||!qty(n)||!c.fresh)return null;
  const price=flea(item,c), fee=price==null?null:fleaFee(item.basePrice??0,price,n,c.stations[INTEL]??0);
  const fleaSale=price!=null&&fee!=null?{net:price*n-fee,fee,channel:"Барахолка"}:null;
  const traderSale=!onlyFlea&&positive(item.bestTraderPrice)?{net:item.bestTraderPrice*n,fee:0,channel:"Торговец"}:null;
  return !fleaSale?traderSale:traderSale&&traderSale.net>fleaSale.net?traderSale:fleaSale;
}
export function fuelPerHour(c:Economy,hours:number){
  const can=acquisition(FUEL,c);return can!=null&&positive(hours)?can/hours:null;
}
export function calculateCraft(p:ItemProject,c:Economy,stock:ItemStock,fuel:number|null){
  const missing:{id:string;name:string;count:number;fir:number}[]=[];
  const req=new Map<string,{name:string;count:number;fir:number}>();
  let reason="";
  for(const r of p.requirements){
    if(!r.item?.id||!qty(r.count)){reason="Некорректный состав рецепта";continue}
    const g=req.get(r.item.id)??{name:r.item.name,count:0,fir:0};g.count+=r.count;if(r.foundInRaid)g.fir+=r.count;req.set(r.item.id,g);
  }
  let inputs=0;
  for(const [id,r] of req){
    const st=stock[id];const haveFir=Math.max(0,st?.fir??0),haveReg=Math.max(0,st?.regular??0);
    const fir=Math.max(0,r.fir-haveFir), gap=fir+Math.max(0,r.count-r.fir-haveReg-Math.max(0,haveFir-r.fir));
    if(gap)missing.push({id,name:r.name,count:gap,fir});
    if(fir)reason="Требуется предмет FiR, покупка не подходит";
    const unit=acquisition(id,c);if(unit==null)reason||="Нет надёжной цены ингредиента";else inputs+=unit*r.count;
  }
  const sale=sell(c.byId.get(p.outputItemId??""),p.outputCount??0,c,false);
  const hours=(p.durationSecs??0)/3600;
  if(!c.fresh)reason="Цены отсутствуют или устарели";
  else if(!p.stationId||!qty(p.stationLevel)||!(c.stations[p.stationId]>=p.stationLevel))reason="Модуль не отмечен построенным";
  else if(!sale)reason||="Нет надёжной цены продажи";
  else if(!positive(hours))reason||="Неизвестна длительность";
  // The lavatory does not run the generator. Unknown modules use the conservative powered scenario.
  const powered=p.stationId!=="5d484fba654e7600691aadf7";
  const fuelCost=powered?(positive(fuel)&&positive(hours)?fuel*hours:null):0;
  if(fuelCost==null)reason||="Нет стоимости топлива";
  const profit=!reason&&sale&&fuelCost!=null?sale.net-inputs-fuelCost:null;
  return {id:p.id,name:p.name,itemId:p.outputItemId,missing,inputs,fuelCost,fee:sale?.fee??null,channel:sale?.channel,profit,perHour:profit==null?null:profit/hours,reason};
}
export interface Deal {id:string;name:string;source:string;cost:number|null;fee:number|null;profit:number|null;reason:string}
export function profitLens(c:Economy,barters:readonly Barter[],quests:readonly string[]){
 const rows:Deal[]=[],completed=new Set(quests);
 function add(id:string,i:MarketItem|undefined,count:number,source:string,cost:number|null,reason:string){
   const sale=sell(i,count,c,true);
   reason=!c.fresh?"Цены отсутствуют или устарели":reason||(!sale?"Недоступна продажа или комиссия не определена":cost==null?"Нет цены покупки":"");
   rows.push({id,name:i?.name??"Неизвестный предмет",source,cost,fee:sale?.fee??null,profit:!reason&&sale&&cost!=null?sale.net-cost:null,reason});
 }
 for(const i of c.byId.values()){
   const o=i.buyFromTrader;if(!o)continue;
   const gate=o.taskUnlock?"Не подтверждён квест торговца":!hasLL(c.traders,o.traderName,o.minTraderLevel)?"Не достигнут LL торговца":"";
   add("cash:"+i.id,i,1,traderName(o.traderName)+" · деньги",traderCost(i,c),gate);
 }
 for(const b of barters){
   let reason=!hasLL(c.traders,b.trader,b.minTraderLevel)?"Не достигнут LL торговца":b.taskUnlock&&!completed.has(b.taskUnlock)?"Не завершён квест торговца":"";
   let cost=0;
   if(!b.required.length)reason||="Неизвестен состав бартера";
   for(const r of b.required){
     if(r.minLevel!=null||Object.keys(r.attributes??{}).length){
       const lvl=r.minLevel??r.attributes?.minLevel;
       reason||=typeof lvl==="number"?"Нужен ингредиент уровня "+lvl+"+: уровень предмета не подтверждён":"Особые свойства ингредиента не подтверждены";break;
     }
     const unit=acquisition(r.item,c);if(unit==null||!positive(r.count)){reason||="Нет надёжной цены ингредиента";break}
     cost+=unit*r.count;
   }
   add("barter:"+b.id,c.byId.get(b.offered.item),b.offered.count,traderName(b.trader)+" · бартер",reason?null:cost,reason);
 }
 return rows.sort((a,b)=>(b.profit??-Infinity)-(a.profit??-Infinity));
}
