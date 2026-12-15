import { lngDelta } from "../geo.js";
import { AIRCRAFT_TYPES, isAircraftType, type AircraftTypeId } from "../data/air.js";
import { STARTING_BUILDINGS } from "../data/buildings.js";
import { COMBAT } from "../data/combat.js";
import { ENGINEERING } from "../data/engineering.js";
import { ECONOMY, RESOURCE_IDS, type EconomyConfig } from "../data/economy.js";
import { MOVEMENT } from "../data/movement.js";
import { ARMOR_CLASSES, STARTING_ARMIES, UNIT_TYPES, type UnitTypeId } from "../data/units.js";
import type { LngLat, MapData, NationId, Terrain } from "../map/types.js";
import { cellAt, flatKm, provinceIdAt } from "../nav/grid.js";
import { networkNode, networkPoint } from "../nav/network.js";
import { gameBridges } from "../nav/types.js";
import type { NavData } from "../nav/types.js";
import { airOps, evacuateBases, nextAirEvent } from "./air.js";
import { CONVOY, isShipType } from "../data/naval.js";
import { applyFiction } from "./fiction.js";
import { applyScenario } from "./scenario.js";
import { convoyOps, dispatchConvoys, nextConvoyEvent } from "./convoys.js";
import { botDiplomacy } from "./bots.js";
import { botDefense } from "./botDefense.js";
import { BOT_ATTACK, BOT_DEFENSE, BOT_ECONOMY, BOT_FORCES, BOT_SUPPORT } from "../data/bots.js";
import { botAttack } from "./botAttack.js";
import { botEconomy } from "./botEconomy.js";
import { botForces } from "./botForces.js";
import { botNavy } from "./botNavy.js";
import { botAir } from "./botAir.js";
import { navalFight } from "./navalCombat.js";
import { embark, nextTransportEvent, transportOps } from "./amphibious.js";
import { completeResearch, nextResearchEvent } from "./research.js";
import { buildingStrength, maxHpOf } from "../data/research.js";
import { dockedFleet, harborPoint, navalOps, newFleet, newShip, nextNavalEvent } from "./navy.js";
import { applyCapitalFall, applyCityTaken, militiaStrength, moraleContext, moraleTarget, nextMorale } from "./morale.js";
import { buildingLevel, downgradeBuildings, fortDamageFactor, startProductionLines } from "./buildings.js";
import {
  applyDamage,
  armyHealth,
  armyRangeKm,
  canFireAtRange,
  contactFraction,
  damageAgainst,
  efficiency,
  engagements,
  heal,
  isAttacking,
  lerp,
  lowerMorale,
  moraleDamage,
  rangedPart,
  segmentDistanceKm,
} from "./combat.js";
import { atWar, expireDiplomacy, logEvent, mayEnter, settleOpinions, startWar } from "./diplomacy.js";
import { nationProductionPerDay, netPerDayByNation, refund } from "./economy.js";
import { applyTradeTick } from "./trade.js";
import { mapIndex } from "./mapIndex.js";
import { checkVictory, defaultPlayable } from "./victory.js";
import { airTransferOps, nextTransferEvent } from "./airTransfer.js";
import { VICTORY } from "../data/victory.js";
import { armyPosition, moverOf, remainingRoute, scheduleRoute } from "./movement.js";
import { buildingDamage, buildingTargetInRange, hitBuildingsAt } from "./bombard.js";
import { damageBuildings } from "./buildings.js";
import { terrainAt } from "./terrain.js";
import { marchPlanVia, replanMarches } from "./waypoints.js";
import type { Army, ArmyId, GameState, ResourceAmounts, Squadron } from "./state.js";
import { countRole, nearestRiverCrossing, roleSpeed, targetStillValid, WORK_BUILDINGS } from "./works.js";

// Motore della partita: funzioni pure, nessun accesso a orologio di sistema o rete.
// Chi le usa (oggi il browser, domani il server) passa il tempo dall'esterno.

export interface NewGameOptions {
  playerNation: NationId;
  /** Ora reale di inizio partita (ms). */
  realNowMs: number;
  speed?: number;
  /** Seme degli eventi casuali (rivolte); di solito l'ora di inizio. */
  seed?: number;
  /** Soglia di vittoria in percentuale dei punti della mappa (di partenza `VICTORY.defaultPercent`). */
  victoryPercent?: number;
  /** Nazioni giocabili (di partenza quelle con 5 città); le altre ai bot. */
  playable?: NationId[];
  /** Tipo di partita: storica (di partenza) o fiction, con le nazioni giocabili alla pari (`game/fiction.ts`). */
  mode?: "historic" | "fiction";
  /** Rete di movimento: serve allo scenario per mettere le flotte nell'approdo del loro porto. */
  nav?: NavData;
}

export function createGame(map: MapData, options: NewGameOptions, economy: EconomyConfig = ECONOMY): GameState {
  if (!map.nations.some((n) => n.id === options.playerNation)) throw new Error(`Nazione sconosciuta: ${options.playerNation}`);
  const state: GameState = {
    mapId: map.id,
    clock: { realAnchorMs: options.realNowMs, gameAnchorMinutes: 0, speed: options.speed ?? 1 },
    time: 0,
    playerNation: options.playerNation,
    victory: {
      percent: Math.min(VICTORY.maxPercent, Math.max(VICTORY.minPercent, options.victoryPercent ?? VICTORY.defaultPercent)),
      playable: options.playable ?? defaultPlayable(map),
      winner: null,
    },
    provinces: Object.fromEntries(map.provinces.map((p) => [p.id, { owner: p.nation, morale: 100 }])),
    nations: {},
    armies: {},
    squadrons: {},
    fleets: {},
    production: {},
    buildings: {},
    construction: {},
    seed: options.seed ?? options.realNowMs,
    relations: {},
    proposals: [],
    chats: {},
    market: { orders: [], trades: [] },
    destroyedBridges: [],
    pontoons: {},
    hospitals: {},
    events: [],
    nextId: 1,
  };
  for (const p of map.provinces) {
    if (p.type === "urban") state.buildings[p.id] = { ...(p.isCapital ? STARTING_BUILDINGS.capital : STARTING_BUILDINGS.city) };
  }
  for (const n of map.nations) {
    const perDay = nationProductionPerDay(map, state, n.id, economy);
    const stock = Object.fromEntries(RESOURCE_IDS.map((r) => [r, perDay[r] * economy.startingStockDays])) as ResourceAmounts;
    stock.oil = Math.max(stock.oil, n.oilReserve ?? 0);
    state.nations[n.id] = { stock };
  }
  if (options.mode === "fiction") applyFiction(state, map, economy);
  // Armate iniziali: una nella capitale e una in ogni altra città. Nella fiction le giocabili hanno lo stesso esercito
  // (12/12/2026): capitale e altre 4 città; chi ha più città ne lascia senza, chi ne ha meno ha il resto nella capitale.
  const equal = options.mode === "fiction" ? equalArmies(map, state.victory!.playable) : null;
  for (const p of map.provinces) {
    if (p.type !== "urban") continue;
    const packs = equal?.has(p.nation) ? (equal.get(p.nation)!.get(p.id) ?? 0) : 1;
    if (packs === 0) continue;
    const army = newArmy(state, p.nation, (options.nav && provinceNodes(options.nav).get(p.id)) || p.center);
    const add = (units: Partial<Record<UnitTypeId, number>>) => {
      for (const [type, count] of Object.entries(units) as [UnitTypeId, number][])
        for (let i = 0; i < count; i++) army.units.push(newUnit(state, type));
    };
    add(p.isCapital ? STARTING_ARMIES.capital : STARTING_ARMIES.city);
    for (let i = 1; i < packs; i++) add(STARTING_ARMIES.city);
  }
  // Partita storica su una mappa con lo scenario (il mondo al 1° giugno 1939): le condizioni vere di quel giorno.
  if (options.mode !== "fiction" && map.scenario) applyScenario(state, map, map.scenario, options.nav);
  return state;
}

