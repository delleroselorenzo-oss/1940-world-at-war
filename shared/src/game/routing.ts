import type { LngLat, NationId } from "../map/types.js";
import { passageKey, provinceIdAt } from "../nav/grid.js";
import { findNetworkRoute, hasNetwork } from "../nav/network.js";
import { findRoute, type Route } from "../nav/route.js";
import type { NavData } from "../nav/types.js";
import { MOVEMENT, travelKmh } from "../data/movement.js";
import { atWar, hasAgreement, mayEnter } from "./diplomacy.js";
import { closedStraits, fleetPosition } from "./navy.js";
import { flatKm } from "../nav/grid.js";
import type { Mover } from "./movement.js";
import { cellTerrain, terrainSpeeds } from "./terrain.js";
import type { GameState } from "./state.js";

// Percorsi delle armate nello stato attuale della partita: chi possiede cosa,
// quali ponti sono distrutti e dove ci sono ponti di barche.

const bridgeIndexes = new WeakMap<NavData, Map<string, number>>();

/** Indice del ponte in `nav.bridges` dato il suo id. */
export function bridgeIndex(nav: NavData, id: string): number {
  let index = bridgeIndexes.get(nav);
  if (!index) {
    index = new Map(nav.bridges.map((b, i) => [b.id, i]));
    bridgeIndexes.set(nav, index);
  }
  return index.get(id) ?? -1;
}

/** Ponti chiusi e passaggi aperti dai ponti di barche, nel formato di `findRoute`. */
export function crossings(state: GameState, nav: NavData): { closedBridges: Set<number>; openPassages: Set<number> } {
  return {
    closedBridges: new Set(state.destroyedBridges.map((id) => bridgeIndex(nav, id)).filter((i) => i >= 0)),
    openPassages: new Set(Object.values(state.pontoons).map((p) => passageKey(nav, p.cells[0], p.cells[1]))),
  };
}

/**
 * Celle in cui un'armata di `nation` può passare: territorio proprio, di chi è già in guerra
 * con lei o di chi ha un accordo, più quello di `alsoEnter` (la nazione verso cui marcia).
 * Così il percorso non attraversa per sbaglio un paese terzo, cosa che farebbe scoppiare una guerra.
 */
export function passableTerritory(state: GameState, nav: NavData, nation: NationId, alsoEnter?: NationId): (cell: number) => boolean {
  const allowed = passableProvinces(state, nav, nation, alsoEnter);
  return (cell) => allowed[nav.grid.province[cell]! - 1] === true;
}

/** Come `passableTerritory`, per provincia (nell'ordine di `nav.provinceIds`). */
function passableProvinces(state: GameState, nav: NavData, nation: NationId, alsoEnter?: NationId): boolean[] {
  return nav.provinceIds.map((id) => {
    const owner = state.provinces[id]?.owner;
    return owner !== undefined && (owner === alsoEnter || mayEnter(state, nation, owner));
  });
}

/**
 * Velocità del treno per `nation` in ogni cella: più alta nel proprio territorio con il morale alto,
 * normale nel resto del proprio territorio e dove si ha il diritto di passaggio, 0 altrove.
 */
export function railSpeeds(state: GameState, nav: NavData, nation: NationId): (cell: number) => number {
  const speeds = nav.provinceIds.map((id) => {
    const p = state.provinces[id];
    if (!p) return 0;
    if (p.owner === nation) return travelKmh(p.morale >= MOVEMENT.railHomeMinMorale ? MOVEMENT.railHomeSpeedKmh : MOVEMENT.railSpeedKmh);
    return hasAgreement(state, nation, p.owner, "passage") ? travelKmh(MOVEMENT.railSpeedKmh) : 0;
  });
  return (cell) => speeds[nav.grid.province[cell]! - 1] ?? 0;
}

/** Velocità a piedi in ogni cella per `nation`: `MOVEMENT.enemyTerritorySpeed` nelle province di chi è in guerra con lei. */
export function enemyTerritory(state: GameState, nav: NavData, nation: NationId): (cell: number) => number {
  const factors = nav.provinceIds.map((id) => {
    const owner = state.provinces[id]?.owner;
    return owner !== undefined && atWar(state, nation, owner) ? MOVEMENT.enemyTerritorySpeed : 1;
  });
  return (cell) => factors[nav.grid.province[cell]! - 1] ?? 1;
}

/** Navi nemiche entro questa distanza dalla traversata fermano il traghetto. */
const FERRY_BLOCK_KM = 25;

/**
 * Traghetti aperti per `nation`: lo stretto non è chiuso (è in guerra con chi tiene una riva) e vicino alla traversata
 * non ci sono navi da guerra di chi è in guerra con lei (non bastano trasporti e convogli).
 */
function ferryOpen(state: GameState, nav: NavData, nation: NationId): (strait: string | null, at: LngLat) => boolean {
  const closed = new Set([...closedStraits(state, nav, nation)].map((i) => nav.sea!.straits[i]!.id));
  const enemies = Object.values(state.fleets).filter((f) => f.ships.length > 0 && atWar(state, nation, f.owner));
  return (strait, at) =>
    !(strait && closed.has(strait)) && !enemies.some((f) => flatKm(fleetPosition(f, state.time), at) <= FERRY_BLOCK_KM);
}

/** Fanteria a piedi: serve quando non si sa chi marcia. */
const DEFAULT_MOVER: Mover = { speedKmh: travelKmh(20), boardMinutes: MOVEMENT.railBoardMinMinutes / MOVEMENT.speedFactor, useRail: false, terrain: terrainSpeeds(["infantry"]) };

/** Percorso più rapido per un'armata di `nation` da `from` a `target`, o null se non c'è. */
export function planRoute(
  state: GameState,
  nav: NavData,
  nation: NationId,
  from: LngLat,
  target: LngLat,
  mover: Mover = DEFAULT_MOVER,
): Route | null {
  const id = provinceIdAt(nav, target);
  const owner = id ? state.provinces[id]?.owner : undefined;
  if (!owner) return null;
  const terrainFactor = (cell: number) => mover.terrain[cellTerrain(nav, cell) ?? "plains"];
  const territoryFactor = enemyTerritory(state, nav, nation);
  // Senza il treno la ferrovia si percorre a piedi come una strada.
  const rail = mover.useRail
    ? { boardMinutes: mover.boardMinutes, speedAt: railSpeeds(state, nav, nation), maxSpeedKmh: travelKmh(MOVEMENT.railHomeSpeedKmh) }
    : undefined;
  // Con la rete fissa tra le province si passa da una all'altra solo lungo i collegamenti (nav/network.ts).
  if (hasNetwork(nav)) {
    const allowed = passableProvinces(state, nav, nation, owner);
    return findNetworkRoute(nav, from, target, {
      canEnterProvince: (index) => allowed[index - 1] === true,
      ...crossings(state, nav),
      pontoons: Object.values(state.pontoons).map((p) => p.at),
      ford: mover.ford ?? false,
      ...(mover.build ? { build: mover.build } : {}),
      speedKmh: mover.speedKmh,
      terrainFactor,
      territoryFactor,
      rail,
      ferryOpen: ferryOpen(state, nav, nation),
    });
  }
  return findRoute(nav, from, target, {
    canEnter: passableTerritory(state, nav, nation, owner),
    ...crossings(state, nav),
    speedKmh: mover.speedKmh,
    terrainFactor,
    territoryFactor,
    rail,
  });
}
