import { BUILDING_TYPES, type BuildingId } from "../data/buildings.js";
import { DIPLOMACY, OPINION } from "../data/diplomacy.js";
import { TRADE } from "../data/economy.js";
import { isAircraftType, productionType, type ProducibleId } from "../data/air.js";
import { CONVOY, isShipType } from "../data/naval.js";
import { UNIT_TYPES } from "../data/units.js";
import type { LngLat, MainResourceId, MapData, NationId, ProvinceId, ResourceId } from "../map/types.js";
import { provinceIdAt } from "../nav/grid.js";
import type { NavData } from "../nav/types.js";
import {
  addChatMessage,
  applyAgreement,
  atWar,
  changeOpinion,
  closeProposal,
  hasEmbargo,
  isHuman,
  logEvent,
  mayEnter,
  pairKey,
  proposalMissing,
  relationOf,
  startWar,
} from "./diplomacy.js";
import { planLongTransfer, startLongTransfer } from "./airTransfer.js";
import { abortStrike, planStrike, startStrike, startTransfer, transferMissing, patrolMissing, repairSquadron, repairSquadronOption, startPatrol, stopPatrol } from "./air.js";
import { buildOptions, recruitMinutes, recruitMissing, repairOption, startProductionLines } from "./buildings.js";
import { canAfford, pay, refund } from "./economy.js";
import { mapIndex } from "./mapIndex.js";
import { cancelMarketOrder, marketOrderMissing, placeMarketOrder, roundPrice } from "./market.js";
import { armyPosition, moverOf, scheduleRoute } from "./movement.js";
import type { AgreementKind, Army, ArmyId, FireMode, Fleet, FleetId, GameState, ProposalKind, Squadron, SquadronId, StraitPolicy, WorkType } from "./state.js";
import { importCapacityPerDay } from "./trade.js";
import { seaImportsPerDay, sendTopUpConvoy } from "./convoys.js";
import { botAnswer } from "./botMind.js";
import { unitCostAt } from "../data/research.js";
import { cancelResearch, researchLevel, researchMissing, startResearch } from "./research.js";
import { availableWorks, countRole, roleSpeed, workMinutes } from "./works.js";
import { haltTransport, planTransport, startTransport } from "./amphibious.js";
import { MAX_WAYPOINTS, marchPlanVia, remainingVia, replanMarches, validWaypoints } from "./waypoints.js";
import { fleetPosition, haltFleet, planVoyage, startVoyage } from "./navy.js";
import { fleetInBattle } from "./navalCombat.js";
import { armyRangeKm, engagements } from "./combat.js";

// Ordini dei giocatori. Ogni ordine viene validato qui: oggi lo usa il browser,
// domani il server, che non dovrà mai fidarsi del client.

