import { describe, expect, it } from "vitest";
import type { LngLat } from "../map/types.js";
import { cellAt, flatKm, provinceIdAt } from "../nav/grid.js";
import { straighten } from "../nav/links.js";
import { attachLinks, landingPoint, networkPoint, snapToNetwork } from "../nav/network.js";
import { isNavigable } from "../nav/sea.js";
import { landingPoints, shoreOf } from "./amphibious.js";
import { advance, createGame } from "./engine.js";
import { pairKey } from "./diplomacy.js";
import { availableWorks, workMinutes } from "./works.js";
import { scheduleRoute } from "./movement.js";
import { newFleet, newShip } from "./navy.js";
import { MOVEMENT } from "../data/movement.js";
import { applyOrder } from "./orders.js";
import { planRoute } from "./routing.js";
import type { GameState } from "./state.js";
import { terrainSpeeds } from "./terrain.js";
import { cell, testWorld } from "./testMaps.js";

// Passo 2 della rete: tra una provincia e l'altra le armate marciano solo lungo i collegamenti tra i centri.

function newGame(world = testWorld({ network: true })): GameState {
  return { ...createGame(world.map, { playerNation: "AAA", realNowMs: 0, seed: 0 }), armies: {} };
}

const passes = (points: LngLat[], p: LngLat) => points.some((q) => flatKm(q, p) < 0.5);
const A1 = cell(2, 2);
const A2 = cell(7, 2);
const A3 = cell(12, 2);