/** Quante armate di partenza (la sua più quelle "di città" in più) vanno in ogni città delle nazioni giocabili della fiction. */
function equalArmies(map: MapData, playable: readonly NationId[]): Map<NationId, Map<string, number>> {
  const out = new Map<NationId, Map<string, number>>();
  for (const nation of playable) {
    const cities = map.provinces
      .filter((p) => p.nation === nation && p.type === "urban")
      .sort((a, b) => Number(b.isCapital) - Number(a.isCapital) || b.population - a.population || (a.id < b.id ? -1 : 1));
    if (cities.length === 0) continue;
    const packs = new Map(cities.slice(0, VICTORY.playableMinCities).map((p) => [p.id, 1]));
    packs.set(cities[0]!.id, 1 + Math.max(0, VICTORY.playableMinCities - cities.length));
    out.set(nation, packs);
  }
  return out;
}

/** Cosa serve al motore: la mappa e, se c'è, la rete di movimento (per confini e territorio). */
export interface EngineWorld {
  map: MapData;
  nav?: NavData;
}

/**
 * Porta la partita fino al minuto di gioco `until`, elaborando gli eventi in ordine di tempo:
 * arruolamenti e lavori completati, partenze ritardate, controlli ogni 5 minuti (confini, contatti, conquiste, arrivi),
 * combattimenti e tick di produzione ogni 30 minuti, morale a ogni cambio giorno.
 * Il risultato dipende solo dallo stato e dal tempo, non da quante volte viene chiamata:
 * recuperare ore di assenza in un colpo equivale a giocarle passo passo.
 */
export function advance(state: GameState, world: EngineWorld, until: number, economy: EconomyConfig = ECONOMY): GameState {
  if (until <= state.time) return state;
  const { map } = world;
  const tick = economy.tickMinutes;
  const ticksPerDay = economy.dayMinutes / tick;
  const every = COMBAT.sampleMinutes;

  // Copia di lavoro delle parti che possono cambiare (lo stato ricevuto resta intatto).
  const s: GameState = {
    ...state,
    provinces: { ...state.provinces },
    nations: Object.fromEntries(Object.entries(state.nations).map(([id, n]) => [id, { ...n, stock: { ...n.stock } }])),
    armies: Object.fromEntries(
      Object.entries(state.armies).map(([id, a]) => [id, { ...a, units: a.units.map((u) => ({ ...u })) }]),
    ),
    squadrons: Object.fromEntries(Object.entries(state.squadrons).map(([id, sq]) => [id, { ...sq, aircraft: sq.aircraft.map((a) => ({ ...a })) }])),
    fleets: Object.fromEntries(
      Object.entries(state.fleets).map(([id, f]) => [
        id,
        {
          ...f,
          ships: f.ships.map((x) => ({ ...x })),
          ...(f.transport ? { transport: { ...f.transport, army: { ...f.transport.army, units: f.transport.army.units.map((u) => ({ ...u })) } } } : {}),
          ...(f.convoy ? { convoy: { ...f.convoy, cargo: { ...f.convoy.cargo } } } : {}),
        },
      ]),
    ),
    production: Object.fromEntries(Object.entries(state.production).map(([id, q]) => [id, q.map((item) => ({ ...item }))])),
    buildings: { ...state.buildings },
    construction: { ...state.construction },
    relations: { ...state.relations },
    destroyedBridges: [...state.destroyedBridges],
    pontoons: { ...state.pontoons },
    hospitals: { ...state.hospitals },
    events: [...state.events],
  };
  let rates = netPerDayByNation(map, s, economy);
  // Le armate ferme stanno sempre sulla rete (le iniziali nascono sul centro della provincia, i salvataggi di prima della
  // rete possono averle altrove): chi è fuori va sul punto della rete più vicino.
  if (world.nav)
    for (const a of Object.values(s.armies)) if (!a.move && !a.halted && !a.task) a.position = networkPoint(world.nav, a.position);

  for (;;) {
    const nextTick = (Math.floor(s.time / tick) + 1) * tick;
    const nextSample = (Math.floor(s.time / every) + 1) * every;
    let t = Math.min(nextTick, nextSample);
    for (const q of Object.values(s.production))
      for (const item of q) if (item.finishesAt !== null && item.finishesAt < t) t = item.finishesAt;
    for (const c of Object.values(s.construction)) if (c.finishesAt < t) t = c.finishesAt;
    for (const a of Object.values(s.armies)) {
      if (a.task && a.task.finishesAt < t) t = a.task.finishesAt;
      if (a.departure && a.departure.at < t) t = a.departure.at;
    }
    t = Math.min(t, nextResearchEvent(s), nextAirEvent(s), nextTransferEvent(s), nextNavalEvent(s), nextTransportEvent(s), nextConvoyEvent(s));
    if (t > until) break;
    s.time = t;

    let changed = completeProduction(s, world, t);
    changed = completeConstruction(s, t) || changed;
    changed = completeResearch(s, t) || changed;
    changed = completeWorks(s, world, t) || changed;
    depart(s, world, t);
    changed = airOps(s, world, t) || changed;
    changed = airTransferOps(s, world, t) || changed;
    changed = navalOps(s, world, t) || changed;
    changed = transportOps(s, world, t) || changed;
    changed = convoyOps(s, world, t) || changed;
    if (t === nextSample) {
      changed = expireDiplomacy(s, t) || changed;
      changed = sample(s, world, t) || changed;
      changed = checkVictory(s, world.map, t) || changed;
      // Difesa dei bot (botDefense.ts), ogni ora.
      if (t % BOT_DEFENSE.everyMinutes === 0) changed = botDefense(s, world, t) || changed;
      // Attacco dei bot in guerra (botAttack.ts), dopo la difesa.
      if (t % BOT_ATTACK.everyMinutes === 0) changed = botAttack(s, world, t) || changed;
      // Marina e aviazione dei bot (botNavy.ts, botAir.ts), poi la produzione militare (botForces.ts).
      if (t % BOT_SUPPORT.everyMinutes === 0) changed = botNavy(s, world, t) || changed;
      if (t % BOT_SUPPORT.everyMinutes === 0) changed = botAir(s, world, t) || changed;
      if (t % BOT_FORCES.everyMinutes === 0) changed = botForces(s, world) || changed;
      // Economia dei bot (botEconomy.ts), ogni 6 ore.
      if (t % BOT_ECONOMY.everyMinutes === 0) changed = botEconomy(s, world, t) || changed;
      // Basi perse (conquista, alleanza finita): gli aerei a terra se ne vanno o vanno persi.
      const before = Object.keys(s.squadrons).length;
      evacuateBases(s, map, t);
      changed = Object.keys(s.squadrons).length !== before || changed;
    }
    if (t === nextTick) {
      changed = fight(s, world, t) || changed;
      changed = navalFight(s, world, t) || changed;
    }
    // A ogni tick si ricalcola anche il mantenimento: navi in porto e aerei a terra costano meno (`IDLE_UPKEEP`).
    if (changed || t === nextTick) rates = netPerDayByNation(map, s, economy);

    if (t === nextTick) {
      for (const [id, perDay] of rates) {
        const stock = s.nations[id]!.stock;
        // Il mantenimento non porta le scorte sotto zero (le carenze avranno effetto sul morale).
        for (const r of RESOURCE_IDS) stock[r] = Math.max(0, stock[r] + perDay[r] / ticksPerDay);
      }
      applyTradeTick(s, map, ticksPerDay, economy, world.nav);
      if (t % CONVOY.departEveryMinutes === 0) dispatchConvoys(s, world, t);
      if (t % economy.dayMinutes === 0 && updateMorale(s, world, t)) rates = netPerDayByNation(map, s, economy);
      if (t % economy.dayMinutes === 0) {
        settleOpinions(s);
        // Diplomazia dei bot (bots.ts): decidono dopo che le opinioni si sono assestate.
        if (botDiplomacy(s, world, t)) rates = netPerDayByNation(map, s, economy);
      }
    }
  }
  s.time = until;
  return s;
}