export type Order =
  /** Arruola un'unità o costruisce un aereo o una nave in una città (gli aerei escono in una squadriglia alla base della città, le navi in una flotta nel suo porto). */
  | { type: "recruit"; province: ProvinceId; unitType: ProducibleId }
  /** Trasferisce una squadriglia a terra in un'altra base entro la portata. */
  | { type: "fly"; squadron: SquadronId; base: string }
  /** Attacco aereo a un'armata nemica (anche a una squadriglia in volo: cambia rotta). */
  | { type: "airStrike"; squadron: SquadronId; target: string }
  /** Annulla l'attacco: la squadriglia rientra (o atterra allo scalo verso cui volava). */
  | { type: "cancelStrike"; squadron: SquadronId }
  /** Pattuglia su un punto entro il raggio d'azione; `stopPatrol` la fa rientrare. */
  | { type: "patrol"; squadron: SquadronId; at: LngLat }
  | { type: "stopPatrol"; squadron: SquadronId }
  /** Ripara gli aerei danneggiati a terra, pagando; la squadriglia resta a terra fino a fine lavori. */
  | { type: "repairSquadron"; squadron: SquadronId }
  /**
   * Marcia verso un punto. `attack`: al contatto va all'assalto ("Attacca") invece di difendersi ("Muovi").
   * `delayMinutes`: parte dopo questo tempo ("Ritarda"); intanto resta ferma dov'è.
   * `rail`: può prendere il treno dove fa guadagnare tempo.
   */
  /** `via`: tappe da toccare in ordine prima della meta ("Aggiungi tappa", al massimo `MAX_WAYPOINTS`). */
  | {
      type: "move";
      army: ArmyId;
      target: LngLat;
      attack?: boolean;
      delayMinutes?: number;
      rail?: boolean;
      via?: LngLat[];
      /** Passare a guado i fiumi senza ponte invece di girare intorno. */
      ford?: boolean;
      /** Far saltare i ponti (e i ponti di barche) appena passati. */
      blow?: boolean;
      /** Il genio costruisce un ponte di barche dove il fiume non ha ponte (invece del guado o del giro). */
      build?: boolean;
    }
  | { type: "stop"; army: ArmyId }
  /** Controllo del fuoco delle unità con gittata. */
  | { type: "fireMode"; army: ArmyId; mode: FireMode }
  /** Marcia forzata (solo in marcia): più veloce, ma le unità perdono vita. */
  | { type: "forcedMarch"; army: ArmyId; on: boolean }
  /** Naviga verso un punto di mare (o l'approdo di una provincia: lì la flotta si ormeggia se il porto è amico). */
  | { type: "sail"; fleet: FleetId; target: LngLat }
  | { type: "stopFleet"; fleet: FleetId }
  /**
   * Divide un gruppo: le unità indicate (per id) formano un gruppo nuovo nello stesso punto, fermo.
   * Si può anche in marcia o in navigazione (il resto prosegue, alla velocità delle unità rimaste), non in battaglia.
   * Le squadriglie si dividono solo a terra.
   */
  | { type: "splitArmy"; army: ArmyId; units: string[] }
  | { type: "splitFleet"; fleet: FleetId; ships: string[] }
  | { type: "splitSquadron"; squadron: SquadronId; aircraft: string[] }
  | { type: "declareWar"; against: NationId }
  | { type: "work"; army: ArmyId; work: WorkType }
  | { type: "cancelWork"; army: ArmyId }
  /** Costruisce il prossimo livello di un edificio nella provincia (non quelli del genio). */
  | { type: "build"; province: ProvinceId; building: BuildingId }
  /** Annulla la costruzione in corso: le risorse tornano indietro. */
  | { type: "cancelBuild"; province: ProvinceId }
  /** Ripara un edificio danneggiato (tasto Ripara): occupa il cantiere della provincia come una costruzione. */
  | { type: "repairBuilding"; province: ProvinceId; building: BuildingId }
  /** Contratto con il mercato estero: quanto comprare al giorno (0 = nessun contratto). */
  | { type: "setImport"; resource: ResourceId; perDay: number }
  /** Proposta diplomatica: un bot risponde subito, un giocatore entro la scadenza. */
  | { type: "propose"; to: NationId; kind: ProposalKind }
  | { type: "answerProposal"; id: string; accept: boolean }
  | { type: "withdrawProposal"; id: string }
  /** Revoca un accordo (passaggio, visione condivisa, alleanza): non serve il consenso dell'altro. */
  | { type: "revokeAgreement"; with: NationId; kind: AgreementKind }
  | { type: "setEmbargo"; against: NationId; on: boolean }
  /** Regola negli stretti che controlli verso i convogli di `against` (null = passaggio libero). */
  | { type: "setStraitPolicy"; against: NationId; policy: StraitPolicy | null }
  | { type: "sendMessage"; to: NationId; text: string }
  /** Ordine in borsa: vendere o comprare `amount` unità a `price` di denaro l'una. */
  | { type: "placeMarketOrder"; side: "buy" | "sell"; resource: MainResourceId; amount: number; price: number }
  | { type: "cancelMarketOrder"; id: string }
  /** Ricerca del prossimo livello di una linea (un'unità, un aereo o una nave), e il suo annullamento. */
  | { type: "research"; line: ProducibleId }
  | { type: "cancelResearch"; line: ProducibleId };

export type OrderResult = { ok: true; state: GameState } | { ok: false; error: string };

export interface World {
  map: MapData;
  nav: NavData;
}

/**
 * Applica un ordine della nazione `nation` al minuto `state.time`
 * (chi chiama deve prima portare la partita all'ora attuale con `advance`).
 */
