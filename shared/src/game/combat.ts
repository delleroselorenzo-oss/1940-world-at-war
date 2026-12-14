import { damageStrength, maxHpOf, unitStrength } from "../data/research.js";
import { lerpLngLat, lngDelta } from "../geo.js";
import { COMBAT } from "../data/combat.js";
import { ARMOR_CLASSES, UNIT_TYPES, type ArmorClass } from "../data/units.js";
import type { LngLat, Terrain } from "../map/types.js";
import { flatKm } from "../nav/grid.js";
import { atWar } from "./diplomacy.js";
import { armyPosition } from "./movement.js";
import type { Army, ArmyId, GameState, Unit } from "./state.js";
import { terrainStrength } from "./terrain.js";

// Regole del combattimento (docs/game-design.md, §9). Nessun fattore casuale:
// a parità di armate e condizioni il risultato è sempre lo stesso.

/** Salute complessiva dell'armata, da 0 a 1. */
export function armyHealth(army: Army): number {
  let hp = 0;
  let max = 0;
  for (const u of army.units) {
    hp += u.hp;
    max += maxHpOf(u);
  }
  return max > 0 ? hp / max : 0;
}

/** Usa i valori offensivi? Sì se marcia o se è andata all'assalto; altrimenti difende. */
export function isAttacking(army: Army): boolean {
  return army.move !== null || army.attacking;
}

/**
 * Danno per tick che l'armata infligge a unità della classe `vs`: somma dei danni delle unità
 * (le più forti prima) con il limite di gruppo, moltiplicata per l'efficienza dovuta alla salute.
 * Ogni unità combatte con l'effetto del terreno su cui si trova l'armata.
 */
export function armyDamage(army: Army, vs: ArmorClass, offensive = isAttacking(army), terrain: Terrain | null = null): number {
  const values = army.units
    .map((u) => (offensive ? UNIT_TYPES[u.type].attack : UNIT_TYPES[u.type].defense)[vs] * terrainStrength(u.type, terrain) * damageStrength(u, vs, offensive))
    .sort((a, b) => b - a);
  let total = 0;
  values.forEach((v, i) => (total += v * groupWeight(i)));
  return total * efficiency(armyHealth(army));
}

/** Peso dell'i-esima unità (0 = la più forte): pieno fino a groupFull, poi cala fino a zero a groupMax. */
export function groupWeight(i: number): number {
  if (i < COMBAT.groupFull) return 1;
  if (i >= COMBAT.groupMax) return 0;
  return (COMBAT.groupMax - i) / (COMBAT.groupMax - COMBAT.groupFull + 1);
}

/** Contraerea dell'armata contro gli aerei che la attaccano: come il danno, con il limite di gruppo e l'efficienza per salute. */
export function armyAntiAir(army: Army): number {
  const values = army.units.map((u) => UNIT_TYPES[u.type].antiAir * unitStrength(u)).sort((a, b) => b - a);
  let total = 0;
  values.forEach((v, i) => (total += v * groupWeight(i)));
  return total * efficiency(armyHealth(army));
}

/**
 * Danno che `attacker` infligge a `target` in un tick, diviso per classe: ogni classe riceve
 * il danno contro di lei in proporzione a quante unità di quella classe ha il bersaglio.
 */
export function damageAgainst(
  attacker: Army,
  target: Army,
  offensive = isAttacking(attacker),
  terrain: Terrain | null = null,
): Record<ArmorClass, number> {
  const out = noDamage();
  const n = target.units.length;
  if (n === 0) return out;
  for (const c of ARMOR_CLASSES) {
    const count = target.units.filter((u) => UNIT_TYPES[u.type].armor === c).length;
    if (count > 0) out[c] = armyDamage(attacker, c, offensive, terrain) * (count / n);
  }
  return out;
}

export function noDamage(): Record<ArmorClass, number> {
  return { soft: 0, light: 0, heavy: 0 };
}

// --- Tiro a distanza (artiglieria) ---

/** Le unità con gittata dell'armata, come un'armata a sé (stessa posizione e padrone). */
export function rangedPart(army: Army): Army {
  return { ...army, units: army.units.filter((u) => UNIT_TYPES[u.type].rangeKm) };
}

/** Gittata dell'armata: la più lunga tra le sue unità (0 se non ne ha). */
export function armyRangeKm(army: Army): number {
  return Math.max(0, ...army.units.map((u) => UNIT_TYPES[u.type].rangeKm ?? 0));
}

