import { levelStrength, maxHpOf, UNIT_TYPES, type Unit, type UnitTypeId } from "@waw/shared";

/**
 * "3× Fanteria, 1× Artiglieria", nell'ordine dei tipi di unità, con i punti salute sommati, la vita piena del gruppo,
 * i livelli (ricerca) dal più basso al più alto e la forza media dovuta al livello.
 */
export function groupUnits(
  units: Unit[],
): { type: UnitTypeId; name: string; count: number; hp: number; maxHp: number; levels: [number, number]; strength: number }[] {
  const groups = new Map<UnitTypeId, { count: number; hp: number; maxHp: number; levels: [number, number]; strength: number }>();
  for (const u of units) {
    const level = u.level ?? 1;
    const g = groups.get(u.type) ?? { count: 0, hp: 0, maxHp: 0, levels: [level, level] as [number, number], strength: 0 };
    g.count++;
    g.hp += u.hp;
    g.maxHp += maxHpOf(u);
    g.levels = [Math.min(g.levels[0], level), Math.max(g.levels[1], level)];
    g.strength += levelStrength(level);
    groups.set(u.type, g);
  }
  return (Object.keys(UNIT_TYPES) as UnitTypeId[])
    .filter((t) => groups.has(t))
    .map((t) => {
      const g = groups.get(t)!;
      return { type: t, name: UNIT_TYPES[t].name, ...g, strength: g.strength / g.count };
    });
}

/** "liv. 3", "liv. 2–4" o "" (tutte al livello 1). */
export function levelLabel(levels: readonly [number, number]): string {
  if (levels[1] <= 1) return "";
  return levels[0] === levels[1] ? `liv. ${levels[0]}` : `liv. ${levels[0]}–${levels[1]}`;
}

/** Livelli più basso e più alto di un gruppo di unità, aerei o navi. */
export function levelsOf(items: readonly { level?: number }[]): [number, number] {
  const ls = items.map((x) => x.level ?? 1);
  return [Math.min(...ls), Math.max(...ls)];
}