export function applyOrder(state: GameState, world: World, nation: NationId, order: Order): OrderResult {
  switch (order.type) {
    case "recruit":
      return recruit(state, world.map, nation, order.province, order.unitType);
    case "move":
      if (order.via !== undefined && !validWaypoints(order.via)) return fail(`Tappe non valide (al massimo ${MAX_WAYPOINTS}).`);
      return move(state, world.nav, nation, order.army, order.target, order.attack ?? false, order.delayMinutes ?? 0, order.rail ?? false, order.via ?? [], {
        ford: order.ford ?? false,
        blow: order.blow ?? false,
        build: order.build ?? false,
      });
    case "fly":
      return flyTo(state, world.map, world.nav, nation, order.squadron, order.base);
    case "airStrike":
      return airStrike(state, world.map, nation, order.squadron, order.target);
    case "patrol": {
      const current = state.squadrons[order.squadron];
      if (!current || current.owner !== nation) return fail("Squadriglia sconosciuta.");
      const missing = patrolMissing(state, world.map, current, order.at);
      if (missing) return fail(missing);
      const sq = { ...current };
      startPatrol(state, world.map, sq, order.at, state.time);
      return ok({ ...state, squadrons: { ...state.squadrons, [sq.id]: sq } });
    }
    case "stopPatrol": {
      const current = state.squadrons[order.squadron];
      if (!current || current.owner !== nation) return fail("Squadriglia sconosciuta.");
      if (!current.patrol) return fail("La squadriglia non è in pattuglia.");
      const next = { ...state, squadrons: { ...state.squadrons }, events: [...state.events] };
      const sq = { ...current };
      next.squadrons[sq.id] = sq;
      stopPatrol(next, world.map, sq, state.time);
      return ok(next);
    }
    case "repairSquadron": {
      const current = state.squadrons[order.squadron];
      if (!current || current.owner !== nation) return fail("Squadriglia sconosciuta.");
      const option = repairSquadronOption(state, current);
      if (typeof option === "string") return fail(option);
      const stock = { ...state.nations[nation]!.stock };
      if (!canAfford(stock, option.cost)) return fail("Risorse insufficienti.");
      pay(stock, option.cost);
      const sq = { ...current };
      repairSquadron(sq, option.minutes, state.time);
      return ok({ ...state, nations: { ...state.nations, [nation]: { ...state.nations[nation]!, stock } }, squadrons: { ...state.squadrons, [sq.id]: sq } });
    }
    case "cancelStrike":
      return cancelStrike(state, world.map, nation, order.squadron);
    case "stop":
      return stop(state, nation, order.army);
    case "sail":
      return sail(state, world.nav, nation, order.fleet, order.target);
    case "stopFleet":
      return stopFleet(state, nation, order.fleet);
    case "fireMode": {
      const army = state.armies[order.army];
      if (!army || army.owner !== nation) return fail("Armata non tua.");
      if (!["hold", "return", "free", "offensive"].includes(order.mode)) return fail("Modalità di fuoco non valida.");
      if (armyRangeKm(army) <= 0) return fail("L'armata non ha unità che sparano da lontano.");
      return ok({ ...state, armies: { ...state.armies, [order.army]: { ...army, fire: order.mode } } });
    }
    case "forcedMarch":
      return forcedMarch(state, world.nav, nation, order.army, order.on);
    case "splitArmy":
      return splitArmy(state, world.nav, nation, order.army, order.units);
    case "splitFleet":
      return splitFleet(state, world.nav, nation, order.fleet, order.ships);
    case "splitSquadron":
      return splitSquadron(state, nation, order.squadron, order.aircraft);
    case "declareWar":
      return declareWar(state, world, nation, order.against);
    case "work":
      return work(state, world, nation, order.army, order.work);
    case "cancelWork":
      return cancelWork(state, nation, order.army);
    case "build":
      return build(state, world.map, nation, order.province, order.building);
    case "repairBuilding":
      return repairBuilding(state, nation, order.province, order.building);
    case "cancelBuild":
      return cancelBuild(state, nation, order.province);
    case "setImport":
      return setImport(state, world.map, world.nav, nation, order.resource, order.perDay);
    case "propose":
      return propose(state, nation, order.to, order.kind);
    case "answerProposal":
      return answerProposal(state, nation, order.id, order.accept);
    case "withdrawProposal":
      return withdrawProposal(state, nation, order.id);
    case "revokeAgreement":
      return revokeAgreement(state, nation, order.with, order.kind);
    case "setEmbargo":
      return setEmbargo(state, world.map, nation, order.against, order.on);
    case "setStraitPolicy":
      return setStraitPolicy(state, world.map, nation, order.against, order.policy);
    case "sendMessage":
      return sendMessage(state, nation, order.to, order.text);
    case "placeMarketOrder":
      return marketOrder(state, nation, order.side, order.resource, order.amount, order.price);
    case "cancelMarketOrder":
      return cancelOrder(state, nation, order.id);
    case "research": {
      if (!isProducible(order.line)) return fail("Linea di ricerca sconosciuta.");
      const missing = researchMissing(state, nation, order.line);
      return missing ? fail(missing) : ok(startResearch(state, nation, order.line));
    }
    case "cancelResearch": {
      const next = isProducible(order.line) ? cancelResearch(state, nation, order.line) : null;
      return next ? ok(next) : fail("Nessuna ricerca in corso per questa unità.");
    }
  }
}

function recruit(state: GameState, map: MapData, nation: NationId, provinceId: ProvinceId, unitType: ProducibleId): OrderResult {
  const province = mapIndex(map).provinces.get(provinceId);
  const type = isProducible(unitType) ? productionType(unitType) : null;
  if (!province || !type) return fail("Provincia o unità sconosciuta.");
  if (state.provinces[provinceId]?.owner !== nation) return fail("Puoi arruolare solo nelle tue province.");
  if (province.type !== "urban") return fail("Si arruola solo nelle città.");
  const missing = recruitMissing(state, provinceId, unitType);
  if (missing) return fail(missing);
  const stock = state.nations[nation]!.stock;
  // L'unità nasce al livello ricercato ora, con il suo costo e il suo tempo.
  const level = researchLevel(state, nation, unitType);
  const cost = unitCostAt(unitType, level);
  if (!canAfford(stock, cost)) return fail("Risorse insufficienti.");

  const nextStock = { ...stock };
  pay(nextStock, cost);
  const queue = (state.production[provinceId] ?? []).map((item) => ({ ...item }));
  queue.push({ unitType, ...(level > 1 ? { level } : {}), durationMinutes: recruitMinutes(state, provinceId, unitType, level), finishesAt: null });
  startProductionLines(queue, state.time);
  return ok({
    ...state,
    nations: { ...state.nations, [nation]: { ...state.nations[nation]!, stock: nextStock } },
    production: { ...state.production, [provinceId]: queue },
  });
}

/** Accetta solo identificativi di unità o aerei esistenti (l'ordine può arrivare da un client non affidabile). */
function isProducible(id: string): id is ProducibleId {
  return isAircraftType(id) || isShipType(id) || id in UNIT_TYPES;
}