/** L'armata può sparare da lontano al minuto `t`: ha unità con gittata ed è ferma da almeno la messa in batteria. */
export function canFireAtRange(army: Army, t: number): boolean {
  const mode = army.fire ?? "free";
  if (mode === "hold") return false;
  if (mode === "return" && !(t - (army.lastHitAt ?? -Infinity) <= COMBAT.returnFireMinutes)) return false;
  return army.move === null && armyRangeKm(army) > 0 && t - (army.settledAt ?? -Infinity) >= COMBAT.setupMinutes;
}

/**
 * Punti di morale che un gruppo toglie alla provincia del bersaglio in un colpo: somma dei valori
 * con il limite di gruppo, per l'efficienza (salute) di chi spara.
 */
export function moraleDamage(values: number[], efficiency: number): number {
  let total = 0;
  [...values].sort((a, b) => b - a).forEach((v, i) => (total += v * groupWeight(i)));
  return total * efficiency;
}

/** Efficienza dovuta alla salute: piena a salute piena, `minEfficiency` a salute zero. */
export function efficiency(health: number): number {
  return COMBAT.minEfficiency + (1 - COMBAT.minEfficiency) * health;
}

/**
 * Abbassa il morale della provincia di `amount` punti, ma non sotto `COMBAT.moraleFloor`
 * (se è già più basso resta com'è). Modifica `s`. Restituisce true se è cambiato.
 */
export function lowerMorale(s: GameState, province: string | null, amount: number): boolean {
  const ps = province ? s.provinces[province] : undefined;
  if (!ps || amount <= 0 || ps.morale <= COMBAT.moraleFloor) return false;
  s.provinces[province!] = { ...ps, morale: Math.max(COMBAT.moraleFloor, ps.morale - amount) };
  return true;
}

/**
 * Applica il danno alle unità del bersaglio (modifica `units`), come nel wiki del gioco di riferimento (pagina COMBAT,
 * deciso il 19/11/2026):
 *  - il danno contro una classe si divide tra i **tipi** di unità di quella classe in proporzione al loro numero
 *    (2 fanterie e 1 anticarro: 2/3 e 1/3);
 *  - dentro un tipo, finché la vita del tipo è sopra la metà (`COMBAT.lossThreshold`), il danno si divide **in parti
 *    uguali** tra le sue unità e nessuna muore;
 *  - sotto la metà le perdite arrivano una alla volta: il danno va sull'unità più malconcia del tipo finché non muore.
 * Il danno che avanza (un tipo distrutto) passa agli altri tipi della stessa classe. Restituisce le unità sopravvissute.
 */
export function applyDamage(units: Unit[], damage: Record<ArmorClass, number>): Unit[] {
  for (const c of ARMOR_CLASSES)
    spreadDamage(
      units.filter((u) => UNIT_TYPES[u.type].armor === c),
      damage[c],
    );
  // Sotto un centesimo di punto l'unità è persa (evita resti dovuti agli arrotondamenti).
  return units.filter((u) => u.hp > 1e-6);
}

/** Qualsiasi cosa con punti vita e un tipo: unità di terra, navi, aerei (con il livello della ricerca). */
export interface Damageable {
  id: string;
  type: string;
  hp: number;
  level?: number;
}

/** Gruppo di ripartizione del danno: il tipo, e il livello se oltre il primo (unità di livelli diversi hanno vita diversa). */
const groupKey = (u: Damageable) => (u.level && u.level > 1 ? `${u.type}@${u.level}` : u.type);

/**
 * Ripartizione del wiki del riferimento per un gruppo dello stesso bersaglio (una classe di armatura, una classe di
 * navi, gli aerei di una squadriglia): il danno `d` si divide tra i tipi in base al numero, dentro il tipo in parti
 * uguali sopra `COMBAT.lossThreshold` della sua vita, poi una alla volta; quello che avanza da un tipo distrutto passa
 * agli altri. Modifica `items` (le unità morte restano a 0: le toglie chi chiama). Restituisce il danno assorbito.
 */
export function spreadDamage<T extends Damageable>(items: T[], d: number, maxHp: (item: T) => number = maxHpOf): number {
  let left = d;
  for (let round = 0; round < 8 && left > 1e-9; round++) {
    const alive = items.filter((u) => u.hp > 1e-6);
    if (alive.length === 0) break;
    const types = [...new Set(alive.map(groupKey))].sort();
    let spent = 0;
    for (const t of types) {
      const ofType = alive.filter((u) => groupKey(u) === t);
      spent += damageType(ofType, (left * ofType.length) / alive.length, maxHp(ofType[0]!));
    }
    left -= spent;
  }
  return d - left;
}