/**
 * Unità pronte al minuto `t`: si uniscono all'armata ferma nella città o ne formano una nuova
 * (gli aerei alla squadriglia a terra nella città, le navi alla flotta ormeggiata nel suo porto).
 */
function completeProduction(s: GameState, world: EngineWorld, t: number): boolean {
  const { map } = world;
  let changed = false;
  for (const [provinceId, queue] of Object.entries(s.production)) {
    const center = mapIndex(map).provinces.get(provinceId)!.center;
    for (;;) {
      // La prima unità finita entro `t`, di qualsiasi edificio della città.
      let i = -1;
      for (let k = 0; k < queue.length; k++) {
        const f = queue[k]!.finishesAt;
        if (f !== null && f <= t && (i < 0 || f < queue[i]!.finishesAt!)) i = k;
      }
      if (i < 0) break;
      const done = queue.splice(i, 1)[0]!;
      const finishedAt = done.finishesAt!;
      const owner = s.provinces[provinceId]!.owner;
      if (isAircraftType(done.unitType)) {
        // Gli aerei escono nella squadriglia a terra nella città (la fabbrica aeronautica fa da base).
        const sq = Object.values(s.squadrons).find((x) => x.owner === owner && x.base === provinceId && !x.flight) ?? newSquadron(s, owner, provinceId);
        sq.aircraft.push(newAircraft(s, done.unitType, done.level));
      } else if (isShipType(done.unitType)) {
        const fleet = dockedFleet(s, owner, provinceId) ?? newFleet(s, owner, harborPoint(map, world.nav, provinceId), provinceId);
        fleet.ships.push(newShip(s, done.unitType, done.level));
      } else {
        // Sul nodo della città: il suo centro può cadere in una cella di un'altra provincia (Stoccolma finiva a Västerås,
        // e la difesa dei bot non vedeva mai la guarnigione e arruolava senza fine, 14/12/2026).
        const at = world.nav ? (provinceNodes(world.nav).get(provinceId) ?? networkPoint(world.nav, center)) : center;
        const army = idleArmyNear(s, owner, at) ?? newArmy(s, owner, at);
        army.units.push(newUnit(s, done.unitType, done.level));
      }
      // Il suo edificio passa alla prossima unità in attesa.
      startProductionLines(queue, finishedAt);
      changed = true;
    }
    if (queue.length === 0) delete s.production[provinceId];
  }
  return changed;
}

/** Edifici finiti al minuto `t`. */
function completeConstruction(s: GameState, t: number): boolean {
  let changed = false;
  for (const [provinceId, c] of Object.entries(s.construction)) {
    if (c.finishesAt > t) continue;
    delete s.construction[provinceId];
    if (c.repair) {
      // Riparazione finita: la condizione torna piena (se nel frattempo l'edificio c'è ancora).
      const conditions = { ...s.buildingCondition?.[provinceId] };
      delete conditions[c.building];
      s.buildingCondition = { ...s.buildingCondition, [provinceId]: conditions };
      if (Object.keys(conditions).length === 0) delete s.buildingCondition[provinceId];
      changed = true;
      continue;
    }
    s.buildings[provinceId] = { ...s.buildings[provinceId], [c.building]: c.level };
    logEvent(s, { time: c.finishesAt, type: "built", by: s.provinces[provinceId]!.owner, province: provinceId, building: c.building, level: c.level });
    changed = true;
  }
  return changed;
}

/**
 * La provincia passa a un'altra nazione (conquista o rivolta): morale basso, coda di arruolamento
 * e costruzione in corso perse, ogni edificio perde un livello.
 */
function transferProvince(s: GameState, map: MapData, provinceId: string, to: NationId) {
  // I pozzi sabotati restano tali: il nuovo padrone deve ripararli.
  const from = s.provinces[provinceId]?.owner;
  const sabotaged = s.provinces[provinceId]?.wellsSabotaged;
  const fiction = s.provinces[provinceId]?.fiction;
  s.provinces[provinceId] = { owner: to, morale: COMBAT.conqueredMorale, ...(sabotaged ? { wellsSabotaged: true } : {}), ...(fiction ? { fiction } : {}) };
  delete s.production[provinceId];
  delete s.construction[provinceId];
  const buildings = downgradeBuildings(s.buildings[provinceId]);
  if (buildings) s.buildings[provinceId] = buildings;
  else delete s.buildings[provinceId];
  // La nazione ha perso la propria capitale: morale giù nelle sue province, su in quelle che il conquistatore le ha tolto.
  if (from && applyCapitalFall(s, map, provinceId, from, to)) logEvent(s, { time: s.time, type: "capitalFallen", province: provinceId, from, to });
}

