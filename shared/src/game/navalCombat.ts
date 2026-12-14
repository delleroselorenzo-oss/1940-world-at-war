import { levelStrength, maxHpOf, unitStrength } from "../data/research.js";
import { lngDelta } from "../geo.js";
import { buildingDamage, buildingTargetInRange, hitBuildingsAt } from "./bombard.js";
import { damageBuildings } from "./buildings.js";
import { COMBAT } from "../data/combat.js";
import { ECONOMY } from "../data/economy.js";
import { NAVAL, SHIP_TYPES, type ShipTypeId } from "../data/naval.js";
import { ARMOR_CLASSES, UNIT_TYPES } from "../data/units.js";
import type { LngLat } from "../map/types.js";
import { flatKm, provinceIdAt } from "../nav/grid.js";
import { seaZoneAt } from "../nav/sea.js";
import type { MapData } from "../map/types.js";
import type { NavData } from "../nav/types.js";
import { applyDamage, armyHealth, canFireAtRange, damageAgainst, efficiency, groupWeight, isAttacking, noDamage, spreadDamage } from "./combat.js";
import { atWar, logEvent, pairKey, relationOf, viewersOf } from "./diplomacy.js";
import { detected, revealSubmarine } from "./submarines.js";
import { armyPosition } from "./movement.js";
import { fleetHealth, fleetPosition, fleetSightKm } from "./navy.js";
import { sinkConvoy } from "./convoys.js";
import type { Army, Fleet, GameState, Ship } from "./state.js";

// Combattimento navale (docs/game-design.md, §8 "Marina", passo 3), a ogni tick di combattimento come a terra.
// Niente casualità: limite di gruppo ed efficienza per salute come per le armate.
//  - Ogni flotta spara alla flotta nemica più vicina che raggiunge: ogni nave arriva fin dove dice la sua gittata
//    (almeno la distanza di contatto, 5 km: siluri e armi leggere). In navigazione usa i valori d'attacco, ferma quelli di difesa.
//    Contro le navi di superficie vale "Navi", contro i sottomarini "Sottomarini".
//  - Senza flotte nemiche a tiro, le navi con i cannoni colpiscono la costa: l'armata nemica più vicina entro la gittata.
//  - Le armate con gittata (artiglieria) ferme e in batteria, se non hanno un'armata nemica a tiro, sparano alla flotta nemica
//    più vicina entro la gittata (i sottomarini non si colpiscono da terra).
//  - Una flotta ormeggiata in un proprio porto e non colpita si ripara.
//  - I trasporti (armate imbarcate) non sparano: i colpi vanno alle unità a bordo. Durante l'imbarco e lo sbarco anche le armate
//    nemiche entro la distanza di contatto li colpiscono, senza risposta (lo sbarco su una costa difesa costa caro).
//  - I convogli mercantili non sparano: le navi nemiche li attaccano entro la loro vista (si avvicinano per colpirli),
//    con i valori d'attacco di tutte le navi; i colpi tolgono punti vita e con loro una parte del carico.

type ShipClass = "surface" | "sub";
const SHIP_CLASSES: readonly ShipClass[] = ["surface", "sub"];

export function shipClass(type: ShipTypeId): ShipClass {
  return type === "submarine" ? "sub" : "surface";
}

/** Fin dove arriva la nave: la gittata dei cannoni, o almeno la distanza di contatto. */
function reachKm(ship: Ship): number {
  return Math.max(SHIP_TYPES[ship.type].rangeKm, COMBAT.contactKm);
}

/** Fin dove arriva la flotta: la nave che arriva più lontano. */
export function fleetReachKm(fleet: Fleet): number {
  return Math.max(0, ...fleet.ships.map(reachKm));
}

/** La flotta è in battaglia al minuto `t`: una flotta di chi è in guerra con lei è a tiro dell'una o dell'altra. */
export function fleetInBattle(s: GameState, fleet: Fleet, t: number): boolean {
  const at = fleetPosition(fleet, t);
  return Object.values(s.fleets).some(
    (f) => f.id !== fleet.id && atWar(s, f.owner, fleet.owner) && flatKm(fleetPosition(f, t), at) <= Math.max(fleetReachKm(f), fleetReachKm(fleet)),
  );
}

