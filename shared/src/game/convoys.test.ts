import { describe, expect, it } from "vitest";
import { CONVOY, type ShipTypeId } from "../data/naval.js";
import { TRADE } from "../data/economy.js";
import type { LngLat } from "../map/types.js";
import { OPINION } from "../data/diplomacy.js";
import { blockadedPorts } from "./blockade.js";
import { convoyPlan } from "./convoys.js";
import { opinionOf, pairKey, settleOpinions } from "./diplomacy.js";
import { advance, createGame } from "./engine.js";
import { applyOrder } from "./orders.js";
import { straitControllers } from "./straits.js";
import { newFleet, newShip } from "./navy.js";
import type { GameState } from "./state.js";
import { cell, testWorld } from "./testMaps.js";
import { importCapacityPerDay } from "./trade.js";

// Mondo di prova con la porta dei convogli in fondo al mare (colonna 20, riga 4). AAA ha due porti: la città costiera A1
// (senza approdo nella griglia: non si blocca e i convogli non ci vanno) e l'isola A9 con un porto del genio (approdo nella colonna 21, riga 2).
const world = testWorld({ gates: true });
const DAY = 1440;

function newGame(war = true): GameState {
  const game = { ...createGame(world.map, { playerNation: "AAA", realNowMs: 0, seed: 0 }), armies: {} };
  game.buildings = { ...game.buildings, A9: { ...game.buildings.A9, port: 1 } };
  game.nations.AAA = { ...game.nations.AAA!, imports: { food: 1000 } };
  game.nations.AAA.stock = { ...game.nations.AAA.stock, food: 0, money: 100_000 };
  if (war) game.relations[pairKey("AAA", "BBB")] = { war: true, warSince: 0, passage: false, sharedVision: false };
  return game;
}

function fleet(game: GameState, owner: string, at: LngLat, types: ShipTypeId[]) {
  const f = newFleet(game, owner, at, null);
  f.ships.push(...types.map((t) => newShip(game, t)));
  return f;
}

const convoys = (game: GameState) => Object.values(game.fleets).filter((f) => f.convoy);