/**
 * Controllo ogni 5 minuti di quello che è successo nell'intervallo appena trascorso:
 * 1. un'armata entrata senza accordi nel territorio altrui provoca la dichiarazione di guerra;
 * 2. armate nemiche che arrivano a contatto si fermano (chi marciava va all'assalto);
 * 3. chi attraversa una provincia nemica senza difensori (nessuna armata nemica dentro) la conquista;
 * 4. chi è arrivato a destinazione si ferma e si unisce alle armate amiche lì presenti.
 * Dentro l'intervallo ogni armata si considera in moto rettilineo.
 */
function sample(s: GameState, world: EngineWorld, t: number): boolean {
  const { map, nav } = world;
  const t0 = t - COMBAT.sampleMinutes;
  const armies = Object.values(s.armies);
  const from = new Map<ArmyId, LngLat>();
  const to = new Map<ArmyId, LngLat>();
  for (const a of armies) {
    from.set(a.id, armyPosition(a, t0));
    to.set(a.id, armyPosition(a, t));
  }
  let changed = finishPontoons(s, world, t0, t);
  changed = blowPassedBridges(s, world, t0, t) || changed;

  if (nav)
    for (const a of armies) {
      if (!a.move) continue;
      const id = provinceIdAt(nav, to.get(a.id)!);
      const owner = id ? s.provinces[id]?.owner : undefined;
      if (owner && !mayEnter(s, a.owner, owner)) {
        startWar(s, owner, a.owner, t);
        // In territorio nemico si va più piano: chi è in marcia nelle due nazioni ricalcola la marcia da qui.
        replanMarches(s, nav, t, (x) => x.owner === owner || x.owner === a.owner);
      }
    }

  const stopAt = new Map<ArmyId, number>();
  for (let i = 0; i < armies.length; i++)
    for (let j = i + 1; j < armies.length; j++) {
      const a = armies[i]!;
      const b = armies[j]!;
      if ((!a.move && !b.move) || !atWar(s, a.owner, b.owner)) continue;
      const f = contactFraction(from.get(a.id)!, to.get(a.id)!, from.get(b.id)!, to.get(b.id)!, COMBAT.contactKm);
      if (f === null) continue;
      for (const x of [a, b]) if (x.move) stopAt.set(x.id, Math.min(stopAt.get(x.id) ?? 1, f));
      const at = lerp(from.get(a.id)!, to.get(a.id)!, f);
      logEvent(s, { time: t, type: "battle", at, province: nav ? provinceIdAt(nav, at) : null, nations: [a.owner, b.owner] });
    }
  for (const [id, f] of stopAt) {
    const a = s.armies[id]!;
    a.position = lerp(from.get(id)!, to.get(id)!, f);
    a.halted = remainingRoute(a.move!, t0 + f * COMBAT.sampleMinutes, a.position);
    a.move = null;
    a.settledAt = t;
    // Con "Attacca" va all'assalto; con "Muovi" si ferma e si difende.
    a.attacking = a.assault;
    to.set(id, a.position);
  }

  // Offensiva: l'artiglieria in marcia con un nemico a portata si ferma per mettersi in batteria e sparare.
  for (const a of Object.values(s.armies)) {
    if (!a.move || stopAt.has(a.id) || !offensiveHold(s, a, t)) continue;
    a.position = armyPosition(a, t);
    a.halted = remainingRoute(a.move, t, a.position);
    a.move = null;
    a.settledAt = t;
    to.set(a.id, a.position);
    changed = true;
  }

  const warring = new Set(Object.entries(s.relations).flatMap(([key, r]) => (r.war ? key.split("|") : [])));
  // Dove si trova ogni armata adesso (per sapere quali province sono difese).
  const inProvince = new Map<ArmyId, string | null>();
  if (nav) for (const a of armies) if (a.units.length > 0) inProvince.set(a.id, provinceIdAt(nav, to.get(a.id)!));
  for (const a of armies) {
    if (!warring.has(a.owner) || a.units.length === 0) continue;
    const p0 = from.get(a.id)!;
    const p1 = to.get(a.id)!;
    for (const { id, node } of crossedProvinces(world, p0, p1)) {
      const ps = s.provinces[id]!;
      if (!atWar(s, a.owner, ps.owner)) continue;
      // Passando dal nodo la provincia si prende se sul nodo non c'è un nemico (anche se ce ne sono altrove dentro);
      // senza nodo (isole senza strade) se dentro non c'è nessun nemico.
      const defended = node
        ? defendedNear(s, a.owner, node, t)
        : nav
          ? armies.some((b) => inProvince.get(b.id) === id && atWar(s, a.owner, b.owner))
          : defendedNear(s, a.owner, mapIndex(map).provinces.get(id)!.center, t);
      if (defended) continue;
      logEvent(s, { time: t, type: "conquest", province: id, from: ps.owner, to: a.owner });
      transferProvince(s, map, id, a.owner);
      applyCityTaken(s, map, id, a.owner);
      changed = true;
    }
  }

  for (const a of armies) {
    const move = a.move;
    if (!move || move.times[move.times.length - 1]! > t) continue;
    a.position = move.points[move.points.length - 1]!;
    a.move = null;
    a.settledAt = t;
    a.forced = false;
    // Arrivata al porto d'imbarco di una marcia oltre il mare: sale sul trasporto.
    if (a.seaPlan) {
      if (nav) embark(s, nav, a, t);
      else a.seaPlan = null;
      changed = true;
      continue;
    }
    const host = idleArmyNear(s, a.owner, a.position, a.id);
    if (host) {
      // L'artiglieria appena arrivata deve ancora mettersi in batteria.
      if (armyRangeKm(a) > 0) host.settledAt = t;
      host.units.push(...a.units);
      host.attacking ||= a.attacking;
      delete s.armies[a.id];
    }
  }
  return changed;
}

/**
 * Province che il tratto p0→p1 conquista (deciso il 18/11/2026): con la rete fissa quelle il cui nodo sta sul tratto
 * (entro `COMBAT.nodeCaptureKm`); le province senza nodo (isole senza strade) quelle attraversate (controllate ogni
 * `CROSS_STEP_KM`). Senza rete di movimento: quelle il cui centro sta vicino al tratto. `node` è il nodo, se c'è.
 */