function weighted(values: number[]): number {
  let total = 0;
  [...values].sort((a, b) => b - a).forEach((v, i) => (total += v * groupWeight(i)));
  return total;
}

/** Danno per tick della flotta a una flotta a `km` di distanza, diviso tra navi di superficie e sottomarini. */
export function fleetDamageTo(fleet: Fleet, target: Fleet, km: number): Record<ShipClass, number> {
  const out: Record<ShipClass, number> = { surface: 0, sub: 0 };
  const offensive = fleet.voyage !== null;
  const shooters = fleet.ships.filter((s) => reachKm(s) >= km);
  const eff = efficiency(fleetHealth(fleet));
  // Contro un convoglio sparano tutte le navi, all'attacco: si avvicinano quanto serve.
  if (target.convoy) {
    out.surface = weighted(fleet.ships.map((s) => SHIP_TYPES[s.type].vsShip.attack * levelStrength(s.level))) * eff;
    return out;
  }
  // Un trasporto conta come una nave di superficie: il danno va alle unità a bordo.
  if (target.transport) {
    out.surface = weighted(shooters.map((s) => (offensive ? SHIP_TYPES[s.type].vsShip.attack : SHIP_TYPES[s.type].vsShip.defense) * levelStrength(s.level))) * eff;
    return out;
  }
  const n = target.ships.length;
  if (n === 0) return out;
  for (const c of SHIP_CLASSES) {
    const count = target.ships.filter((s) => shipClass(s.type) === c).length;
    if (count === 0) continue;
    const values = shooters.map((s) => {
      const v = c === "sub" ? SHIP_TYPES[s.type].vsSub : SHIP_TYPES[s.type].vsShip;
      return (offensive ? v.attack : v.defense) * levelStrength(s.level);
    });
    out[c] = weighted(values) * eff * (count / n);
  }
  return out;
}

/** Danno per tick dei cannoni della flotta contro un'armata a terra a `km` di distanza. */
export function shoreDamageTo(fleet: Fleet, target: Army, km: number): ReturnType<typeof noDamage> {
  const out = noDamage();
  const guns = fleet.ships.filter((s) => firesAtShore(s.type) && SHIP_TYPES[s.type].rangeKm >= km);
  const n = target.units.length;
  if (guns.length === 0 || n === 0) return out;
  const eff = efficiency(fleetHealth(fleet));
  for (const c of ARMOR_CLASSES) {
    const count = target.units.filter((u) => UNIT_TYPES[u.type].armor === c).length;
    if (count > 0) out[c] = weighted(guns.map((s) => SHIP_TYPES[s.type].shore[c] * levelStrength(s.level))) * eff * (count / n);
  }
  return out;
}

/** La nave spara contro la costa (ha almeno un valore di tiro sopra zero). */
export function firesAtShore(type: Ship["type"]): boolean {
  return Object.values(SHIP_TYPES[type].shore).some((v) => v > 0);
}

/** Danno alle unità a bordo di un trasporto, diviso per classe di armatura in proporzione a quante ce ne sono. */
export function cargoDamage(target: Army, total: number): ReturnType<typeof noDamage> {
  const out = noDamage();
  const n = target.units.length;
  for (const c of ARMOR_CLASSES) {
    const count = target.units.filter((u) => UNIT_TYPES[u.type].armor === c).length;
    if (n > 0 && count > 0) out[c] = total * (count / n);
  }
  return out;
}

/** Danno per tick dell'artiglieria di un'armata contro una flotta (solo navi di superficie). */
export function artilleryDamageTo(army: Army, target: Fleet, km: number): Record<ShipClass, number> {
  if (target.transport || target.convoy) {
    const guns = army.units.filter((u) => (UNIT_TYPES[u.type].rangeKm ?? 0) >= km);
    return { surface: weighted(guns.map((u) => (UNIT_TYPES[u.type].vsShip?.attack ?? 0) * unitStrength(u))) * efficiency(armyHealth(army)), sub: 0 };
  }
  const guns = army.units.filter((u) => (UNIT_TYPES[u.type].rangeKm ?? 0) >= km);
  const n = target.ships.length;
  const surface = target.ships.filter((s) => shipClass(s.type) === "surface").length;
  if (guns.length === 0 || n === 0 || surface === 0) return { surface: 0, sub: 0 };
  const total = weighted(guns.map((u) => (UNIT_TYPES[u.type].vsShip?.attack ?? 0) * unitStrength(u))) * efficiency(armyHealth(army));
  return { surface: total * (surface / n), sub: 0 };
}

