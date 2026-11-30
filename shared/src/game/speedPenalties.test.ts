import { describe, expect, it } from "vitest";
import { MOVEMENT } from "../data/movement.js";
import { UNIT_TYPES, type UnitTypeId } from "../data/units.js";
import type { LngLat } from "../map/types.js";
import { advance, createGame } from "./engine.js";
import { arrivalTime, healthSpeedFactor } from "./movement.js";
import { applyOrder, type Order, type World } from "./orders.js";
import type { Army, GameState } from "./state.js";
import { cell, testWorld } from "./testMaps.js";

// Rallentamenti della marcia (30/11/2026, come nel gioco di riferimento): sotto metà vita l'armata va più piano
// e in territorio nemico va a `MOVEMENT.enemyTerritorySpeed`.

function newGame(world: World): GameState {
  return { ...createGame(world.map, { playerNation: "AAA", realNowMs: 0, seed: 0 }), armies: {} };
}

function order(world: World, state: GameState, o: Order): GameState {
  const r = applyOrder(state, world, "AAA", o);
  if (!r.ok) throw new Error(r.error);
  return r.state;
}

function army(at: LngLat, types: UnitTypeId[], health = 1): Army {
  const units = types.map((type, i) => ({ id: `au${i}`, type, hp: UNIT_TYPES[type].hp * health }));
  return { id: "a", owner: "AAA", position: at, move: null, attacking: false, halted: null, assault: false, useRail: false, departure: null, task: null, units };
}

/** Minuti di marcia dell'armata `a` da `from` a `to`. */
function marchMinutes(world: World, game: GameState, a: Army, to: LngLat): number {
  const g = order(world, { ...game, armies: { a } }, { type: "move", army: "a", target: to });
  return arrivalTime(g.armies.a!)! - g.time;
}

describe("vita e velocità", () => {
  it("piena fino a metà vita, poi cala fino al minimo a vita zero", () => {
    expect(healthSpeedFactor(army(cell(0, 0), ["infantry"], 1))).toBe(1);
    expect(healthSpeedFactor(army(cell(0, 0), ["infantry"], MOVEMENT.lowHealthBelow))).toBe(1);
    expect(healthSpeedFactor(army(cell(0, 0), ["infantry"], 0))).toBeCloseTo(MOVEMENT.lowHealthMinSpeed);
    expect(healthSpeedFactor(army(cell(0, 0), ["infantry"], 0.25))).toBeCloseTo(0.75);
  });

  it("un'armata a un quarto della vita arriva più tardi", () => {
    const world = testWorld();
    const game = newGame(world);
    const healthy = marchMinutes(world, game, army(cell(1, 2), ["infantry"]), cell(8, 2));
    const worn = marchMinutes(world, game, army(cell(1, 2), ["infantry"], 0.25), cell(8, 2));
    expect(worn).toBeCloseTo(healthy / 0.75, 0);
  });
});

describe("territorio nemico", () => {
  it("si marcia a metà velocità nelle province del nemico", () => {
    const world = testWorld();
    let game = newGame(world);
    // Stesso tratto di strada (5 celle) in casa (A3) e in territorio nemico (B1).
    const home = marchMinutes(world, game, army(cell(10, 2), ["infantry"]), cell(14, 2));
    game = order(world, game, { type: "declareWar", against: "BBB" });
    const enemy = marchMinutes(world, game, army(cell(15, 2), ["infantry"]), cell(19, 2));
    expect(enemy).toBeCloseTo(home / MOVEMENT.enemyTerritorySpeed, 0);
    // Il percorso in casa non cambia con la guerra.
    expect(marchMinutes(world, game, army(cell(10, 2), ["infantry"]), cell(14, 2))).toBeCloseTo(home, 5);
  });

  it("anche sulla rete fissa: metà del collegamento A3–B1 è in territorio nemico", () => {
    const world = testWorld({ network: true });
    let game = newGame(world);
    const peace = marchMinutes(world, game, army(cell(12, 2), ["infantry"]), cell(17, 2));
    game = order(world, game, { type: "declareWar", against: "BBB" });
    const war = marchMinutes(world, game, army(cell(12, 2), ["infantry"]), cell(17, 2));
    // Metà a velocità piena e metà a metà velocità: circa 1,5 volte.
    expect(war / peace).toBeGreaterThan(1.3);
    expect(war / peace).toBeLessThan(1.7);
  });

  it("chi è in marcia quando scoppia la guerra ricalcola la marcia più lenta", () => {
    const world = testWorld();
    let game = newGame(world);
    game = order(world, { ...game, armies: { a: army(cell(12, 2), ["infantry"]) } }, { type: "move", army: "a", target: cell(19, 2) });
    const atPeace = arrivalTime(game.armies.a!)!;
    // L'armata entra in B1 senza accordi: la guerra scatta da sola e il resto della marcia rallenta.
    game = advance(game, world, game.time + 1);
    game = advance(game, world, atPeace + 1);
    expect(game.armies.a?.move).not.toBeNull();
    const atWarArrival = arrivalTime(game.armies.a!)!;
    expect(atWarArrival).toBeGreaterThan(atPeace);
  });

  it("dichiarare guerra rallenta le marce già in corso nel suo territorio", () => {
    const world = testWorld();
    let game = newGame(world);
    game = order(world, { ...game, armies: { a: army(cell(15, 2), ["infantry"]) } }, { type: "move", army: "a", target: cell(19, 2) });
    const before = arrivalTime(game.armies.a!)!;
    game = order(world, game, { type: "declareWar", against: "BBB" });
    expect(arrivalTime(game.armies.a!)!).toBeGreaterThan(before);
  });
});