function crossedProvinces(world: EngineWorld, p0: LngLat, p1: LngLat): { id: string; node: LngLat | null }[] {
  const { map, nav } = world;
  if (!nav) return map.provinces.filter((p) => segmentDistanceKm(p0, p1, p.center) <= COMBAT.captureKm).map((p) => ({ id: p.id, node: null }));
  const out = new Map<string, LngLat | null>();
  const nodes = provinceNodes(nav);
  if (nodes.size > 0)
    for (const [id, node] of nodes) if (segmentDistanceKm(p0, p1, node) <= COMBAT.nodeCaptureKm) out.set(id, node);
  const steps = Math.max(1, Math.ceil(flatKm(p0, p1) / CROSS_STEP_KM));
  for (let i = 0; i <= steps; i++) {
    const id = provinceIdAt(nav, lerp(p0, p1, i / steps));
    if (id && !out.has(id) && !nodes.has(id)) out.set(id, null);
  }
  return [...out].map(([id, node]) => ({ id, node }));
}

/** Nodo della rete di ogni provincia che ne ha uno (vuoto senza rete fissa). */
const nodeCache = new WeakMap<NavData, Map<string, LngLat>>();
function provinceNodes(nav: NavData): Map<string, LngLat> {
  let nodes = nodeCache.get(nav);
  if (!nodes) {
    nodes = new Map();
    nav.provinceIds.forEach((id, i) => {
      const node = networkNode(nav, i + 1);
      if (node) nodes!.set(id, node);
    });
    nodeCache.set(nav, nodes);
  }
  return nodes;
}

const CROSS_STEP_KM = 2;

/** C'è un'armata nemica di `nation` vicino al punto? */
function defendedNear(s: GameState, nation: NationId, at: LngLat, t: number): boolean {
  return Object.values(s.armies).some(
    (b) => b.units.length > 0 && atWar(s, nation, b.owner) && flatKm(armyPosition(b, t), at) <= COMBAT.contactKm,
  );
}

/**
 * Tick di combattimento: ogni armata a contatto con nemici colpisce il più vicino. Le armate non a contatto,
 * ferme e in batteria, con unità a gittata (artiglieria) colpiscono da lontano l'armata nemica più vicina entro la gittata,
 * senza risposta, e abbassano il morale della provincia dove si trova il bersaglio.
 * I danni si calcolano tutti sullo stato di inizio tick, poi si applicano insieme.
 * Dopo: chi non ha più nemici a portata smette l'assalto e, se era stato fermato durante una marcia,
 * la riprende; chi è fermo nel proprio territorio guarisce.
 */
function fight(s: GameState, world: EngineWorld, t: number): boolean {
  const engaged = engagements(s, t);
  const pos = new Map(Object.values(s.armies).map((a) => [a.id, armyPosition(a, t)]));
  const hits: Hit[] = [];
  let bombarded = false;
  // Difensori sommati (wiki del riferimento): le armate della stessa nazione che difendono (ferme, non all'assalto) a
  // contatto tra loro rispondono come un'armata sola, col limite di gruppo sull'insieme; spara la prima per id.
  const defenders = new Map<ArmyId, Army>(); // armata -> gruppo unito (solo per chi spara)
  const silent = new Set<ArmyId>();
  {
    const idle = Object.values(s.armies)
      .filter((a) => a.units.length > 0 && engaged.has(a.id) && !isAttacking(a))
      .sort((x, y) => (x.id < y.id ? -1 : 1));
    const seen = new Set<ArmyId>();
    for (const a of idle) {
      if (seen.has(a.id)) continue;
      const group = [a];
      seen.add(a.id);
      for (let i = 0; i < group.length; i++)
        for (const b of idle)
          if (!seen.has(b.id) && b.owner === a.owner && flatKm(pos.get(group[i]!.id)!, pos.get(b.id)!) <= COMBAT.contactKm) {
            seen.add(b.id);
            group.push(b);
          }
      if (group.length < 2) continue;
      defenders.set(a.id, { ...a, units: group.flatMap((g) => g.units) });
      for (const g of group.slice(1)) silent.add(g.id);
    }
  }
  for (const a of Object.values(s.armies)) {
    const foes = engaged.get(a.id);
    if (a.units.length === 0) continue;
    if (!foes) {
      if (canFireAtRange(a, t)) {
        const fire = rangedFire(s, world, a, pos, t);
        if (fire === "bombarded") bombarded = true;
        else hits.push(...fire);
      }
      continue;
    }
    if (silent.has(a.id)) continue;
    const shooter = defenders.get(a.id) ?? a;
    // Bersaglio: il nemico più vicino (a parità di distanza, il primo per identificativo).
    let target: Army | undefined;
    let best = Infinity;
    for (const id of [...foes].sort()) {
      const d = flatKm(pos.get(a.id)!, pos.get(id)!);
      if (d < best) [target, best] = [s.armies[id], d];
    }
    if (!target) continue;
    // Chi va all'assalto colpisce anche gli edifici (il "danno offensivo agli edifici" del riferimento).
    const building = isAttacking(a) ? buildingDamage(a.units.map((u) => UNIT_TYPES[u.type].vsBuilding * buildingStrength(u)), efficiency(armyHealth(a))) : 0;
    hits.push(...splashHits(s, a, shooter, target, pos, isAttacking(a), terrainAt(world.nav, pos.get(a.id)!), 0, building));
  }
  // Chi difende in una propria provincia fortificata subisce meno danni; in casa (province core) si colpisce di più e si
  // subisce di meno.
  for (const h of hits) {
    const at = pos.get(h.target.id)!;
    let factor = 1;
    if (world.nav && !isAttacking(h.target)) factor *= fortDamageFactor(s, provinceIdAt(world.nav, at), h.target.owner);
    if (atHome(s, world, h.target.owner, at)) factor *= 1 - COMBAT.homeDamageReduction;
    if (atHome(s, world, h.by.owner, pos.get(h.by.id) ?? at)) factor *= 1 + COMBAT.homeDamageBonus;
    for (const c of ARMOR_CLASSES) h.damage[c] *= factor;
  }

  let changed = bombarded;
  for (const { by, target, damage, morale, building } of hits) {
    if (!s.armies[target.id]) continue;
    changed = hitBuildingsAt(s, world, by.owner, pos.get(target.id)!, building) || changed;
    // Il morale cala nella provincia del bersaglio, se non è di chi spara.
    const province = world.nav ? provinceIdAt(world.nav, pos.get(target.id)!) : null;
    if (province && s.provinces[province]?.owner !== by.owner) changed = lowerMorale(s, province, morale) || changed;
    const before = target.units.length;
    target.lastHitAt = t;
    target.units = applyDamage(target.units, damage);
    if (target.units.length === before) continue;
    changed = true;
    if (target.units.length > 0) continue;
    const at = pos.get(target.id)!;
    logEvent(s, { time: t, type: "armyDestroyed", owner: target.owner, by: by.owner, at, province: world.nav ? provinceIdAt(world.nav, at) : null });
    delete s.armies[target.id];
  }

  // Chi è sotto il fuoco dell'artiglieria non guarisce.
  const shelled = new Set(hits.map((h) => h.target.id));
  for (const a of Object.values(s.armies)) {
    const inContact = engaged.get(a.id)?.some((id) => s.armies[id]) ?? false;
    if (inContact) continue;
    a.attacking = false;
    if (a.halted && !offensiveHold(s, a, t)) {
      a.move = scheduleRoute(a.halted, moverOf(a), t);
      a.halted = null;
    }
    if (a.move) {
      // Marcia forzata: a ogni tick (mezz'ora) le unità perdono vita.
      if (a.forced) changed = forcedMarchWear(a) || changed;
      continue;
    }
    const rate = shelled.has(a.id) ? 0 : healRate(s, world, a);
    if (rate > 0) heal(a.units, rate);
  }
  loseHospitals(s, world, t);
  return changed;
}