/**
 * Applica il danno alle navi, come per le armate (wiki del riferimento, `spreadDamage`): dentro ogni classe tra i tipi di
 * nave in base al numero, in parti uguali sopra metà vita del tipo, poi una nave alla volta. Restituisce quelle a galla.
 */
export function applyShipDamage(ships: Ship[], damage: Record<ShipClass, number>): Ship[] {
  for (const c of SHIP_CLASSES)
    spreadDamage(
      ships.filter((x) => shipClass(x.type) === c),
      damage[c],
    );
  return ships.filter((s) => s.hp > 1e-6);
}

type NavalHit =
  | { kind: "fleet"; by: { owner: string; at: LngLat }; target: Fleet; damage: Record<ShipClass, number> }
  /** Armata che colpisce un trasporto mentre imbarca o sbarca: danno già diviso per classe di armatura delle unità a bordo. */
  | { kind: "cargo"; by: { owner: string; at: LngLat }; target: Fleet; damage: ReturnType<typeof noDamage> }
  | { kind: "army"; by: { owner: string; at: LngLat }; target: Army; damage: ReturnType<typeof noDamage> };

/** Combattimento navale al tick `t`. Modifica `s`; restituisce true se sono cambiate navi o unità. */
/** Distanza minima tra `here` e il tratto fatto dal convoglio nell'ultimo turno di combattimento. */
function convoyPassKm(here: LngLat, convoy: Fleet, t: number): number {
  const steps = 6;
  let best = Infinity;
  let prev = fleetPosition(convoy, t - ECONOMY.tickMinutes);
  for (let k = 1; k <= steps; k++) {
    const next = fleetPosition(convoy, t - ECONOMY.tickMinutes + (ECONOMY.tickMinutes * k) / steps);
    const len = flatKm(prev, next);
    if (len < 1e-6) best = Math.min(best, flatKm(here, next));
    else {
      // Punto del tratto più vicino (in gradi va bene per tratti così corti).
      const dx = lngDelta(prev, next);
      const dy = next[1] - prev[1];
      const u = Math.max(0, Math.min(1, (lngDelta(prev, here) * dx + (here[1] - prev[1]) * dy) / (dx * dx + dy * dy)));
      best = Math.min(best, flatKm(here, [prev[0] + dx * u, prev[1] + dy * u]));
    }
    prev = next;
  }
  return best;
}