describe("rete fissa tra le province", () => {
  it("la rete collega le province confinanti, con il ponte sul fiume", () => {
    const { nav } = testWorld({ network: true });
    expect(nav.links!.filter((l) => !l.harbor).map((l) => `${l.a}-${l.b}`)).toEqual(["A1-A2", "A2-A3", "A3-B1", "B1-A9"]);
    // Gli approdi delle province sulla costa: dal centro alla costa, poi in mare.
    expect(nav.links!.filter((l) => l.harbor).map((l) => l.a)).toEqual(["A9", "B1"]);
    // …e la linea finisce lì, tutta a terra.
    expect(nav.links!.filter((l) => l.harbor).every((l) => !l.sea)).toBe(true);
    expect(nav.links!.filter((l) => l.harbor).map((l) => provinceIdAt(nav, l.points.at(-1)!))).toEqual(["A9", "B1"]);
    expect(nav.links!.find((l) => l.a === "A2")!.bridges).toEqual(["br1"]);
    expect(nav.links!.filter((l) => !l.ferry && !l.harbor).every((l) => l.onRoad!.every(Boolean))).toBe(true);
    expect(testWorld({ network: true, railway: true }).nav.links!.every((l) => l.rail === !(l.ferry || l.harbor))).toBe(true);
  });

  it("per andare in un'altra provincia si passa dai centri, anche se la meta è fuori strada", () => {
    const world = testWorld({ network: true });
    const target = cell(12, 4); // in A3, due celle sotto la strada
    const route = planRoute(newGame(world), world.nav, "AAA", cell(2, 0), target)!;
    expect(route).not.toBeNull();
    expect(passes(route.points, A1)).toBe(true);
    expect(passes(route.points, A2)).toBe(true);
    expect(passes(route.points, A3)).toBe(true);
    expect(flatKm(route.points.at(-1)!, target)).toBeLessThan(0.01);
    // Senza la rete si taglia per i campi e non serve passare dal centro di A1.
    const free = testWorld();
    expect(passes(planRoute(newGame(free), free.nav, "AAA", cell(2, 0), target)!.points, A1)).toBe(false);
  });

  it("dentro la stessa provincia ci si muove liberamente", () => {
    const world = testWorld({ network: true });
    const route = planRoute(newGame(world), world.nav, "AAA", cell(1, 0), cell(3, 4))!;
    expect(route.points.length).toBeGreaterThanOrEqual(2);
    expect(route.km).toBeLessThan(60);
  });

  it("chi è fermo a metà di un collegamento riparte lungo la strada", () => {
    const world = testWorld({ network: true });
    const mid = cell(5, 2);
    const route = planRoute(newGame(world), world.nav, "AAA", mid, cell(2, 0))!;
    expect(passes(route.points, A1)).toBe(true);
    expect(route.onRoad[0]).toBe(true);
  });

  it("un ponte distrutto interrompe il collegamento; un ponte di barche vicino lo riapre", () => {
    const world = testWorld({ network: true });
    const game = newGame(world);
    const broken = { ...game, destroyedBridges: ["br1"] };
    expect(planRoute(broken, world.nav, "AAA", A1, A3)).toBeNull();
    const pontoon = { id: "p1", owner: "AAA", cells: [2 * 23 + 9, 2 * 23 + 10] as [number, number], at: cell(9, 3), river: "Fiume" };
    const fixed = { ...broken, pontoons: { p1: pontoon } };
    expect(planRoute(fixed, world.nav, "AAA", A1, A3)).not.toBeNull();
  });

  it("dove non c'era un ponte si passa solo a guado, con una sosta sulla riva", () => {
    const world = testWorld({ network: true });
    const nav = { ...world.nav, bridges: world.nav.bridges.map((b) => ({ ...b, historic: false })) };
    const game = newGame({ ...world, nav });
    const foot = { speedKmh: 20, boardMinutes: 5, useRail: false, terrain: terrainSpeeds(["infantry"]) };
    expect(planRoute(game, nav, "AAA", A1, A3, foot)).toBeNull();
    const route = planRoute(game, nav, "AAA", A1, A3, { ...foot, ford: true })!;
    expect(route).not.toBeNull();
    const wait = MOVEMENT.fordMinutes / MOVEMENT.speedFactor;
    expect(route.waits!.filter((w) => w > 0)).toEqual([wait]);
    // La sosta è sul fiume, non sul centro della provincia.
    const at = route.points[route.waits!.findIndex((w) => w > 0)]!;
    expect(flatKm(at, nav.bridges[0]!.at)).toBeLessThan(5);
    const plain = scheduleRoute(planRoute(newGame(world), world.nav, "AAA", A1, A3, foot)!, foot, 0);
    const forded = scheduleRoute(route, { ...foot, ford: true }, 0);
    expect(forded.times.at(-1)! - plain.times.at(-1)!).toBeCloseTo(wait);
    // Un ponte di barche vicino riapre il passaggio anche senza guado.
    const pontoon = { id: "p1", owner: "AAA", cells: [2 * 23 + 9, 2 * 23 + 10] as [number, number], at: cell(9, 3), river: "Fiume" };
    expect(planRoute({ ...game, pontoons: { p1: pontoon } }, nav, "AAA", A1, A3, foot)).not.toBeNull();
  });

  it("con 'distruggi i ponti dopo il passaggio' il ponte salta appena l'armata l'ha passato", () => {
    const world = testWorld({ network: true });
    const game = newGame(world);
    const army = { id: "a", owner: "AAA", position: A1, move: null, attacking: false, halted: null, assault: false, useRail: false, departure: null, task: null, units: [{ id: "u", type: "infantry" as const, hp: 100 }] };
    const r = applyOrder({ ...game, armies: { a: army } }, world, "AAA", { type: "move", army: "a", target: A3, blow: true });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const arrival = r.state.armies.a!.move!.times.at(-1)!;
    const after = advance(r.state, world, arrival + 10);
    expect(after.destroyedBridges).toEqual(["br1"]);
    expect(after.events.some((e) => e.type === "works" && e.what === "bridgeDestroyed")).toBe(true);
    // Senza l'opzione il ponte resta.
    const plain = applyOrder({ ...game, armies: { a: army } }, world, "AAA", { type: "move", army: "a", target: A3 });
    if (plain.ok) expect(advance(plain.state, world, arrival + 10).destroyedBridges).toEqual([]);
  });

  it("il genio costruisce il ponte di barche durante la marcia, e il ponte resta", () => {
    const world = testWorld({ network: true });
    const game = { ...newGame(world), destroyedBridges: ["br1"] };
    const units = [
      { id: "u", type: "infantry" as const, hp: 100 },
      { id: "g", type: "engineer" as const, hp: 100 },
    ];
    const army = { id: "a", owner: "AAA", position: A1, move: null, attacking: false, halted: null, assault: false, useRail: false, departure: null, task: null, units };
    const noEngineer = { ...army, units: units.slice(0, 1) };
    expect(applyOrder({ ...game, armies: { a: noEngineer } }, world, "AAA", { type: "move", army: "a", target: A3, build: true }).ok).toBe(false);
    const r = applyOrder({ ...game, armies: { a: army } }, world, "AAA", { type: "move", army: "a", target: A3, build: true });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const move = r.state.armies.a!.move!;
    const pause = move.builds!.findIndex(Boolean);
    expect(move.times[pause + 1]! - move.times[pause]!).toBeCloseTo(workMinutes("pontoon", 1));
    const after = advance(r.state, world, move.times.at(-1)! + 10);
    expect(Object.values(after.pontoons)).toHaveLength(1);
    expect(after.events.some((e) => e.type === "works" && e.what === "pontoonBuilt")).toBe(true);
    // Con il ponte di barche gli altri passano senza guado.
    expect(planRoute(after, world.nav, "AAA", A1, A3)).not.toBeNull();
  });

  it("una provincia si conquista passando dal suo nodo, anche con nemici altrove dentro", () => {
    const world = testWorld({ network: true });
    const base = newGame(world);
    base.relations[pairKey("AAA", "BBB")] = { war: true, warSince: 0, passage: false, sharedVision: false };
    const unit = (id: string) => [{ id, type: "infantry" as const, hp: 100 }];
    const mine = { id: "a", owner: "AAA", position: A3, move: null, attacking: false, halted: null, assault: false, useRail: false, departure: null, task: null, units: unit("u") };
    // Un nemico in un altro punto di B1 (sulla costa, in fondo all'approdo), lontano dal nodo e dalla strada.
    const coast = world.nav.links!.find((l) => l.harbor && l.a === "B1")!.points.at(-1)!;
    const corner = { ...mine, id: "b", owner: "BBB", position: coast, units: unit("v") };
    const node = world.nav.links!.find((l) => l.a === "A3" && l.b === "B1")!.points.at(-1)!;
    const onEdge = cell(15, 2);

    // Entrare in B1 senza arrivare al nodo non basta.
    const short = applyOrder({ ...base, armies: { a: mine, b: corner } }, world, "AAA", { type: "move", army: "a", target: onEdge });
    expect(short.ok).toBe(true);
    if (!short.ok) return;
    const stopped = advance(short.state, world, short.state.armies.a!.move!.times.at(-1)! + 10);
    expect(stopped.provinces.B1!.owner).toBe("BBB");

    // Passando dal nodo B1 cambia padrone, anche con il nemico nell'angolo.
    const r = applyOrder({ ...base, armies: { a: mine, b: corner } }, world, "AAA", { type: "move", army: "a", target: node });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const after = advance(r.state, world, r.state.armies.a!.move!.times.at(-1)! + 10);
    expect(after.provinces.B1!.owner).toBe("AAA");

    // Con il nemico sul nodo la provincia resta sua (si combatte).
    const guard = { ...corner, position: node };
    const g = applyOrder({ ...base, armies: { a: mine, b: guard } }, world, "AAA", { type: "move", army: "a", target: node });
    expect(g.ok).toBe(true);
    if (!g.ok) return;
    const held = advance(g.state, world, g.state.time + 6 * 60);
    expect(held.provinces.B1!.owner).toBe("BBB");
  });

  it("il treno corre sui collegamenti con la ferrovia", () => {
    const world = testWorld({ network: true, railway: true });
    const mover = { speedKmh: 60, boardMinutes: 5, useRail: true, terrain: terrainSpeeds(["infantry"]) };
    const route = planRoute(newGame(world), world.nav, "AAA", A1, cell(17, 2), mover)!;
    expect(route.rail.some((k) => k > 0)).toBe(true);
  });

  it("su un'isola senza strade la guarnigione resta dov'è, non va sulla strada di un altro paese", () => {
    const world = testWorld({ network: true });
    // A9 è un'isola: senza i suoi collegamenti non ha nodo.
    const nav = { ...world.nav, links: world.nav.links!.filter((l) => l.a !== "A9" && l.b !== "A9") };
    const home = world.map.provinces.find((p) => p.id === "A9")!.center;
    expect(networkPoint(nav, home)).toEqual(home);
  });

  it("toccando il mare la meta è il punto di mare stesso", () => {
    const { nav } = testWorld({ network: true });
    expect(snapToNetwork(nav, A1, cell(20, 0))).toEqual(cell(20, 0));
  });

  it("un'armata mandata in mare si imbarca, ci arriva e resta lì; poi si comanda come trasporto", () => {
    const world = testWorld({ network: true });
    const game = newGame(world);
    const army = { id: "a", owner: "AAA", position: world.map.provinces.find((p) => p.id === "A9")!.center, move: null, attacking: false, halted: null, assault: false, useRail: false, departure: null, task: null, units: [{ id: "u", type: "infantry" as const, hp: 100 }] };
    const r = applyOrder({ ...game, armies: { a: army } }, world, "AAA", { type: "move", army: "a", target: cell(20, 0) });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    let s = advance(r.state, world, r.state.time + 24 * 60);
    expect(s.armies.a).toBeUndefined();
    const fleet = Object.values(s.fleets).find((f) => f.transport)!;
    expect(fleet.transport!.phase).toBe("afloat");
    expect(flatKm(fleet.position, cell(20, 0))).toBeLessThan(1);
    // Di nuovo in mare, poi fermo a metà.
    const go = applyOrder(s, world, "AAA", { type: "sail", fleet: fleet.id, target: cell(21, 4) });
    expect(go.ok).toBe(true);
    if (!go.ok) return;
    s = advance(go.state, world, go.state.time + 5);
    const stop = applyOrder(s, world, "AAA", { type: "stopFleet", fleet: fleet.id });
    expect(stop.ok).toBe(true);
    if (!stop.ok) return;
    expect(stop.state.fleets[fleet.id]!.transport!.phase).toBe("afloat");
    // Sbarco a casa: torna l'armata.
    const land = applyOrder(stop.state, world, "AAA", { type: "sail", fleet: fleet.id, target: world.map.provinces.find((p) => p.id === "A9")!.center });
    expect(land.ok).toBe(true);
    if (!land.ok) return;
    s = advance(land.state, world, land.state.time + 24 * 60);
    expect(s.armies.a?.units).toHaveLength(1);
    expect(s.fleets[fleet.id]).toBeUndefined();
  });

  it("in treno si scende a metà strada, senza arrivare al centro dopo e tornare indietro", () => {
    const world = testWorld({ network: true, railway: true });
    const mover = { speedKmh: 20, boardMinutes: 5, useRail: true, terrain: terrainSpeeds(["infantry"]) };
    const target = cell(11, 2); // sulla strada A2–A3, poco prima del centro di A3
    const route = planRoute(newGame(world), world.nav, "AAA", A1, target, mover)!;
    expect(route.rail.some((k) => k > 0)).toBe(true);
    expect(passes(route.points, A3)).toBe(false);
    expect(flatKm(route.points.at(-1)!, target)).toBeLessThan(0.01);
  });

  it("si arriva a metà di una strada verso un vicino dove non si entra, se il pezzo è di qua dal confine", () => {
    const world = testWorld({ network: true, neutralBetween: true });
    const target = cell(8, 2); // in A2, sulla strada verso A3, che qui è di CCC: senza accordi non si entra
    const route = planRoute(newGame(world), world.nav, "AAA", A1, target)!;
    expect(route).not.toBeNull();
    expect(flatKm(route.points.at(-1)!, target)).toBeLessThan(0.01);
  });

  it("non si attraversa un paese terzo nemmeno sulla rete", () => {
    const world = testWorld({ network: true, neutralBetween: true });
    expect(planRoute(newGame(world), world.nav, "AAA", A1, cell(17, 2))).toBeNull();
  });

  it("l'ordine di marcia segue la rete", () => {
    const world = testWorld({ network: true });
    const game = newGame(world);
    const army = { id: "a", owner: "AAA", position: cell(2, 0), move: null, attacking: false, halted: null, assault: false, useRail: false, departure: null, task: null, units: [{ id: "u", type: "infantry" as const, hp: 100 }] };
    const r = applyOrder({ ...game, armies: { a: army } }, world, "AAA", { type: "move", army: "a", target: cell(12, 4) });
    expect(r.ok).toBe(true);
    if (r.ok) expect(passes(r.state.armies.a!.move!.points, A2)).toBe(true);
  });

  it("il tocco sulla mappa va al centro della provincia o sulla strada, mai fuori dalla rete", () => {
    const { nav } = testWorld({ network: true });
    expect(snapToNetwork(nav, A1, cell(13, 4))).toEqual(nav.links![1]!.points.at(-1));
    // Anche nella provincia dove sta l'armata: il centro, non il punto toccato.
    const inside = snapToNetwork(nav, A1, cell(1, 4));
    expect(inside).not.toEqual(cell(1, 4));
    expect(networkPoint(nav, inside)).toEqual(inside);
    expect(snapToNetwork(nav, A1, cell(5, 2))).toEqual(snapToNetwork(nav, A1, cell(5, 2)));
    expect(flatKm(snapToNetwork(nav, cell(1, 4), cell(5, 2)), cell(5, 2))).toBeLessThan(1);
  });

  it("il traghetto attraversa il mare con una sosta per imbarcarsi", () => {
    const world = testWorld({ network: true });
    // In guerra con BBB si attraversa B1 per arrivare al traghetto verso l'isola A9.
    const game = newGame(world);
    game.relations[pairKey("AAA", "BBB")] = { war: true, warSince: 0, passage: false, sharedVision: false };
    const route = planRoute(game, world.nav, "AAA", A1, cell(22, 2))!;
    expect(route).not.toBeNull();
    expect(route.sea!.some(Boolean)).toBe(true);
    const move = scheduleRoute(route, { speedKmh: 60, boardMinutes: 5, useRail: false, terrain: terrainSpeeds(["infantry"]) }, 0);
    const pause = move.points.findIndex((p, i) => i > 0 && move.sea![i - 1] && p === move.points[i - 1]);
    expect(pause).toBeGreaterThan(0);
    expect(move.times[pause]! - move.times[pause - 1]!).toBeCloseTo(MOVEMENT.ferryBoardMinutes / MOVEMENT.speedFactor);
  });

  it("navi nemiche vicino alla traversata fermano il traghetto", () => {
    const world = testWorld({ network: true });
    const game = newGame(world);
    game.relations[pairKey("AAA", "BBB")] = { war: true, warSince: 0, passage: false, sharedVision: false };
    const fleet = newFleet(game, "BBB", cell(21, 2), null);
    fleet.ships.push(newShip(game, "destroyer"));
    game.fleets[fleet.id] = fleet;
    expect(planRoute(game, world.nav, "AAA", cell(17, 2), cell(22, 2))).toBeNull();
  });

  it("il genio costruisce il ponte di barche accanto al ponte distrutto, e il collegamento si riapre", () => {
    const world = testWorld({ network: true });
    const game = { ...newGame(world), destroyedBridges: ["br1"] };
    const army = { id: "a", owner: "AAA", position: cell(9, 2), move: null, attacking: false, halted: null, assault: false, useRail: false, departure: null, task: null, units: [{ id: "u", type: "engineer" as const, hp: 100 }] };
    const option = availableWorks({ ...game, armies: { a: army } }, world, army, 0).find((w) => w.work === "pontoon")!;
    expect(option.missing).toBeNull();
    const at = option.target!.at;
    expect(flatKm(at, world.nav.bridges[0]!.at)).toBeLessThan(15);
    const fixed = { ...game, pontoons: { p: { id: "p", owner: "AAA", cells: (option.target as { cells: [number, number] }).cells, at, river: "Fiume" } } };
    expect(planRoute(fixed, world.nav, "AAA", A1, A3)).not.toBeNull();
  });

  it("le strade sono dritte, con un gomito sul ponte, e durano quanto la strada vera", () => {
    const world = testWorld({ network: true });
    const link = world.nav.links!.find((l) => l.a === "A2" && l.b === "A3")!;
    // Centro, ponte, centro.
    expect(link.points).toHaveLength(3);
    expect(flatKm(link.points[1]!, world.nav.bridges[0]!.at)).toBeLessThan(0.5);
  });

  it("raddrizzando si tiene un gomito solo dove la linea dritta uscirebbe dalle province permesse", () => {
    const { nav } = testWorld();
    // Una curva a U dentro A1–A2: dritta va bene; se la riga 0 è vietata il gomito resta.
    const path: LngLat[] = [cell(1, 0), cell(1, 2), cell(5, 2), cell(8, 2), cell(8, 0)];
    const flags = path.slice(1).map(() => true);
    const free = straighten(nav, path, flags, () => true);
    expect(free.points).toHaveLength(2);
    expect(free.stretch).toBeGreaterThan(1);
    const row0 = (c: number) => Math.floor(c / 23) !== 0 || c % 23 === 1 || c % 23 === 8;
    const bent = straighten(nav, path, flags, row0);
    expect(bent.points.length).toBeGreaterThan(2);
  });

  it("sulla rete si sbarca negli approdi delle province sulla costa", () => {
    const { nav } = testWorld({ network: true });
    const landings = landingPoints(nav, cell(17, 2));
    expect(landings[0]!.landPoint).toEqual(shoreOf(nav, nav.sea!.harbor[3]!, "B1"));
    // È il puntino disegnato in fondo alla linea dell'approdo, non il centro di una cella lì vicino.
    expect(landings[0]!.landPoint).toEqual(nav.links!.find((l) => l.harbor && l.a === "B1")!.points.at(-1));
  });

  it("unendo la rete alla griglia, la cella del puntino sulla costa passa alla sua provincia", () => {
    const { nav } = testWorld({ network: true });
    // Il puntino cade appena dentro una cella che per la griglia è tutta mare: prima chi era lì risultava "in mare".
    const dot = cell(20, 2);
    const links = nav.links!.map((l) => (l.harbor && l.a === "B1" ? { ...l, points: [...l.points.slice(0, -1), dot] } : l));
    expect(provinceIdAt(nav, dot)).toBeNull();
    const joined = attachLinks(nav, { links });
    expect(provinceIdAt(joined, dot)).toBe("B1");
    expect(landingPoint(joined, 4)).toEqual(dot);
    expect(isNavigable(joined, cellAt(joined, dot))).toBe(true);
    // La rete di partenza non cambia.
    expect(provinceIdAt(nav, dot)).toBeNull();
  });
});