/**
 * Controllo del fuoco "offensiva": un'armata con gittata che ha un nemico a portata si ferma (o resta ferma) per
 * bombardarlo, e riprende la marcia quando non ce n'è più.
 */
function offensiveHold(s: GameState, a: Army, t: number): boolean {
  if (a.fire !== "offensive") return false;
  const range = armyRangeKm(a);
  if (range <= 0) return false;
  const here = armyPosition(a, t);
  return Object.values(s.armies).some((b) => b.units.length > 0 && atWar(s, a.owner, b.owner) && flatKm(here, armyPosition(b, t)) <= range);
}

/** Fatica della marcia forzata per un tick di combattimento: ogni unità perde vita, non sotto il minimo. Modifica `a`. */
function forcedMarchWear(a: Army): boolean {
  const hours = ECONOMY.tickMinutes / 60;
  let changed = false;
  for (const u of a.units) {
    const max = maxHpOf(u);
    const floor = max * MOVEMENT.forcedMarchMinHealth;
    if (u.hp <= floor) continue;
    u.hp = Math.max(floor, u.hp - max * MOVEMENT.forcedMarchHpPerHour * hours);
    changed = true;
  }
  return changed;
}

interface Hit {
  by: Army;
  target: Army;
  damage: ReturnType<typeof damageAgainst>;
  /** Danno agli edifici se il bersaglio è vicino al centro di una provincia nemica (solo chi attacca o spara da lontano). */
  building: number;
  /** Punti di morale tolti alla provincia del bersaglio. */
  morale: number;
}

/** Tiro a distanza: le unità con gittata dell'armata colpiscono l'armata nemica più vicina entro la gittata, con i valori d'attacco. */
/** Colpi a distanza dell'armata; "bombarded" se, senza armate a tiro, ha colpito gli edifici di una provincia. */
function rangedFire(s: GameState, world: EngineWorld, a: Army, pos: Map<ArmyId, LngLat>, t: number): Hit[] | "bombarded" {
  const range = armyRangeKm(a);
  let target: Army | undefined;
  let best = Infinity;
  for (const b of Object.values(s.armies).sort((x, y) => (x.id < y.id ? -1 : 1))) {
    if (b.units.length === 0 || !atWar(s, a.owner, b.owner)) continue;
    const d = flatKm(pos.get(a.id)!, pos.get(b.id) ?? armyPosition(b, t));
    if (d <= range && d < best) [target, best] = [b, d];
  }
  const guns = rangedPart(a);
  if (!target) {
    // Nessuna armata a tiro: bombarda gli edifici della provincia nemica più vicina, anche vuota (non con "rispondi al fuoco").
    if ((a.fire ?? "free") === "return") return [];
    const site = buildingTargetInRange(s, world, a.owner, pos.get(a.id)!, range);
    const amount = buildingDamage(guns.units.map((u) => UNIT_TYPES[u.type].vsBuilding * buildingStrength(u)), efficiency(armyHealth(guns)));
    return site && damageBuildings(s, site.id, amount) ? "bombarded" : [];
  }
  const morale = moraleDamage(
    guns.units.map((u) => UNIT_TYPES[u.type].moraleDamage ?? 0),
    efficiency(armyHealth(guns)),
  );
  const building = buildingDamage(guns.units.map((u) => UNIT_TYPES[u.type].vsBuilding * buildingStrength(u)), efficiency(armyHealth(guns)));
  return splashHits(s, a, guns, target, pos, true, terrainAt(world.nav, pos.get(a.id)!), morale, building);
}

/**
 * Colpi di `shooter` (l'armata, o il gruppo dei difensori, o la sola artiglieria) sul bersaglio e, come nel wiki del
 * riferimento, sulle altre armate nemiche entro `COMBAT.splashKm` da lui: il danno si divide in base al numero di unità.
 * Morale ed edifici solo sul bersaglio principale.
 */
function splashHits(
  s: GameState,
  by: Army,
  shooter: Army,
  target: Army,
  pos: Map<ArmyId, LngLat>,
  offensive: boolean,
  terrain: Terrain | null,
  morale: number,
  building: number,
): Hit[] {
  const at = pos.get(target.id)!;
  const near = Object.values(s.armies)
    .filter((b) => b.units.length > 0 && b.owner !== by.owner && atWar(s, by.owner, b.owner) && flatKm(pos.get(b.id) ?? at, at) <= COMBAT.splashKm)
    .sort((x, y) => (x.id === target.id ? -1 : y.id === target.id ? 1 : x.id < y.id ? -1 : 1));
  const all = near.some((b) => b.id === target.id) ? near : [target, ...near];
  const total = all.reduce((n, b) => n + b.units.length, 0);
  return all.map((b) => {
    const damage = damageAgainst(shooter, b, offensive, terrain);
    const share = b.units.length / total;
    for (const c of ARMOR_CLASSES) damage[c] *= share;
    return { by, target: b, damage, morale: b.id === target.id ? morale : 0, building: b.id === target.id ? building : 0 };
  });
}

/** L'armata di `owner` sta in una provincia core della sua nazione, che controlla? (difesa in casa) */
function atHome(s: GameState, world: EngineWorld, owner: NationId, at: LngLat): boolean {
  if (!world.nav) return false;
  const id = provinceIdAt(world.nav, at);
  return !!id && s.provinces[id]?.owner === owner && mapIndex(world.map).provinces.get(id)?.nation === owner;
}