function sail(state: GameState, nav: NavData, nation: NationId, id: FleetId, target: LngLat): OrderResult {
  const current = state.fleets[id];
  if (!current || current.owner !== nation) return fail("Flotta sconosciuta.");
  // Il trasporto in mare: verso un altro punto di mare o allo sbarco.
  if (current.transport) {
    const p = planTransport(state, nav, current, target, state.time);
    if (typeof p === "string") return fail(p);
    const fleet = { ...current };
    startTransport(fleet, p);
    return ok({ ...state, fleets: { ...state.fleets, [id]: fleet } });
  }
  const voyage = planVoyage(state, nav, current, target, state.time);
  if (typeof voyage === "string") return fail(voyage);
  const fleet = { ...current };
  startVoyage(fleet, voyage);
  return ok({ ...state, fleets: { ...state.fleets, [id]: fleet } });
}

/** Gli id scelti per il gruppo nuovo, se sono validi: tutti del gruppo, senza doppioni, né nessuno né tutti. */
function detachment(all: { id: string }[], ids: unknown): Set<string> | string {
  if (!Array.isArray(ids) || ids.length === 0) return "Scegli almeno un'unità da staccare.";
  const picked = new Set(ids);
  if (picked.size !== ids.length || ids.some((id) => !all.some((u) => u.id === id))) return "Unità non valide.";
  if (picked.size >= all.length) return "Deve restare almeno un'unità nel gruppo di partenza.";
  return picked;
}

function splitArmy(state: GameState, nav: NavData, nation: NationId, armyId: ArmyId, ids: string[]): OrderResult {
  const army = state.armies[armyId];
  if (!army || army.owner !== nation) return fail("Armata non tua.");
  if (engagements(state, state.time).has(armyId)) return fail("In battaglia non si può dividere l'armata.");
  if (army.task) return fail("L'armata sta lavorando: prima annulla il lavoro.");
  const picked = detachment(army.units, ids);
  if (typeof picked === "string") return fail(picked);

  // Il gruppo staccato si ferma dove si trova adesso; il resto tiene i suoi ordini.
  const id = `a${state.nextId}`;
  const detached: Army = {
    id,
    owner: nation,
    units: army.units.filter((u) => picked.has(u.id)),
    position: armyPosition(army, state.time),
    move: null,
    attacking: false,
    halted: null,
    assault: false,
    useRail: false,
    departure: null,
    task: null,
    settledAt: army.move ? state.time : army.settledAt,
    seaPlan: null,
  };
  const rest: Army = { ...army, units: army.units.filter((u) => !picked.has(u.id)) };
  const next = { ...state, nextId: state.nextId + 1, armies: { ...state.armies, [armyId]: rest, [id]: detached } };
  if (!army.move) return ok(next);
  // In marcia: il resto riparte verso la stessa meta, alla velocità dell'unità più lenta rimasta.
  const target = army.seaPlan?.target ?? army.move.points[army.move.points.length - 1]!;
  const replanned = move(next, nav, nation, armyId, target, army.assault, 0, army.useRail, remainingVia(army, state.time), {
    ford: army.ford ?? false,
    blow: army.blowBridges ?? false,
    build: (army.buildPontoons ?? 0) > 0,
  });
  return replanned.ok ? ok({ ...replanned.state, armies: { ...replanned.state.armies, [armyId]: { ...replanned.state.armies[armyId]!, halted: army.halted } } }) : ok(next);
}

function splitFleet(state: GameState, nav: NavData | undefined, nation: NationId, fleetId: FleetId, ids: string[]): OrderResult {
  const fleet = state.fleets[fleetId];
  if (!fleet || fleet.owner !== nation) return fail("Flotta sconosciuta.");
  if (fleet.transport) return fail("Il trasporto resta intero fino allo sbarco.");
  if (fleet.convoy) return fail("Il convoglio resta intero fino al porto.");
  if (fleetInBattle(state, fleet, state.time)) return fail("In battaglia non si può dividere la flotta.");
  const picked = detachment(fleet.ships, ids);
  if (typeof picked === "string") return fail(picked);

  const id = `f${state.nextId}`;
  const detached: Fleet = { id, owner: nation, ships: fleet.ships.filter((s) => picked.has(s.id)), position: fleetPosition(fleet, state.time), voyage: null, port: fleet.voyage ? null : fleet.port };
  const rest: Fleet = { ...fleet, ships: fleet.ships.filter((s) => !picked.has(s.id)) };
  if (fleet.voyage && nav) {
    // In navigazione: il resto riparte verso la stessa meta, alla velocità della nave più lenta rimasta.
    const target = fleet.voyage.points[fleet.voyage.points.length - 1]!;
    const here = { ...rest, position: detached.position, voyage: null };
    const voyage = planVoyage(state, nav, here, target, state.time);
    if (typeof voyage !== "string") {
      Object.assign(rest, here);
      startVoyage(rest, voyage);
    }
  }
  return ok({ ...state, nextId: state.nextId + 1, fleets: { ...state.fleets, [fleetId]: rest, [id]: detached } });
}

function splitSquadron(state: GameState, nation: NationId, squadronId: SquadronId, ids: string[]): OrderResult {
  const sq = state.squadrons[squadronId];
  if (!sq || sq.owner !== nation) return fail("Squadriglia sconosciuta.");
  if (sq.flight || sq.mission) return fail("La squadriglia si divide solo a terra, nella sua base.");
  const picked = detachment(sq.aircraft, ids);
  if (typeof picked === "string") return fail(picked);
  const id = `s${state.nextId}`;
  const detached: Squadron = { ...sq, id, aircraft: sq.aircraft.filter((a) => picked.has(a.id)) };
  const rest: Squadron = { ...sq, aircraft: sq.aircraft.filter((a) => !picked.has(a.id)) };
  return ok({ ...state, nextId: state.nextId + 1, squadrons: { ...state.squadrons, [squadronId]: rest, [id]: detached } });
}

