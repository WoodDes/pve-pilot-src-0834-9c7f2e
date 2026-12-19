import {useEffect,useState} from "react";
import { readItemStock,readNeededPreferences,stockScope } from "./tauriBridge";
import type {ItemStock,NeededPreferences,QuestProgress} from "../types/models";
export const rub=(n:number|null)=>n==null?"—":Math.round(n).toLocaleString("ru-RU")+" ₽";
export function useEconomyProfile(progress:QuestProgress,includeStock:boolean){
 const [scope]=useState(()=>stockScope(progress)); // parent remounts on profile change
 const [value,setValue]=useState<{prefs:NeededPreferences;stock:ItemStock}|null>(null),[error,setError]=useState("");
 useEffect(()=>{let live=true;void Promise.all([readNeededPreferences(scope),includeStock?readItemStock(scope):Promise.resolve({} as ItemStock)])
   .then(([prefs,stock])=>{if(live)setValue({prefs,stock})}).catch(e=>{if(live)setError(String(e))});return()=>{live=false}},[scope,includeStock]);
 return {value,error};
}
