/** Russian cardinal inflection, including 11–14 and negative counts. */
export function plural(n:number, forms:readonly [string,string,string]):string{const a=Math.abs(n);if(!Number.isInteger(a))return forms[1];const t=a%100,u=a%10;return forms[t>=11&&t<=14?2:u===1?0:u>=2&&u<=4?1:2]}