function stopFleet(state: GameState, nation: NationId, id: FleetId): OrderResult {
  const current = state.fleets[id];
  if (!current || current.owner !== nation) return fail("Flotta sconosciuta.");
  if (current.transport) {
    if (current.transport.phase !== "sailing" || !current.voyage) return fail("Il trasporto si ferma solo mentre naviga.");
    const fleet = { ...current };
    haltTransport(fleet, state.time);
    return ok({ ...state, fleets: { ...state.fleets, [id]: fleet } });
  }
  if (current.convoy) return fail("Il convoglio segue la sua rotta fino al porto.");
  if (!current.voyage) return fail("La flotta è già ferma.");
  const fleet = { ...current };
  haltFleet(fleet, state.time);
  return ok({ ...state, fleets: { ...state.fleets, [id]: fleet } });
}

function flyTo(state: GameState, map: MapData, nav: NavData | undefined, nation: NationId, id: SquadronId, base: string): OrderResult {
  const current = state.squadrons[id];
  if (!current || current.owner !== nation) return fail("Squadriglia sconosciuta.");
  const missing = transferMissing(state, map, current, base);
  if (missing?.startsWith("Troppo lontano")) {
    // Oltre la portata: scali nelle basi e, se serve, l'ultimo tratto a terra come convoglio.
    const plan = planLongTransfer(state, map, nav, current, base);
    if (typeof plan === "string") return fail(`${missing} ${plan.replace(/^Troppo lontano: /, "")}`);
    const sq = { ...current };
    startLongTransfer(state, map, sq, plan, state.time);
    return ok({ ...state, squadrons: { ...state.squadrons, [id]: sq } });
  }
  if (missing) return fail(missing);
  const sq = { ...current, transfer: null };
  startTransfer(state, sq, map, base, state.time);
  return ok({ ...state, squadrons: { ...state.squadrons, [id]: sq } });
}

function airStrike(state: GameState, map: MapData, nation: NationId, id: SquadronId, target: string): OrderResult {
  const current = state.squadrons[id];
  if (!current || current.owner !== nation) return fail("Squadriglia sconosciuta.");
  const plan = planStrike(state, map, current, target, state.time);
  if (typeof plan === "string") return fail(plan);
  const sq = { ...current };
  startStrike(state, map, sq, plan, state.time);
  return ok({ ...state, squadrons: { ...state.squadrons, [id]: sq } });
}

function cancelStrike(state: GameState, map: MapData, nation: NationId, id: SquadronId): OrderResult {
  const current = state.squadrons[id];
  if (!current || current.owner !== nation) return fail("Squadriglia sconosciuta.");
  if (!current.mission) return fail("Nessun attacco da annullare.");
  const next = { ...state, squadrons: { ...state.squadrons }, events: [...state.events] };
  const sq = { ...current };
  next.squadrons[id] = sq;
  abortStrike(next, map, sq, state.time);
  return ok(next);
}

/**
 * Se un'armata di `nation` marcia verso `target`, con chi entra in guerra?
 * Restituisce la nazione padrona del punto se oggi non c'è guerra né accordo, altrimenti null.
 * Serve all'interfaccia per chiedere conferma prima di dare l'ordine.
 */
export function wouldStartWar(state: GameState, nav: NavData, nation: NationId, target: LngLat): NationId | null {
  const id = provinceIdAt(nav, target);
  const owner = id ? state.provinces[id]?.owner : undefined;
  return owner && !mayEnter(state, nation, owner) ? owner : null;
}

/** Ritardo massimo di una partenza. */
const MAX_DELAY_MINUTES = 48 * 60;

function move(
  state: GameState,
  nav: NavData,
  nation: NationId,
  armyId: ArmyId,
  target: LngLat,
  attack: boolean,
  delayMinutes: number,
  useRail: boolean,
  via: LngLat[] = [],
  crossing: { ford: boolean; blow: boolean; build?: boolean } = { ford: false, blow: false },
): OrderResult {
  const army = state.armies[armyId];
  if (!army || army.owner !== nation) return fail("Armata non tua.");
  if (!(delayMinutes >= 0 && delayMinutes <= MAX_DELAY_MINUTES)) return fail("Ritardo non valido.");

  // Un'armata in marcia (anche se sta combattendo: è una ritirata) riparte dal punto in cui si trova adesso.
  const from = armyPosition(army, state.time);
  const engineers = countRole(army, "engineer");
  if (crossing.build && engineers === 0) return fail("Per costruire un ponte di barche serve il genio.");
  const buildPontoons = crossing.build ? workMinutes("pontoon", engineers, 1, roleSpeed(army, "engineer")) : undefined;
  const mover = moverOf(army, useRail, crossing.ford, buildPontoons);
  const plan = marchPlanVia(state, nav, nation, from, via, target, mover);
  if (typeof plan === "string") return fail(plan);
  const { route, seaPlan } = plan;
  if (route.km < 0.5 && !seaPlan) return fail("L'armata è già lì.");
  const base = {
    ...army,
    position: from,
    halted: null,
    task: null,
    assault: attack,
    useRail,
    ford: crossing.ford,
    buildPontoons,
    blowBridges: crossing.blow,
    seaPlan,
    via: via.length > 0 ? [...via] : null,
  };
  const refunded = refundTask(state, army);
  // Con il ritardo si ferma subito; il percorso si ricalcola alla partenza (nel frattempo la mappa può cambiare).
  const next =
    delayMinutes > 0
      ? { ...base, move: null, departure: { at: state.time + delayMinutes, target }, settledAt: army.move ? state.time : army.settledAt }
      : { ...base, move: scheduleRoute(route, mover, state.time), departure: null };
  return ok({ ...refunded, armies: { ...state.armies, [armyId]: next } });
}