describe("convogli", () => {
  it("le importazioni via mare partono a mezzanotte con un convoglio, pagato alla partenza, e arrivano in porto", () => {
    let game = newGame(false);
    // Senza convoglio non arriva niente: i porti non ricevono più a ogni tick.
    game = advance(game, world, DAY - 30);
    expect(game.nations.AAA!.stock.food).toBeLessThan(1);
    game = advance(game, world, DAY);
    const [c] = convoys(game);
    expect(c?.convoy).toMatchObject({ to: "A9", gate: "ocean" });
    expect(c!.convoy!.cargo.food).toBeCloseTo(1000);
    expect(c!.convoy!.maxHp).toBe(CONVOY.minHp);
    // Pagato alla partenza: rispetto a una partita senza contratto mancano 1.000 × il prezzo del cibo, più il nolo.
    const free = newGame(false);
    free.nations.AAA = { ...free.nations.AAA!, imports: {} };
    const plan = convoyPlan(world.map, game, world.nav!, "AAA", null, DAY)!;
    expect(plan.freight).toBeCloseTo((CONVOY.freightPer1000Km * plan.km) / 1000);
    expect(advance(free, world, DAY).nations.AAA!.stock.money - game.nations.AAA!.stock.money).toBeCloseTo(1000 * TRADE.prices.food! * (1 + plan.freight));
    game = advance(game, world, DAY + 6 * 60);
    expect(convoys(game)).toHaveLength(0);
    expect(game.nations.AAA!.stock.food).toBeCloseTo(1000);
  });

  it("un sottomarino nemico vicino alla rotta affonda il convoglio e il carico va perso", () => {
    let game = newGame();
    fleet(game, "BBB", cell(21, 3), ["submarine"]);
    game = advance(game, world, DAY);
    // Sulla mappa vera le rotte sono lunghe centinaia di km; qui il tratto dalla porta al porto, col fattore di velocità,
    // dura meno di un turno di combattimento: lo si rallenta come fosse più lungo.
    const [c] = convoys(game);
    c!.voyage!.times = c!.voyage!.times.map((t) => DAY + (t - DAY) * 8);
    game = advance(game, world, DAY + 6 * 60);
    expect(convoys(game)).toHaveLength(0);
    expect(game.events.some((e) => e.type === "convoySunk" && e.owner === "AAA" && e.by === "BBB")).toBe(true);
    expect(game.nations.AAA!.stock.food).toBeLessThan(500);
  });

  it("almeno 2 navi di superficie nemiche bloccano i porti della zona; per rompere il blocco servono più navi proprie o alleate", () => {
    const game = newGame();
    const blocked = (g: GameState) => [...blockadedPorts(world.map, g, world.nav!, "AAA")];
    fleet(game, "BBB", cell(20, 0), ["submarine", "submarine", "submarine"]);
    expect(blocked(game)).toEqual([]); // i sottomarini non bloccano
    fleet(game, "BBB", cell(21, 0), ["destroyer"]);
    expect(blocked(game)).toEqual([]); // una nave sola non basta
    fleet(game, "BBB", cell(21, 1), ["cruiser"]);
    expect(blocked(game)).toEqual(["A9"]);
    const capacity = importCapacityPerDay(world.map, game, "AAA", world.nav);
    expect(capacity.sea).toBe(TRADE.portCityPerDay);
    expect(capacity.blockadedPerDay).toBe(TRADE.portPerLevel);
    // Senza guerra (e senza embargo) niente blocco.
    expect(blockadedPorts(world.map, { ...game, relations: {} }, world.nav!, "AAA").size).toBe(0);
    // Due navi contro due: il blocco tiene; con tre si rompe.
    fleet(game, "AAA", cell(21, 4), ["destroyer", "destroyer"]);
    expect(blocked(game)).toEqual(["A9"]);
    fleet(game, "AAA", cell(20, 4), ["cruiser"]);
    expect(blocked(game)).toEqual([]);
  });

  it("chi mette l'embargo può bloccare i porti senza guerra, e senza guerra non si spara ai convogli", () => {
    let game = newGame(false);
    game.nations.BBB = { ...game.nations.BBB!, embargo: ["AAA"] };
    fleet(game, "BBB", cell(21, 0), ["destroyer", "destroyer"]);
    expect([...blockadedPorts(world.map, game, world.nav!, "AAA")]).toEqual(["A9"]);
    // Chi subisce l'embargo non blocca chi l'ha messo.
    fleet(game, "AAA", cell(20, 4), ["destroyer", "destroyer", "destroyer"]);
    expect(blockadedPorts(world.map, game, world.nav!, "BBB").size).toBe(0);
    game = advance(game, world, DAY);
    expect(game.relations[pairKey("AAA", "BBB")]?.war ?? false).toBe(false);
  });

  it("con i porti bloccati non parte nessun convoglio", () => {
    let game = newGame();
    fleet(game, "BBB", cell(20, 0), ["battleship", "cruiser"]);
    game = advance(game, world, DAY);
    expect(convoys(game)).toHaveLength(0);
  });

  it("se il porto d'arrivo è perso e non ce n'è un altro, il carico va perso", () => {
    let game = newGame(false);
    game = advance(game, world, DAY);
    game.provinces = { ...game.provinces, A9: { ...game.provinces.A9!, owner: "BBB" } };
    game = advance(game, world, DAY + 6 * 60);
    expect(convoys(game)).toHaveLength(0);
    expect(game.events.some((e) => e.type === "convoySunk" && e.by === null)).toBe(true);
    expect(game.nations.AAA!.stock.food).toBeLessThan(1);
  });

  it("arriva sempre entro il tempo massimo, e alzando il contratto il convoglio con la differenza parte subito", () => {
    let game = newGame(false);
    game = advance(game, world, DAY);
    const v = convoys(game)[0]!.voyage!;
    expect(v.times[v.times.length - 1]! - v.times[0]!).toBeLessThanOrEqual(CONVOY.maxMinutes);
    // A mezzogiorno si passa da 1.000 a 1.400 di cibo: parte subito un convoglio con 400 × mezza giornata.
    game = advance(game, world, DAY + 720);
    const r = applyOrder(game, world, "AAA", { type: "setImport", resource: "food", perDay: 1400 });
    if (!r.ok) throw new Error(r.error);
    const extra = convoys(r.state).find((f) => f.voyage!.times[0] === DAY + 720);
    expect(extra?.convoy?.cargo.food).toBeCloseTo(200);
    // Abbassando il contratto non parte niente.
    const down = applyOrder(game, world, "AAA", { type: "setImport", resource: "food", perDay: 500 });
    if (!down.ok) throw new Error(down.error);
    expect(convoys(down.state)).toHaveLength(convoys(game).length);
  });
});

// Uno stretto finto sulla rotta: la riva è B1 (di BBB). Le celle non servono: il passaggio si mette a mano nel convoglio.
const STRAIT = { id: "s1", name: "Stretto di prova", at: cell(21, 3), provinces: ["B1"] };
const straitWorld = { ...world, nav: { ...world.nav!, sea: { ...world.nav!.sea!, straits: [STRAIT] } } };

/**
 * Convoglio di AAA partito a mezzanotte, che passa dallo stretto a metà del viaggio. Le regole negli stretti del test si
 * rimettono dopo la mezzanotte: lì il bot BBB decide le sue.
 */
function throughStrait(game: GameState): GameState {
  const policies = game.straitPolicies;
  game = advance(game, straitWorld, DAY);
  game.straitPolicies = policies;
  const [c] = convoys(game);
  const v = c!.voyage!;
  c!.convoy!.straits = [{ strait: "s1", time: (v.times[0]! + v.times[v.times.length - 1]!) / 2 }];
  return game;
}

