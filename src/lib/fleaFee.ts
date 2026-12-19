/** PvE model dated 2026-12-18. Unit prices, standard undamaged item; see TEST-REPORT. */
export function fleaFee(basePrice:number, unitAsk:number, count=1, intelligenceLevel=0):number|null {
  if (![basePrice,unitAsk].every(v=>Number.isFinite(v)&&v>0) || !Number.isSafeInteger(count)||count<1) return null;
  const vo=basePrice*count,vr=unitAsk*count;
  const ratio=Math.log10(basePrice/unitAsk);
  const exponent=(x:number)=>x>0?x**1.08:x;
  const fee=Math.round((vo*.05*4**exponent(ratio)+vr*.05*4**exponent(-ratio))*(intelligenceLevel>=3?.7:1));
  return Number.isSafeInteger(fee)&&fee>0?fee:null;
}