/**
 * Guarigione per tick di un'armata ferma e senza nemici a contatto: vale la più alta tra
 * territorio proprio, sanità al seguito (ovunque) e vicinanza a un proprio ospedale da campo.
 */
function healRate(s: GameState, world: EngineWorld, a: Army): number {
  let rate = 0;
  if (world.nav) {
    const id = provinceIdAt(world.nav, a.position);
    if (id && s.provinces[id]?.owner === a.owner) rate = COMBAT.healPerTick;
  }
  if (countRole(a, "medic") > 0) rate = Math.max(rate, COMBAT.medicHealPerTick * roleSpeed(a, "medic"));
  const hospital = Object.values(s.hospitals).some(
    (h) => h.owner === a.owner && flatKm(h.at, a.position) <= ENGINEERING.hospitalRadiusKm,
  );
  if (hospital) rate = Math.max(rate, COMBAT.hospitalHealPerTick);
  return rate;
}

/** Un ospedale da campo con nemici nel raggio e nessuna armata amica a difenderlo va perso. */
function loseHospitals(s: GameState, world: EngineWorld, t: number) {
  for (const h of Object.values(s.hospitals)) {
    let enemy = false;
    let friend = false;
    for (const a of Object.values(s.armies)) {
      if (a.units.length === 0 || flatKm(armyPosition(a, t), h.at) > ENGINEERING.hospitalRadiusKm) continue;
      if (a.owner === h.owner) friend = true;
      else if (atWar(s, a.owner, h.owner)) enemy = true;
    }
    if (!enemy || friend) continue;
    delete s.hospitals[h.id];
    logEvent(s, { time: t, type: "works", what: "hospitalLost", by: h.owner, at: h.at, province: world.nav ? provinceIdAt(world.nav, h.at) : null, river: null });
  }
}

/**
 * Ponti di barche costruiti durante la marcia (scelta "Costruisci", `ArmyMove.builds`): quando finisce la sosta sulla
 * riva il ponte c'è, e resta per tutti. Dice se ne è nato qualcuno.
 */
function finishPontoons(s: GameState, world: EngineWorld, t0: number, t: number): boolean {
  const nav = world.nav;
  if (!nav) return false;
  let built = false;
  for (const a of Object.values(s.armies)) {
    const builds = a.move?.builds;
    if (!builds) continue;
    builds.forEach((b, i) => {
      const done = a.move!.times[i + 1]!;
      if (!b || done <= t0 || done > t) return;
      const at = a.move!.points[i + 1]!;
      if (Object.values(s.pontoons).some((p) => flatKm(p.at, at) <= 1)) return;
      const crossing = nearestRiverCrossing(s, nav, at);
      const here = cellAt(nav, at);
      const id = `p${s.nextId++}`;
      const river = crossing?.river ?? gameBridges(nav).find((x) => flatKm(x.at, at) <= 3)?.river ?? null;
      s.pontoons[id] = { id, owner: a.owner, cells: crossing?.cells ?? [here, here], at, river };
      logEvent(s, { time: done, type: "works", what: "pontoonBuilt", by: a.owner, at, province: provinceIdAt(nav, at), river });
      built = true;
    });
  }
  return built;
}

/** Un ponte è "passato" se la marcia gli passa a meno di questa distanza (km). */
const BLOW_KM = 1;

/**
 * "Distruggi i ponti dopo il passaggio" (`Army.blowBridges`): i ponti storici intatti e i ponti di barche che la marcia
 * passa tra `t0` e `t` saltano appena l'armata è dall'altra parte. Lo può fare qualsiasi armata. Dice se è successo.
 */
function blowPassedBridges(s: GameState, world: EngineWorld, t0: number, t: number): boolean {
  const nav = world.nav;
  if (!nav) return false;
  let blown = false;
  for (const a of Object.values(s.armies)) {
    if (!a.blowBridges || !a.move) continue;
    const { points, times } = a.move;
    const passed: { kind: "bridge" | "pontoon"; id: string; at: LngLat; river: string | null }[] = [];
    for (let i = 1; i < points.length; i++) {
      if (times[i]! <= t0 || times[i - 1]! > t) continue;
      const p = points[i - 1]!;
      const q = points[i]!;
      if (p[0] === q[0] && p[1] === q[1]) continue;
      const when = (at: LngLat) => {
        const k = Math.cos((at[1] * Math.PI) / 180);
        const dx = lngDelta(p, q) * k;
        const dy = q[1] - p[1];
        const f = Math.max(0, Math.min(1, ((lngDelta(p, at) * k) * dx + (at[1] - p[1]) * dy) / (dx * dx + dy * dy)));
        return times[i - 1]! + f * (times[i]! - times[i - 1]!);
      };
      const down = new Set(s.destroyedBridges);
      for (const b of gameBridges(nav)) {
        if (b.historic === false || down.has(b.id) || segmentDistanceKm(p, q, b.at) > BLOW_KM) continue;
        const tb = when(b.at);
        if (tb > t0 && tb <= t) passed.push({ kind: "bridge", id: b.id, at: b.at, river: b.river });
      }
      for (const pt of Object.values(s.pontoons)) {
        if (segmentDistanceKm(p, q, pt.at) > BLOW_KM) continue;
        const tb = when(pt.at);
        if (tb > t0 && tb <= t) passed.push({ kind: "pontoon", id: pt.id, at: pt.at, river: pt.river });
      }
    }
    for (const x of passed) {
      const event = { time: t, type: "works" as const, by: a.owner, at: x.at, province: provinceIdAt(nav, x.at), river: x.river };
      if (x.kind === "bridge") {
        if (s.destroyedBridges.includes(x.id)) continue;
        s.destroyedBridges.push(x.id);
        logEvent(s, { ...event, what: "bridgeDestroyed" });
      } else {
        if (!s.pontoons[x.id]) continue;
        delete s.pontoons[x.id];
        logEvent(s, { ...event, what: "pontoonDestroyed" });
      }
      reroute(s, world, x.at, t);
      blown = true;
    }
  }
  return blown;
}