describe("stretti", () => {
  it("lo controlla chi ha la riva, finché non arriva una flotta di almeno 2 navi (anche sottomarini) senza navi della riva", () => {
    const game = newGame(false);
    expect(straitControllers(game, STRAIT, 0)).toEqual(["BBB"]);
    fleet(game, "AAA", cell(21, 3), ["submarine"]);
    expect(straitControllers(game, STRAIT, 0)).toEqual(["BBB"]);
    fleet(game, "AAA", cell(21, 2), ["submarine"]);
    expect(straitControllers(game, STRAIT, 0)).toEqual(["AAA"]);
    fleet(game, "BBB", cell(20, 3), ["destroyer"]);
    expect(straitControllers(game, STRAIT, 0)).toEqual(["BBB"]);
  });

  it("pedaggio: una parte del carico va a chi controlla lo stretto, e l'opinione scende", () => {
    let game = newGame(false);
    game.straitPolicies = { BBB: { AAA: { mode: "toll", rate: 0.2 } } };
    const before = game.nations.BBB!.stock.food;
    game = throughStrait(game);
    game = advance(game, straitWorld, DAY + 6 * 60);
    expect(game.nations.AAA!.stock.food).toBeCloseTo(800);
    expect(game.nations.BBB!.stock.food - before).toBeGreaterThan(199);
    expect(game.events.find((e) => e.type === "convoyToll")).toMatchObject({ owner: "AAA", by: "BBB", strait: "s1", rate: 0.2 });
    expect(opinionOf(game, "AAA", "BBB")).toBeLessThan(opinionOf(newGame(false), "AAA", "BBB"));
  });

  it("sequestro: tutto il carico va a chi controlla; gli alleati passano sempre liberi", () => {
    let game = newGame(false);
    game.straitPolicies = { BBB: { AAA: { mode: "seize" } } };
    game = throughStrait(game);
    game = advance(game, straitWorld, DAY + 6 * 60);
    expect(game.nations.AAA!.stock.food).toBeLessThan(1);
    expect(game.events.some((e) => e.type === "convoySeized" && e.by === "BBB")).toBe(true);
    expect(opinionOf(game, "AAA", "BBB")).toBeCloseTo(opinionOf(newGame(false), "AAA", "BBB") + OPINION.seized);

    let allies = newGame(false);
    allies.straitPolicies = { BBB: { AAA: { mode: "seize" } } };
    allies.relations[pairKey("AAA", "BBB")] = { war: false, passage: true, sharedVision: true, alliance: true };
    allies = throughStrait(allies);
    allies = advance(allies, straitWorld, DAY + 6 * 60);
    expect(allies.nations.AAA!.stock.food).toBeCloseTo(1000);
  });

  it("la regola si mette con un ordine; il pedaggio non supera il massimo", () => {
    const game = newGame(false);
    const ok = applyOrder(game, world, "BBB", { type: "setStraitPolicy", against: "AAA", policy: { mode: "toll", rate: 0.3 } });
    expect(ok.ok && ok.state.straitPolicies?.BBB?.AAA).toEqual({ mode: "toll", rate: 0.3 });
    expect(applyOrder(game, world, "BBB", { type: "setStraitPolicy", against: "AAA", policy: { mode: "toll", rate: CONVOY.maxToll + 0.1 } }).ok).toBe(false);
    if (!ok.ok) return;
    const off = applyOrder(ok.state, world, "BBB", { type: "setStraitPolicy", against: "AAA", policy: null });
    expect(off.ok && off.state.straitPolicies?.BBB?.AAA).toBeUndefined();
  });

  it("nella scelta della rotta contano pedaggi e rischio", () => {
    const game = newGame(false);
    const calm = convoyPlan(world.map, game, world.nav!, "AAA", null, 0)!;
    expect(calm.kept).toBe(1);
    expect(calm.risk).toBe(0);
    game.relations[pairKey("AAA", "BBB")] = { war: true, warSince: 0, passage: false, sharedVision: false };
    fleet(game, "BBB", cell(21, 3), ["submarine"]);
    expect(convoyPlan(world.map, game, world.nav!, "AAA", null, 0)!.risk).toBeCloseTo(CONVOY.riskPerShip);
  });
});

describe("opinioni", () => {
  it("la guerra dichiarata e l'embargo le abbassano, gli accordi le alzano, ogni giorno tornano verso la base", () => {
    const game = newGame(false);
    const base = opinionOf(game, "BBB", "AAA");
    const war = applyOrder(game, world, "AAA", { type: "declareWar", against: "BBB" });
    if (!war.ok) throw new Error(war.error);
    expect(opinionOf(war.state, "BBB", "AAA")).toBe(base + OPINION.warDeclared);
    const embargo = applyOrder(game, world, "AAA", { type: "setEmbargo", against: "BBB", on: true });
    if (!embargo.ok) throw new Error(embargo.error);
    expect(opinionOf(embargo.state, "BBB", "AAA")).toBe(base + OPINION.embargo);
    const s = { ...war.state };
    settleOpinions(s);
    expect(opinionOf(s, "BBB", "AAA")).toBeCloseTo(base + OPINION.warDeclared * (1 - OPINION.dailyReturn));
  });
});

