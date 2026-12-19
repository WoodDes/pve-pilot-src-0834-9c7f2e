import type {WeaponComputedStats} from "./weaponBuilder";
const metrics=[["totalPrice","Цена, ₽"],["ergonomics","Эргономика"],["recoilVerticalWeapon","Вертикальная отдача"],["recoilHorizontalWeapon","Горизонтальная отдача"],["weight","Масса, кг"],["missingRequiredSlots","Незаполненные слоты"]] as const;
export function buildCompare(a:WeaponComputedStats,b:WeaponComputedStats){return metrics.map(([key,label])=>({key,label,a:key==="totalPrice"&&(a.missingPriceCount||a.unavailableCount)?null:a[key],b:key==="totalPrice"&&(b.missingPriceCount||b.unavailableCount)?null:b[key]}))}
