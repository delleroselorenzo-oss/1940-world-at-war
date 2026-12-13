import { hasNetwork, landingPoint } from "../nav/network.js";
import { shorePoint } from "../nav/sea.js";
import { travelKmh } from "../data/movement.js";
import { NAVAL } from "../data/naval.js";
import type { LngLat, NationId, ProvinceId } from "../map/types.js";
import { cellAt, cellCenter, flatKm } from "../nav/grid.js";
import type { Route } from "../nav/route.js";
import { findSeaRoute, isNavigable } from "../nav/sea.js";
import type { NavData } from "../nav/types.js";
import { buildingLevel } from "./buildings.js";
import type { Mover } from "./movement.js";
import { closedStraits, fleetPosition, mayDock, newFleet } from "./navy.js";
import { logEvent } from "./diplomacy.js";
import { moverOf, scheduleRoute } from "./movement.js";
import { provinceIdAt } from "../nav/grid.js";
import { passableTerritory, planRoute } from "./routing.js";
import type { Army, Fleet, GameState, SeaPlan } from "./state.js";

// Trasporti e sbarchi (docs/game-design.md, §8 "Marina", passo 5). Quando la meta di una marcia non si raggiunge via terra,
// l'armata va per mare: marcia fino al porto d'imbarco più conveniente (proprio o di chi concede il passaggio), si imbarca,
// naviga come trasporto fino al tratto di costa più vicino alla meta, sbarca e prosegue a piedi.

export interface AmphibiousPlan {
  /** Marcia fino al porto d'imbarco. */
  route: Route;
  plan: SeaPlan;
  /** Stima della durata complessiva in minuti (per scegliere il porto migliore). */
  minutes: number;
}

/**
 * Percorso di una marcia: via terra se si può, altrimenti per mare (marcia fino al porto d'imbarco con `seaPlan`).
 * Restituisce il motivo se non si può in nessun modo.
 */
export function marchPlan(
  state: GameState,
  nav: NavData,
  nation: NationId,
  from: LngLat,
  target: LngLat,
  mover: Mover,
): { route: Route; seaPlan: SeaPlan | null } | string {
  const route = seaPointAt(nav, target) ? null : planRoute(state, nav, nation, from, target, mover);
  if (route) return { route, seaPlan: null };
  const amphibious = planAmphibious(state, nav, nation, from, target, mover);
  if (typeof amphibious === "string") return amphibious === "Punto non raggiungibile via terra." ? "Punto non raggiungibile via terra (senza attraversare paesi terzi)." : amphibious;
  return { route: amphibious.route, seaPlan: amphibious.plan };
}

/**
 * Tutto il viaggio di una marcia con sbarco, per l'anteprima della freccia: dopo la marcia al porto d'imbarco
 * (`route`), la traversata fino alla costa e il tratto a piedi fino alla meta, con i minuti di imbarco, navigazione,
 * sbarco e marcia dopo lo sbarco (da sommare all'arrivo al porto). Null se il mare non si passa più.
 */
export function seaLegs(state: GameState, nav: NavData, nation: NationId, plan: SeaPlan, mover: Mover): { points: LngLat[]; minutes: number } | null {
  const i = nav.provinceIds.indexOf(plan.embark);
  const cell = i >= 0 ? (nav.sea?.harbor[i] ?? -1) : -1;
  if (cell < 0) return null;
  const sea = findSeaRoute(nav, cellCenter(nav, cell), plan.landAt, { closedStraits: closedStraits(state, nav, nation), exact: true });
  if (!sea) return null;
  const walk = flatKm(plan.landPoint, plan.target) < 0.5 ? null : planRoute(state, nav, nation, plan.landPoint, plan.target, mover);
  const walkMinutes = walk ? scheduleRoute(walk, mover, 0).times.at(-1)! : 0;
  return {
    points: plan.atSea ? sea.points : [...sea.points, plan.landPoint, ...(walk ? walk.points.slice(1) : [])],
    minutes:
      boardingMinutes(state, plan.embark) +
      (sea.km / travelKmh(NAVAL.transportKmh)) * 60 +
      (plan.atSea ? 0 : landingMinutes(state, nav, nation, plan.landAt)) +
      walkMinutes,
  };
}