/** Lo stato con le risorse del lavoro in corso dell'armata restituite (se ne aveva pagate). */
function refundTask(state: GameState, army: Army): GameState {
  const cost = army.task?.cost;
  if (!cost) return state;
  const stock = { ...state.nations[army.owner]!.stock };
  refund(stock, cost);
  return { ...state, nations: { ...state.nations, [army.owner]: { ...state.nations[army.owner]!, stock } } };
}

function declareWar(state: GameState, world: World, nation: NationId, against: NationId): OrderResult {
  if (against === nation || !world.map.nations.some((n) => n.id === against)) return fail("Nazione non valida.");
  if (atWar(state, nation, against)) return fail("Siete già in guerra.");
  const next = { ...state, relations: { ...state.relations }, events: [...state.events] };
  startWar(next, nation, against, state.time);
  // In territorio nemico si va più piano: chi è in marcia nelle due nazioni ricalcola la marcia da adesso.
  if (world.nav) {
    const nav = world.nav;
    const involved = (a: Army) => (a.owner === nation || a.owner === against) && (!!a.move || !!a.halted);
    next.armies = Object.fromEntries(Object.entries(state.armies).map(([id, a]) => [id, involved(a) ? { ...a } : a]));
    replanMarches(next, nav, state.time, involved);
  }
  return ok(next);
}

/** Accende o spegne la marcia forzata: la marcia in corso riparte da qui alla nuova velocità, verso la stessa meta. */
function forcedMarch(state: GameState, nav: NavData, nation: NationId, armyId: ArmyId, on: boolean): OrderResult {
  const army = state.armies[armyId];
  if (!army || army.owner !== nation) return fail("Armata non tua.");
  if (!army.move && !army.halted) return fail("La marcia forzata si ordina a un'armata in marcia.");
  if ((army.forced ?? false) === on) return ok(state);
  const flagged: Army = { ...army, forced: on };
  const next = { ...state, armies: { ...state.armies, [armyId]: flagged } };
  // Fermata dal combattimento: la velocità nuova vale quando riprende (il resto della marcia si ricalcola allora).
  if (!army.move) return ok(next);
  const target = army.seaPlan?.target ?? army.move.points[army.move.points.length - 1]!;
  const replanned = move(next, nav, nation, armyId, target, army.assault, 0, army.useRail, remainingVia(army, state.time), {
    ford: army.ford ?? false,
    blow: army.blowBridges ?? false,
    build: (army.buildPontoons ?? 0) > 0,
  });
  return replanned.ok ? replanned : ok(next);
}

function stop(state: GameState, nation: NationId, armyId: ArmyId): OrderResult {
  const army = state.armies[armyId];
  if (!army || army.owner !== nation) return fail("Armata non tua.");
  if (!army.move && !army.halted && !army.task && !army.departure) return fail("L'armata è già ferma.");
  // Si ferma dove si trova in questo momento (e non riprenderà la marcia dopo un combattimento).
  return ok({
    ...refundTask(state, army),
    armies: {
      ...state.armies,
      [armyId]: {
        ...army,
        position: armyPosition(army, state.time),
        move: null,
        halted: null,
        task: null,
        departure: null,
        seaPlan: null,
        via: null,
        forced: false,
        settledAt: army.move ? state.time : army.settledAt,
      },
    },
  });
}

/** Avvia un lavoro sul bersaglio più vicino (ponte, fiume, il punto dov'è l'armata o la sua provincia). */
function work(state: GameState, world: World, nation: NationId, armyId: ArmyId, type: WorkType): OrderResult {
  const army = state.armies[armyId];
  if (!army || army.owner !== nation) return fail("Armata non tua.");
  const option = availableWorks(state, world, army, state.time).find((o) => o.work === type);
  if (!option) return fail("Lavoro sconosciuto.");
  if (option.missing || !option.target) return fail(option.missing ?? "Niente su cui lavorare qui.");
  const task = { work: type, target: option.target, startedAt: state.time, finishesAt: state.time + option.minutes, ...(option.cost ? { cost: option.cost } : {}) };
  let nations = state.nations;
  if (option.cost) {
    const stock = { ...state.nations[nation]!.stock };
    pay(stock, option.cost);
    nations = { ...nations, [nation]: { ...nations[nation]!, stock } };
  }
  return ok({ ...state, nations, armies: { ...state.armies, [armyId]: { ...army, task } } });
}