export function navalFight(s: GameState, world: { map: MapData; nav?: NavData }, t: number): boolean {
  // Cambiamenti fatti già mentre si cercano i bersagli (edifici bombardati).
  let bombarded = false;
  const fleets = Object.values(s.fleets)
    .filter((f) => f.ships.length > 0 || (f.transport?.army.units.length ?? 0) > 0 || (f.convoy?.hp ?? 0) > 0)
    .sort((a, b) => (a.id < b.id ? -1 : 1));
  const armies = Object.values(s.armies).filter((a) => a.units.length > 0).sort((a, b) => (a.id < b.id ? -1 : 1));
  if (fleets.length === 0) return false;
  const fleetAt = new Map(fleets.map((f) => [f.id, fleetPosition(f, t)]));
  const armyAt = new Map(armies.map((a) => [a.id, armyPosition(a, t)]));
  const hits: NavalHit[] = [];

  // Chi scopre i sottomarini nemici, per nazione (con chi condivide la mappa).
  const spotted = new Map<string, (g: Fleet) => boolean>();
  const canSee = (nation: string, g: Fleet) => {
    let fn = spotted.get(nation);
    if (!fn) {
      const viewers = viewersOf(s, nation);
      fn = (x: Fleet) => detected(s, viewers, x, t);
      spotted.set(nation, fn);
    }
    return fn(g);
  };
  const firing = new Set<string>();

  for (const f of fleets) {
    if (f.ships.length === 0) continue; // i trasporti e i convogli non sparano
    const here = fleetAt.get(f.id)!;
    const reach = fleetReachKm(f);
    const hunt = Math.max(reach, fleetSightKm(f));
    let target: Fleet | undefined;
    let best = Infinity;
    for (const g of fleets) {
      if (g.owner === f.owner || !atWar(s, f.owner, g.owner) || !canSee(f.owner, g)) continue;
      // Un convoglio veloce in mezz'ora fa molta strada: conta il punto più vicino del tratto fatto dall'ultimo turno.
      const d = g.convoy ? convoyPassKm(here, g, t) : flatKm(here, fleetAt.get(g.id)!);
      if (d <= (g.convoy ? hunt : reach) && d < best) [target, best] = [g, d];
    }
    if (target) {
      hits.push({ kind: "fleet", by: { owner: f.owner, at: here }, target, damage: fleetDamageTo(f, target, best) });
      firing.add(f.id);
      continue;
    }
    // Nessuna flotta a tiro: i cannoni sulla costa.
    let shore: Army | undefined;
    let shoreKm = Infinity;
    for (const a of armies) {
      if (!atWar(s, f.owner, a.owner)) continue;
      const d = flatKm(here, armyAt.get(a.id)!);
      if (d < shoreKm && f.ships.some((x) => firesAtShore(x.type) && SHIP_TYPES[x.type].rangeKm >= d)) [shore, shoreKm] = [a, d];
    }
    const shoreGuns = f.ships.filter((x) => firesAtShore(x.type));
    const building = (km: number) =>
      buildingDamage(
        shoreGuns.filter((x) => SHIP_TYPES[x.type].rangeKm >= km).map((x) => SHIP_TYPES[x.type].vsBuilding * levelStrength(x.level)),
        efficiency(fleetHealth(f)),
      );
    if (shore) {
      hits.push({ kind: "army", by: { owner: f.owner, at: here }, target: shore, damage: shoreDamageTo(f, shore, shoreKm) });
      // Vicino al centro di una provincia nemica i colpi raggiungono anche gli edifici.
      if (hitBuildingsAt(s, world, f.owner, armyAt.get(shore.id)!, building(shoreKm))) bombarded = true;
    } else if (shoreGuns.length > 0) {
      // Nessuna armata a tiro: i cannoni bombardano gli edifici della provincia nemica più vicina sulla costa.
      const reachKm = Math.max(...shoreGuns.map((x) => SHIP_TYPES[x.type].rangeKm));
      const site = buildingTargetInRange(s, world, f.owner, here, reachKm);
      if (site && damageBuildings(s, site.id, building(flatKm(here, site.at)))) bombarded = true;
    }
  }

  // Le armate colpiscono i trasporti nemici che imbarcano o sbarcano a contatto, con i valori di difesa.
  const busy = new Set<string>();
  for (const a of armies) {
    const here = armyAt.get(a.id)!;
    // Si misura dal punto a terra dove l'armata sale a bordo o mette piede (il trasporto è in mare lì accanto).
    const shore = (f: Fleet) => (f.transport!.phase === "landing" ? f.transport!.landPoint : f.transport!.army.position);
    const target = fleets.find(
      (f) => f.transport && (f.transport.phase === "boarding" || f.transport.phase === "landing") && atWar(s, a.owner, f.owner) && flatKm(here, shore(f)) <= COMBAT.contactKm,
    );
    if (!target) continue;
    busy.add(a.id);
    hits.push({ kind: "cargo", by: { owner: a.owner, at: here }, target, damage: damageAgainst(a, target.transport!.army, false) });
  }

  // L'artiglieria a terra spara alle navi solo se non ha un'armata nemica a tiro (quella la colpisce il combattimento di terra).
  for (const a of armies) {
    if (busy.has(a.id)) continue;
    if (!canFireAtRange(a, t) || isAttacking(a)) continue;
    const here = armyAt.get(a.id)!;
    const range = Math.max(...a.units.map((u) => UNIT_TYPES[u.type].rangeKm ?? 0));
    if (armies.some((b) => atWar(s, a.owner, b.owner) && flatKm(here, armyAt.get(b.id)!) <= range)) continue;
    let target: Fleet | undefined;
    let best = Infinity;
    for (const f of fleets) {
      if (!atWar(s, a.owner, f.owner) || !canSee(a.owner, f)) continue;
      const d = flatKm(here, fleetAt.get(f.id)!);
      if (d <= range && d < best) [target, best] = [f, d];
    }
    if (target) hits.push({ kind: "fleet", by: { owner: a.owner, at: here }, target, damage: artilleryDamageTo(a, target, best) });
  }

  // Chi ha sparato da sott'acqua si è scoperto.
  for (const id of firing) revealSubmarine(s.fleets[id]!, t);

  let changed = bombarded;
  const hitFleets = new Set<string>();
  for (const h of hits) {
    if (h.kind === "fleet" || h.kind === "cargo") {
      const f = h.target;
      if (!s.fleets[f.id]) continue;
      hitFleets.add(f.id);
      battleNews(s, world, h.by.owner, f.owner, fleetAt.get(f.id)!, t);
      if (f.convoy) {
        if (h.kind !== "fleet" || h.damage.surface <= 0) continue;
        f.convoy.hp -= h.damage.surface;
        if (f.convoy.hp <= 1e-6) {
          sinkConvoy(s, world.nav, f, h.by.owner, t);
          changed = true;
        }
        continue;
      }
      if (f.transport) {
        const cargo = f.transport.army;
        const before = cargo.units.length;
        cargo.units = applyDamage(cargo.units, h.kind === "cargo" ? h.damage : cargoDamage(cargo, h.damage.surface));
        if (cargo.units.length === before) continue;
        changed = true;
        if (cargo.units.length > 0) continue;
        const at = fleetAt.get(f.id)!;
        logEvent(s, { time: t, type: "armyDestroyed", owner: f.owner, by: h.by.owner, at, province: null });
        delete s.fleets[f.id];
        continue;
      }
      if (h.kind === "cargo") continue;
      const before = f.ships.length;
      f.ships = applyShipDamage(f.ships, h.damage);
      if (f.ships.length === before) continue;
      changed = true;
      if (f.ships.length > 0) continue;
      const at = fleetAt.get(f.id)!;
      logEvent(s, { time: t, type: "fleetDestroyed", fleet: f.id, owner: f.owner, by: h.by.owner, at, zone: world.nav ? (seaZoneAt(world.nav, at)?.name ?? null) : null });
      delete s.fleets[f.id];
    } else {
      const a = h.target;
      if (!s.armies[a.id]) continue;
      battleNews(s, world, h.by.owner, a.owner, h.by.at, t);
      const before = a.units.length;
      a.units = applyDamage(a.units, h.damage);
      if (a.units.length === before) continue;
      changed = true;
      if (a.units.length > 0) continue;
      const at = armyAt.get(a.id)!;
      logEvent(s, { time: t, type: "armyDestroyed", owner: a.owner, by: h.by.owner, at, province: world.nav ? provinceIdAt(world.nav, at) : null });
      delete s.armies[a.id];
    }
  }

  // Riparazioni in porto.
  for (const f of Object.values(s.fleets)) {
    if (!f.port || f.voyage || hitFleets.has(f.id) || s.provinces[f.port]?.owner !== f.owner) continue;
    for (const ship of f.ships) ship.hp = Math.min(maxHpOf(ship), ship.hp + maxHpOf(ship) * NAVAL.repairPerTick);
  }
  return changed;
}

/**
 * Notizia della battaglia navale: solo quando comincia, cioè se tra le due nazioni non si è combattuto in mare
 * da almeno `NAVAL.battleNewsGapMinutes`. Modifica `s`.
 */
function battleNews(s: GameState, world: { nav?: NavData }, a: string, b: string, at: LngLat, t: number) {
  const key = pairKey(a, b);
  const relation = relationOf(s, a, b);
  const last = relation.navalCombatAt;
  s.relations[key] = { ...relation, navalCombatAt: t };
  if (last !== undefined && last < t && t - last <= NAVAL.battleNewsGapMinutes) return;
  if (last === t) return;
  logEvent(s, { time: t, type: "navalBattle", at, zone: world.nav ? (seaZoneAt(world.nav, at)?.name ?? null) : null, nations: [a, b] });
}