/** Il punto è in mare aperto (navigabile, fuori dalle province)? Lì l'armata va col trasporto e resta in attesa. */
export function seaPointAt(nav: NavData, at: LngLat): boolean {
  if (!nav.sea || provinceIdAt(nav, at)) return false;
  const cell = cellAt(nav, at);
  return cell >= 0 && isNavigable(nav, cell);
}

/**
 * Dove il trasporto arriva per portare l'armata a `target`: il punto stesso se è in mare (e lì resta), altrimenti il
 * tratto di costa più vicino alla meta, in territorio dove si può entrare, da cui la meta si raggiunge a piedi.
 */
function landingFor(state: GameState, nav: NavData, nation: NationId, target: LngLat, mover: Mover): { landAt: LngLat; landPoint: LngLat; minutes: number; atSea?: boolean } | string {
  if (seaPointAt(nav, target)) return { landAt: target, landPoint: target, minutes: 0, atSea: true };
  const targetProvince = provinceIdAt(nav, target);
  const passable = passableTerritory(state, nav, nation, targetProvince ? state.provinces[targetProvince]?.owner : undefined);
  // Si sbarca solo dove si può entrare (mai in un paese terzo, come per le marce).
  const landings = landingPoints(nav, target, LANDING_SEARCH).filter((l) => passable(cellAt(nav, l.landPoint)));
  if (landings.length === 0) return "Punto non raggiungibile né via terra né dal mare.";
  // Lo sbarco più vicino alla meta da cui la meta si raggiunge a piedi.
  for (const l of landings.slice(0, LANDING_CANDIDATES)) {
    const walk = flatKm(l.landPoint, target) < 0.5 ? { km: 0 } : planRoute(state, nav, nation, l.landPoint, target, mover);
    if (walk) return { ...l, minutes: (walk.km / mover.speedKmh) * 60 };
  }
  return "Nessun tratto di costa da cui raggiungere la meta.";
}

/**
 * Nuova meta per un trasporto in mare (in attesa o in navigazione): un punto di mare, dove resterà, o un punto a terra,
 * dove sbarcherà sulla costa più vicina proseguendo a piedi. Restituisce la rotta e il piano, o il motivo.
 */
export function planTransport(
  state: GameState,
  nav: NavData,
  fleet: Fleet,
  target: LngLat,
  t: number,
): { voyage: { points: LngLat[]; times: number[] }; plan: SeaPlan; minutes: number } | string {
  const tr = fleet.transport;
  if (!tr) return "Non è un trasporto.";
  if (tr.phase === "boarding") return "Il trasporto si sta ancora imbarcando.";
  if (tr.phase === "landing") return "Lo sbarco è già cominciato.";
  const mover = moverOf(tr.army, false, false);
  if (!seaPointAt(nav, target) && !provinceIdAt(nav, target)) return "Il trasporto va solo per mare o sbarca sulla costa.";
  const landing = landingFor(state, nav, fleet.owner, target, mover);
  if (typeof landing === "string") return landing;
  const from = fleetPosition(fleet, t);
  const route = findSeaRoute(nav, from, landing.landAt, { closedStraits: closedStraits(state, nav, fleet.owner), exact: true });
  if (!route) return "Nessuna rotta per mare fin lì (o uno stretto è chiuso dal nemico).";
  const kmh = travelKmh(NAVAL.transportKmh);
  const times = [t];
  for (let i = 1; i < route.points.length; i++) times.push(times[i - 1]! + (flatKm(route.points[i - 1]!, route.points[i]!) / kmh) * 60);
  const plan: SeaPlan = { embark: tr.embark, landAt: landing.landAt, landPoint: landing.landPoint, target, ...(landing.atSea ? { atSea: true } : {}) };
  const minutes = times.at(-1)! - t + (landing.atSea ? 0 : landingMinutes(state, nav, fleet.owner, landing.landAt) + landing.minutes);
  return { voyage: { points: route.points, times }, plan, minutes };
}

/** Avvia la nuova rotta del trasporto (`planTransport`). Modifica `fleet`. */
export function startTransport(fleet: Fleet, p: { voyage: { points: LngLat[]; times: number[] }; plan: SeaPlan }): void {
  const tr = fleet.transport!;
  fleet.position = p.voyage.points[0]!;
  fleet.voyage = p.voyage;
  fleet.port = null;
  const { atSea: _, ...rest } = tr;
  fleet.transport = { ...rest, ...p.plan, phase: "sailing", until: p.voyage.times.at(-1)! };
}