/** Lavori finiti al minuto `t`: si applica il risultato e, se un passaggio si chiude, chi ci passava cambia strada. */
/** Applica i lavori finiti; true se è cambiata la produzione (pozzi sabotati o riparati). */
function completeWorks(s: GameState, world: EngineWorld, t: number): boolean {
  const { nav } = world;
  let production = false;
  for (const a of Object.values(s.armies)) {
    const task = a.task;
    if (!task || task.finishesAt > t) continue;
    a.task = null;
    if (!nav || !targetStillValid(s, nav, a, task.work, task.target)) continue;
    const target = task.target;
    const at = target.at;
    const event = { time: t, type: "works" as const, by: a.owner, at, province: provinceIdAt(nav, at) };
    if (task.work === "demolish" && target.kind === "bridge") {
      s.destroyedBridges.push(target.id);
      logEvent(s, { ...event, what: "bridgeDestroyed", river: nav.bridges.find((b) => b.id === target.id)?.river ?? null });
      reroute(s, world, at, t);
    } else if (task.work === "demolish" && target.kind === "pontoon") {
      const river = s.pontoons[target.id]!.river;
      delete s.pontoons[target.id];
      logEvent(s, { ...event, what: "pontoonDestroyed", river });
      reroute(s, world, at, t);
    } else if (task.work === "repair" && target.kind === "bridge") {
      s.destroyedBridges = s.destroyedBridges.filter((id) => id !== target.id);
      logEvent(s, { ...event, what: "bridgeRepaired", river: nav.bridges.find((b) => b.id === target.id)?.river ?? null });
    } else if (task.work === "pontoon" && target.kind === "river") {
      const id = `p${s.nextId++}`;
      s.pontoons[id] = { id, owner: a.owner, cells: target.cells, at, river: target.river };
      logEvent(s, { ...event, what: "pontoonBuilt", river: target.river });
    } else if (target.kind === "province" && (task.work === "sabotageWells" || task.work === "repairWells")) {
      const sabotage = task.work === "sabotageWells";
      const { wellsSabotaged: _, ...rest } = s.provinces[target.id]!;
      s.provinces[target.id] = sabotage ? { ...rest, wellsSabotaged: true } : rest;
      logEvent(s, { ...event, province: target.id, what: sabotage ? "wellsSabotaged" : "wellsRepaired", river: null });
      production = true;
    } else if (target.kind === "province") {
      const building = WORK_BUILDINGS[task.work]!;
      const level = buildingLevel(s, target.id, building) + 1;
      s.buildings[target.id] = { ...s.buildings[target.id], [building]: level };
      logEvent(s, { time: t, type: "built", by: a.owner, province: target.id, building, level });
    } else if (task.work === "hospital") {
      const id = `h${s.nextId++}`;
      s.hospitals[id] = { id, owner: a.owner, at };
      logEvent(s, { ...event, what: "hospitalBuilt", river: null });
    }
  }
  return production;
}

/**
 * Un passaggio sul fiume vicino a `at` non c'è più: le armate il cui percorso (anche quello
 * sospeso dal combattimento) ci passava vicino lo ricalcolano; se non c'è un'altra strada si fermano.
 */
function reroute(s: GameState, world: EngineWorld, at: LngLat, t: number) {
  const near = (points: LngLat[]) => points.some((p, i) => i > 0 && segmentDistanceKm(points[i - 1]!, p, at) <= REROUTE_KM);
  replanMarches(s, world.nav!, t, (a) => {
    if (a.move) {
      const rest = remainingRoute(a.move, t, armyPosition(a, t));
      return !!rest && near(rest.points);
    }
    return !!a.halted && near(a.halted.points);
  });
}

/** Partenze ritardate arrivate all'ora: il percorso si calcola adesso, con la mappa di adesso. Chi parte lascia il lavoro. */
function depart(s: GameState, world: EngineWorld, t: number) {
  const { nav } = world;
  for (const a of Object.values(s.armies)) {
    const departure = a.departure;
    if (!departure || departure.at > t) continue;
    a.departure = null;
    if (!nav || a.move) continue;
    const plan = marchPlanVia(s, nav, a.owner, a.position, a.via ?? [], departure.target, moverOf(a));
    if (typeof plan === "string" || (plan.route.km < 0.5 && !plan.seaPlan)) continue;
    a.move = scheduleRoute(plan.route, moverOf(a), t);
    a.seaPlan = plan.seaPlan;
    // Partendo si abbandona un eventuale lavoro in corso (le risorse tornano indietro).
    if (a.task?.cost) refund(s.nations[a.owner]!.stock, a.task.cost);
    a.task = null;
  }
}

/** Distanza entro cui un percorso si considera passante per il ponte appena distrutto. */
const REROUTE_KM = 1;

/**
 * Cambio giorno (morale.ts): ogni provincia si avvicina al suo obiettivo di morale. Poi, nelle conquistate rimaste
 * sotto la soglia, la milizia affronta la guarnigione: se è più forte la provincia si ribella e torna alla nazione
 * d'origine (come una riconquista). Niente caso: decide la forza.
 */
function updateMorale(s: GameState, world: EngineWorld, t: number): boolean {
  const { map, nav } = world;
  const ctx = moraleContext(s, map, nav, t);
  // Prima tutti gli obiettivi (i vicini contano con il morale di ieri), poi i nuovi valori.
  const next = Object.keys(s.provinces).map((id) => [id, moraleTarget(ctx, id)] as const);
  let changed = false;
  for (const [id, goal] of next) {
    const ps = s.provinces[id]!;
    const morale = nextMorale(ps.morale, goal.target);
    if (morale === ps.morale) continue;
    s.provinces[id] = { ...ps, morale };
    changed = true;
  }
  const index = mapIndex(map).provinces;
  for (const [id, goal] of next) {
    const ps = s.provinces[id]!;
    const home = index.get(id)?.nation;
    if (!home || ps.owner === home) continue;
    const militia = militiaStrength(s, map, id);
    if (militia > 0 && militia > goal.garrison) {
      logEvent(s, { time: t, type: "revolt", province: id, from: ps.owner, to: home });
      transferProvince(s, map, id, home);
      changed = true;
    }
  }
  return changed;
}

function idleArmyNear(s: GameState, owner: NationId, at: LngLat, except?: string): Army | undefined {
  return Object.values(s.armies).find(
    (a) => a.owner === owner && !a.move && a.id !== except && flatKm(a.position, at) <= MOVEMENT.mergeRadiusKm,
  );
}

function newArmy(s: GameState, owner: NationId, position: LngLat): Army {
  const army: Army = { id: `a${s.nextId++}`, owner, units: [], position, move: null, attacking: false, halted: null, assault: false, useRail: false, departure: null, task: null };
  s.armies[army.id] = army;
  return army;
}

function newUnit(s: GameState, type: UnitTypeId, level = 1) {
  return { id: `u${s.nextId++}`, type, hp: maxHpOf({ type, level }), ...(level > 1 ? { level } : {}) };
}

function newSquadron(s: GameState, owner: NationId, base: string): Squadron {
  const sq: Squadron = { id: `s${s.nextId++}`, owner, aircraft: [], base, flight: null, readyAt: s.time, mission: null };
  s.squadrons[sq.id] = sq;
  return sq;
}

function newAircraft(s: GameState, type: AircraftTypeId, level = 1) {
  return { id: `u${s.nextId++}`, type, hp: maxHpOf({ type, level }), ...(level > 1 ? { level } : {}) };
}