/** Danno `d` alle unità di un solo tipo (modifica le unità); restituisce il danno davvero assorbito. */
function damageType<T extends Damageable>(ofType: T[], d: number, unitHp: number): number {
  const max = unitHp * ofType.length;
  let left = d;
  // 1. Sopra la soglia: in parti uguali, senza perdite (ognuna resta con almeno un centesimo di punto).
  const hp = ofType.reduce((n, u) => n + u.hp, 0);
  let spread = Math.min(left, Math.max(0, hp - max * COMBAT.lossThreshold));
  while (spread > 1e-9) {
    const able = ofType.filter((u) => u.hp > 0.01 + 1e-9);
    if (able.length === 0) break;
    const share = spread / able.length;
    let done = 0;
    for (const u of able) {
      const hit = Math.min(share, u.hp - 0.01);
      u.hp -= hit;
      done += hit;
    }
    spread -= done;
    left -= done;
    if (done <= 1e-12) break;
  }
  // 2. Sotto la soglia: una alla volta, prima la più malconcia.
  const order = [...ofType].sort((a, b) => a.hp - b.hp || (a.id < b.id ? -1 : 1));
  for (const u of order) {
    if (left <= 0) break;
    const hit = Math.min(u.hp, left);
    u.hp -= hit;
    left -= hit;
  }
  return d - left;
}

/** Guarisce le unità di una frazione dei loro punti massimi (modifica `units`). */
export function heal(units: Unit[], fraction: number): boolean {
  let changed = false;
  for (const u of units) {
    const max = maxHpOf(u);
    if (u.hp >= max) continue;
    u.hp = Math.min(max, u.hp + max * fraction);
    changed = true;
  }
  return changed;
}

/**
 * Margine sulla distanza di contatto: un'armata fermata al contatto sta a 5 km "esatti", e due
 * stime diverse della distanza non devono farla risultare fuori portata per pochi metri.
 */
const CONTACT_TOLERANCE_KM = 0.05;

/** Per ogni armata, le armate nemiche (in guerra con lei) entro la distanza di contatto al minuto `now`. */
export function engagements(state: GameState, now: number): Map<ArmyId, ArmyId[]> {
  const armies = Object.values(state.armies);
  const pos = armies.map((a) => armyPosition(a, now));
  const out = new Map<ArmyId, ArmyId[]>();
  for (let i = 0; i < armies.length; i++)
    for (let j = i + 1; j < armies.length; j++) {
      const a = armies[i]!;
      const b = armies[j]!;
      if (!atWar(state, a.owner, b.owner) || flatKm(pos[i]!, pos[j]!) > COMBAT.contactKm + CONTACT_TOLERANCE_KM) continue;
      (out.get(a.id) ?? out.set(a.id, []).get(a.id)!).push(b.id);
      (out.get(b.id) ?? out.set(b.id, []).get(b.id)!).push(a.id);
    }
  return out;
}

// --- Geometria su brevi distanze (proiezione locale in km) ---

function toKm(p: LngLat, ref: LngLat): [number, number] {
  const cos = Math.cos(ref[1] * (Math.PI / 180));
  return [lngDelta(ref, p) * 111.32 * cos, (p[1] - ref[1]) * 110.57];
}

/**
 * Due armate si muovono in linea retta da a0 a a1 e da b0 a b1 nello stesso intervallo.
 * Restituisce la frazione dell'intervallo (0–1) in cui arrivano per la prima volta entro `r` km,
 * oppure null se non succede o se erano già vicine all'inizio (contatto non nuovo).
 */
export function contactFraction(a0: LngLat, a1: LngLat, b0: LngLat, b1: LngLat, r: number): number | null {
  const [rx, ry] = toKm(b0, a0);
  const [ax, ay] = toKm(a1, a0);
  const [bx, by] = toKm(b1, b0);
  const dx = bx - ax;
  const dy = by - ay;
  const c = rx * rx + ry * ry - r * r;
  if (c <= 0) return null;
  const a = dx * dx + dy * dy;
  if (a === 0) return null;
  const b = 2 * (rx * dx + ry * dy);
  const disc = b * b - 4 * a * c;
  if (disc < 0) return null;
  const f = (-b - Math.sqrt(disc)) / (2 * a);
  return f >= 0 && f <= 1 ? f : null;
}

/** Distanza minima in km tra il punto `c` e il segmento p0→p1. */
export function segmentDistanceKm(p0: LngLat, p1: LngLat, c: LngLat): number {
  const [x, y] = toKm(p1, p0);
  const [cx, cy] = toKm(c, p0);
  const len2 = x * x + y * y;
  const t = len2 > 0 ? Math.max(0, Math.min(1, (cx * x + cy * y) / len2)) : 0;
  return Math.hypot(cx - x * t, cy - y * t);
}

export function lerp(a: LngLat, b: LngLat, t: number): LngLat {
  return lerpLngLat(a, b, t);
}