/** Ferma in mare il trasporto in navigazione, che resta lì in attesa di ordini. Modifica `fleet`. */
export function haltTransport(fleet: Fleet, t: number): void {
  const at = fleetPosition(fleet, t);
  fleet.position = at;
  fleet.voyage = null;
  fleet.transport = { ...fleet.transport!, landAt: at, landPoint: at, target: at, atSea: true, phase: "afloat", until: t };
}

/** Porti d'imbarco provati (i più promettenti in linea d'aria). */
const EMBARK_CANDIDATES = 6;
/** Porti vicini all'armata provati per primi, e quanti se ne provano in tutto. */
const NEAR_PORTS = 4;
const EMBARK_TRIES = 24;
/** Punti di sbarco provati (i più vicini alla meta, in territorio dove si può entrare). */
const LANDING_CANDIDATES = 4;
/** Punti di sbarco raccolti prima di scartare quelli in territorio altrui. */
const LANDING_SEARCH = 24;

/** Minuti d'imbarco nella provincia: meno con un porto o un cantiere navale. */
export function boardingMinutes(state: GameState, province: ProvinceId): number {
  return buildingLevel(state, province, "port") > 0 || buildingLevel(state, province, "shipyard") > 0 ? NAVAL.boardPortMinutes : NAVAL.boardMinutes;
}

/** Minuti di sbarco: meno nel porto (con porto o cantiere) di una provincia amica, di più su una costa aperta. */
export function landingMinutes(state: GameState, nav: NavData, nation: NationId, landAt: LngLat): number {
  const cell = cellAt(nav, landAt);
  const harbor = nav.sea?.harbor;
  if (harbor)
    for (let i = 0; i < harbor.length; i++) {
      if (harbor[i] !== cell) continue;
      const id = nav.provinceIds[i]!;
      if (mayDock(state, nation, state.provinces[id]?.owner ?? "") && boardingMinutes(state, id) === NAVAL.boardPortMinutes) return NAVAL.landPortMinutes;
    }
  return NAVAL.landMinutes;
}

/** Piano per portare un'armata di `nation` da `from` a `target` passando per il mare, o il motivo per cui non si può. */
export function planAmphibious(state: GameState, nav: NavData, nation: NationId, from: LngLat, target: LngLat, mover: Mover): AmphibiousPlan | string {
  if (!nav.sea) return "Punto non raggiungibile via terra.";
  const landing = landingFor(state, nav, nation, target, mover);
  if (typeof landing === "string") return landing;

  const closed = closedStraits(state, nav, nation);
  const ports = nav.provinceIds
    .map((id, i) => ({ id, cell: nav.sea!.harbor[i]! }))
    .filter((p) => p.cell >= 0 && mayDock(state, nation, state.provinces[p.id]?.owner ?? ""))
    .map((p) => ({ ...p, at: cellCenter(nav, p.cell) }))
    .sort((a, b) => flatKm(from, a.at) + flatKm(a.at, landing.landAt) - (flatKm(from, b.at) + flatKm(b.at, landing.landAt)));
  // Prima i porti vicini all'armata, poi quelli verso la meta: da Londra per Singapore il porto "in linea d'aria" sarebbe in
  // Palestina, dove a piedi non si arriva (mappa del mondo, 13/12/2026).
  const near = [...ports].sort((a, b) => flatKm(from, a.at) - flatKm(from, b.at)).slice(0, NEAR_PORTS);
  const usable: { id: ProvinceId; at: LngLat; route: Route; least: number }[] = [];
  let tried = 0;
  for (const p of new Set([...near, ...ports])) {
    if (usable.length >= EMBARK_CANDIDATES || tried++ >= EMBARK_TRIES) break;
    const embarkPoint = shoreOf(nav, p.cell, p.id);
    if (!embarkPoint) continue;
    const route = flatKm(from, embarkPoint) < 0.5 ? { points: [from, from], onRoad: [false], rail: [0], terrain: [1], km: 0 } : planRoute(state, nav, nation, from, embarkPoint, mover);
    if (!route) continue;
    usable.push({ id: p.id, at: p.at, route, least: (route.km / mover.speedKmh) * 60 + (flatKm(p.at, landing.landAt) / travelKmh(NAVAL.transportKmh)) * 60 });
  }
  let best: AmphibiousPlan | null = null;
  // Dal più promettente: si smette quando nemmeno in linea d'aria si farebbe prima.
  for (const p of usable.sort((a, b) => a.least - b.least)) {
    const { route } = p;
    if (best && p.least >= best.minutes) break;
    const sea = findSeaRoute(nav, p.at, landing.landAt, { closedStraits: closed, exact: true });
    if (!sea) continue;
    const minutes =
      (route.km / mover.speedKmh) * 60 +
      boardingMinutes(state, p.id) +
      (sea.km / travelKmh(NAVAL.transportKmh)) * 60 +
      (landing.atSea ? 0 : landingMinutes(state, nav, nation, landing.landAt)) +
      landing.minutes;
    if (!best || minutes < best.minutes)
      best = { route, plan: { embark: p.id, landAt: landing.landAt, landPoint: landing.landPoint, target, ...(landing.atSea ? { atSea: true } : {}) }, minutes };
  }
  return best ?? "Nessun porto da cui imbarcarsi verso la meta (servono un porto tuo o di chi ti concede il passaggio, e una rotta libera).";
}