function cancelWork(state: GameState, nation: NationId, armyId: ArmyId): OrderResult {
  const army = state.armies[armyId];
  if (!army || army.owner !== nation) return fail("Armata non tua.");
  if (!army.task) return fail("L'armata non sta lavorando.");
  return ok({ ...refundTask(state, army), armies: { ...state.armies, [armyId]: { ...army, task: null } } });
}

function build(state: GameState, map: MapData, nation: NationId, provinceId: ProvinceId, building: BuildingId): OrderResult {
  const province = mapIndex(map).provinces.get(provinceId);
  if (!province || !BUILDING_TYPES[building]) return fail("Provincia o edificio sconosciuto.");
  if (BUILDING_TYPES[building].byEngineers) return fail("Questo edificio lo costruisce il genio sul posto.");
  const option = buildOptions(state, province, nation).find((o) => o.building === building);
  if (!option) return fail("Qui non si può costruire.");
  if (option.missing) return fail(option.missing);
  const stock = { ...state.nations[nation]!.stock };
  pay(stock, option.cost);
  const construction = { building, level: option.level, startedAt: state.time, finishesAt: state.time + option.minutes, cost: option.cost };
  return ok({
    ...state,
    nations: { ...state.nations, [nation]: { ...state.nations[nation]!, stock } },
    construction: { ...state.construction, [provinceId]: construction },
  });
}

function repairBuilding(state: GameState, nation: NationId, provinceId: ProvinceId, building: BuildingId): OrderResult {
  if (state.provinces[provinceId]?.owner !== nation) return fail("Non è una tua provincia.");
  if (!BUILDING_TYPES[building]) return fail("Edificio sconosciuto.");
  const option = repairOption(state, provinceId, building);
  if (!option) return fail("L'edificio non è danneggiato.");
  if (state.construction[provinceId]) return fail("C'è già una costruzione in corso nella provincia.");
  const stock = { ...state.nations[nation]!.stock };
  if (!canAfford(stock, option.cost)) return fail("Risorse insufficienti.");
  pay(stock, option.cost);
  const level = state.buildings[provinceId]![building]!;
  const construction = { building, level, startedAt: state.time, finishesAt: state.time + option.minutes, cost: option.cost, repair: true };
  return ok({
    ...state,
    nations: { ...state.nations, [nation]: { ...state.nations[nation]!, stock } },
    construction: { ...state.construction, [provinceId]: construction },
  });
}

function cancelBuild(state: GameState, nation: NationId, provinceId: ProvinceId): OrderResult {
  const construction = state.construction[provinceId];
  if (state.provinces[provinceId]?.owner !== nation) return fail("Non è una tua provincia.");
  if (!construction) return fail("Nessuna costruzione in corso.");
  const stock = { ...state.nations[nation]!.stock };
  refund(stock, construction.cost);
  const { [provinceId]: _, ...rest } = state.construction;
  return ok({ ...state, nations: { ...state.nations, [nation]: { ...state.nations[nation]!, stock } }, construction: rest });
}

function setImport(state: GameState, map: MapData, nav: NavData | undefined, nation: NationId, resource: ResourceId, perDay: number): OrderResult {
  if (TRADE.prices[resource] === undefined) return fail("Questa risorsa non si compra all'estero.");
  if (!Number.isFinite(perDay) || perDay < 0 || perDay > TRADE.maxContractPerDay) return fail("Quantità non valida.");
  const n = state.nations[nation]!;
  // Tutti i contratti insieme non possono superare la capacità di importazione di adesso.
  const contracted = Object.entries(n.imports ?? {}).reduce((sum, [r, v]) => (r === resource ? sum : sum + (v ?? 0)), 0);
  const capacity = importCapacityPerDay(map, state, nation, nav).total;
  if (perDay > 0 && contracted + Math.round(perDay) > capacity)
    return fail(`Supera la capacità di importazione: restano ${Math.max(0, Math.floor(capacity - contracted))} al giorno.`);
  const { [resource]: _, ...others } = n.imports ?? {};
  const imports = perDay > 0 ? { ...others, [resource]: Math.round(perDay) } : others;
  const next: GameState = { ...state, nations: { ...state.nations, [nation]: { ...n, imports, stock: { ...n.stock } } }, fleets: { ...state.fleets } };
  // Se ora ne arriva di più via mare, il convoglio con la differenza parte subito (non a mezzanotte).
  if (nav) sendTopUpConvoy(next, { map, nav }, nation, seaImportsPerDay(map, state, nation, nav), state.time);
  return ok(next);
}

function propose(state: GameState, nation: NationId, to: NationId, kind: ProposalKind): OrderResult {
  // L'altro ha già proposto la stessa cosa: proporla vale come accettarla.
  const theirs = state.proposals.find((p) => p.status === "pending" && p.from === to && p.to === nation && p.kind === kind);
  if (theirs) return answerProposal(state, nation, theirs.id, true);
  const missing = proposalMissing(state, nation, to, kind);
  if (missing) return fail(missing);
  const next: GameState = { ...state, relations: { ...state.relations }, events: [...state.events] };
  const proposal = { id: `p${next.nextId++}`, from: nation, to, kind, time: state.time, expiresAt: state.time + DIPLOMACY.proposalHours * 60, status: "pending" as const };
  next.proposals = [...state.proposals, proposal];
  // I bot rispondono subito, con due parole nella chat.
  if (!isHuman(state, to)) {
    const answer = botAnswer(state, to, nation, kind);
    if (answer.accept) applyAgreement(next, nation, to, kind, state.time);
    closeProposal(next, proposal.id, answer.accept ? "accepted" : "rejected", state.time);
    addChatMessage(next, to, nation, answer.reason, state.time);
  }
  return ok(next);
}