/**
 * Punto a terra dell'approdo (dove l'armata sale a bordo e scende): il puntino sulla costa in fondo alla sua linea, quello
 * disegnato. Senza rete fissa (mappe di prova), la cella della provincia vicina alla cella di mare.
 */
export function shoreOf(nav: NavData, seaCell: number, province: ProvinceId): LngLat | null {
  const index = nav.provinceIds.indexOf(province) + 1;
  return landingPoint(nav, index) ?? shorePoint(nav, seaCell, index);
}

/**
 * Punti di sbarco vicino alla meta, dal più vicino: una cella di mare navigabile e la cella di terra accanto più vicina alla meta.
 * Si cercano ad anelli quadrati intorno alla meta, fino a `NAVAL.landingSearchCells`.
 */
export function landingPoints(nav: NavData, target: LngLat, count = LANDING_CANDIDATES): { landAt: LngLat; landPoint: LngLat }[] {
  // Con la rete fissa tra le province si sbarca solo negli approdi delle province sulla costa (i punti disegnati).
  if (hasNetwork(nav) && nav.sea) {
    const out: { landAt: LngLat; landPoint: LngLat; km: number }[] = [];
    nav.provinceIds.forEach((id, i) => {
      const cell = nav.sea!.harbor[i]!;
      if (cell < 0) return;
      const landPoint = shoreOf(nav, cell, id);
      if (landPoint) out.push({ landAt: cellCenter(nav, cell), landPoint, km: flatKm(landPoint, target) });
    });
    return out
      .sort((a, b) => a.km - b.km)
      .slice(0, count)
      .map(({ landAt, landPoint }) => ({ landAt, landPoint }));
  }
  const { width, height } = nav.grid;
  const home = cellAt(nav, target);
  if (home < 0) return [];
  const c0 = home % width;
  const r0 = Math.floor(home / width);
  const found: { landAt: LngLat; landPoint: LngLat; km: number }[] = [];
  for (let d = 1; d <= NAVAL.landingSearchCells && found.length < count; d++) {
    for (let r = r0 - d; r <= r0 + d; r++)
      for (let c = c0 - d; c <= c0 + d; c++) {
        if (Math.max(Math.abs(r - r0), Math.abs(c - c0)) !== d || c < 0 || r < 0 || c >= width || r >= height) continue;
        const cell = r * width + c;
        if (!isNavigable(nav, cell) || nav.sea!.strait[cell]) continue;
        let land = -1;
        let landKm = Infinity;
        for (let dr = -1; dr <= 1; dr++)
          for (let dc = -1; dc <= 1; dc++) {
            const nc = c + dc;
            const nr = r + dr;
            if (nc < 0 || nr < 0 || nc >= width || nr >= height) continue;
            const n = nr * width + nc;
            if (nav.grid.province[n]! === 0) continue;
            const km = flatKm(cellCenter(nav, n), target);
            if (km < landKm) [land, landKm] = [n, km];
          }
        if (land >= 0) found.push({ landAt: cellCenter(nav, cell), landPoint: cellCenter(nav, land), km: landKm });
      }
  }
  return found.sort((a, b) => a.km - b.km).map(({ landAt, landPoint }) => ({ landAt, landPoint }));
}

// --- Motore ---

/** L'armata è arrivata al porto d'imbarco: diventa un trasporto ormeggiato lì, che parte a imbarco finito. Modifica `s`. */
export function embark(s: GameState, nav: NavData, army: Army, t: number): void {
  const plan = army.seaPlan!;
  army.seaPlan = null;
  const i = nav.provinceIds.indexOf(plan.embark);
  const cell = i >= 0 ? (nav.sea?.harbor[i] ?? -1) : -1;
  // Il porto non è più utilizzabile (perso, accordo revocato): l'armata resta a terra.
  if (cell < 0 || !mayDock(s, army.owner, s.provinces[plan.embark]?.owner ?? "")) return;
  const fleet = newFleet(s, army.owner, cellCenter(nav, cell), plan.embark);
  fleet.transport = {
    ...plan,
    army: { ...army, move: null, halted: null, departure: null, task: null, seaPlan: null },
    phase: "boarding",
    until: t + boardingMinutes(s, plan.embark),
  };
  delete s.armies[army.id];
}

/** L'armata del trasporto torna a terra in `at` (e, se c'è una meta, ci marcia). Modifica `s`. */
function disembark(s: GameState, nav: NavData, fleet: Fleet, at: LngLat, target: LngLat | null, t: number): void {
  const army: Army = { ...fleet.transport!.army, position: at, settledAt: t };
  delete s.fleets[fleet.id];
  if (army.units.length === 0) return;
  s.armies[army.id] = army;
  if (!target) return;
  const mover = moverOf(army);
  const route = flatKm(at, target) < 0.5 ? null : planRoute(s, nav, army.owner, at, target, mover);
  if (route) army.move = scheduleRoute(route, mover, t);
}

/**
 * Trasporti al minuto `t`: a imbarco finito partono per lo sbarco (se la rotta è chiusa l'armata torna a terra),
 * arrivati sbarcano, a sbarco finito l'armata è a terra e prosegue verso la meta. Modifica `s`; true se sono cambiate le armate.
 */
export function transportOps(s: GameState, world: { nav?: NavData }, t: number): boolean {
  const { nav } = world;
  if (!nav) return false;
  let changed = false;
  for (const fleet of Object.values(s.fleets)) {
    const tr = fleet.transport;
    if (!tr) continue;
    if (tr.phase === "boarding" && tr.until <= t) {
      const sea = findSeaRoute(nav, fleet.position, tr.landAt, { closedStraits: closedStraits(s, nav, fleet.owner), exact: true });
      if (!sea) {
        disembark(s, nav, fleet, tr.army.position, null, t);
        changed = true;
        continue;
      }
      const times = [t];
      for (let i = 1; i < sea.points.length; i++) times.push(times[i - 1]! + (flatKm(sea.points[i - 1]!, sea.points[i]!) / travelKmh(NAVAL.transportKmh)) * 60);
      fleet.voyage = { points: sea.points, times };
      fleet.position = sea.points[0]!;
      fleet.port = null;
      fleet.transport = { ...tr, phase: "sailing", until: times[times.length - 1]! };
    } else if (tr.phase === "sailing" && fleet.voyage && fleet.voyage.times[fleet.voyage.times.length - 1]! <= t) {
      fleet.position = fleet.voyage.points[fleet.voyage.points.length - 1]!;
      fleet.voyage = null;
      // Meta in mare: il trasporto resta lì in attesa di ordini.
      fleet.transport = tr.atSea ? { ...tr, phase: "afloat", until: t } : { ...tr, phase: "landing", until: t + landingMinutes(s, nav, fleet.owner, tr.landAt) };
    } else if (tr.phase === "landing" && tr.until <= t) {
      const province = provinceIdAt(nav, tr.landPoint);
      logEvent(s, { time: t, type: "landing", owner: fleet.owner, at: tr.landPoint, province, provinceOwner: province ? (s.provinces[province]?.owner ?? null) : null });
      disembark(s, nav, fleet, tr.landPoint, tr.target, t);
      changed = true;
    }
  }
  return changed;
}

/** Prossimo minuto in cui un trasporto cambia fase (fine imbarco o sbarco; l'arrivo è quello della navigazione). */
export function nextTransportEvent(s: GameState): number {
  let next = Infinity;
  for (const f of Object.values(s.fleets)) {
    const tr = f.transport;
    if (tr && tr.phase !== "sailing" && tr.until > s.time) next = Math.min(next, tr.until);
  }
  return next;
}