function answerProposal(state: GameState, nation: NationId, id: string, accept: boolean): OrderResult {
  const p = state.proposals.find((x) => x.id === id);
  if (!p || p.to !== nation) return fail("Proposta sconosciuta.");
  if (p.status !== "pending" || p.expiresAt <= state.time) return fail("La proposta non è più valida.");
  const next: GameState = { ...state, relations: { ...state.relations }, events: [...state.events] };
  if (accept) {
    // Nel frattempo le cose possono essere cambiate (per esempio la pace è già fatta).
    const others = { ...next, proposals: state.proposals.filter((x) => x.id !== id) };
    const missing = proposalMissing(others, p.from, p.to, p.kind);
    if (missing) return fail(missing);
    applyAgreement(next, p.from, p.to, p.kind, state.time);
  }
  closeProposal(next, id, accept ? "accepted" : "rejected", state.time);
  return ok(next);
}

function withdrawProposal(state: GameState, nation: NationId, id: string): OrderResult {
  const p = state.proposals.find((x) => x.id === id);
  if (!p || p.from !== nation || p.status !== "pending") return fail("Proposta sconosciuta.");
  const next = { ...state };
  closeProposal(next, id, "withdrawn", state.time);
  return ok(next);
}

function revokeAgreement(state: GameState, nation: NationId, other: NationId, kind: AgreementKind): OrderResult {
  const r = relationOf(state, nation, other);
  if (kind === "alliance" ? !r.alliance : !r[kind]) return fail("Non c'è questo accordo.");
  const next: GameState = { ...state, relations: { ...state.relations, [pairKey(nation, other)]: { ...r, [kind]: false } }, events: [...state.events] };
  logEvent(next, { time: state.time, type: "revoked", kind, by: nation, against: other });
  return ok(next);
}

function setEmbargo(state: GameState, map: MapData, nation: NationId, against: NationId, on: boolean): OrderResult {
  if (against === nation || !map.nations.some((n) => n.id === against)) return fail("Nazione non valida.");
  if (hasEmbargo(state, nation, against) === on) return fail(on ? "L'embargo c'è già." : "Non c'è nessun embargo.");
  const n = state.nations[nation]!;
  const embargo = on ? [...(n.embargo ?? []), against].sort() : (n.embargo ?? []).filter((x) => x !== against);
  const next: GameState = { ...state, nations: { ...state.nations, [nation]: { ...n, embargo } }, events: [...state.events] };
  logEvent(next, { time: state.time, type: "embargo", by: nation, against, on });
  if (on) changeOpinion(next, against, nation, OPINION.embargo);
  return ok(next);
}

function setStraitPolicy(state: GameState, map: MapData, nation: NationId, against: NationId, policy: StraitPolicy | null): OrderResult {
  if (against === nation || !map.nations.some((n) => n.id === against)) return fail("Nazione non valida.");
  if (policy?.mode === "toll" && !(policy.rate > 0 && policy.rate <= CONVOY.maxToll))
    return fail(`Il pedaggio va da più di 0 al ${Math.round(CONVOY.maxToll * 100)}% del carico.`);
  const mine = { ...state.straitPolicies?.[nation] };
  if (policy) mine[against] = policy.mode === "toll" ? { mode: "toll", rate: Math.round(policy.rate * 100) / 100 } : { mode: "seize" };
  else delete mine[against];
  return ok({ ...state, straitPolicies: { ...state.straitPolicies, [nation]: mine } });
}

function sendMessage(state: GameState, nation: NationId, to: NationId, text: string): OrderResult {
  const clean = text.trim();
  if (to === nation || !state.nations[to]) return fail("Nazione non valida.");
  if (!clean) return fail("Messaggio vuoto.");
  if (clean.length > DIPLOMACY.messageMaxLength) return fail(`Al massimo ${DIPLOMACY.messageMaxLength} caratteri.`);
  const next = { ...state };
  addChatMessage(next, nation, to, clean, state.time);
  return ok(next);
}

function marketOrder(state: GameState, nation: NationId, side: "buy" | "sell", resource: MainResourceId, amount: number, price: number): OrderResult {
  const qty = Math.round(amount);
  const p = roundPrice(price);
  const missing = marketOrderMissing(state, nation, side, resource, qty, p);
  if (missing) return fail(missing);
  const next = { ...state };
  placeMarketOrder(next, { id: `m${next.nextId++}`, nation, side, resource, amount: qty, price: p, time: state.time });
  return ok(next);
}

function cancelOrder(state: GameState, nation: NationId, id: string): OrderResult {
  const order = state.market.orders.find((o) => o.id === id);
  if (!order || order.nation !== nation) return fail("Ordine sconosciuto.");
  const next = { ...state };
  cancelMarketOrder(next, id);
  return ok(next);
}

const ok = (state: GameState): OrderResult => ({ ok: true, state });
const fail = (error: string): OrderResult => ({ ok: false, error });
