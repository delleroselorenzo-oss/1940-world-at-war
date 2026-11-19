import { describe, expect, it } from "vitest";
import { MOVEMENT } from "../data/movement.js";
import { UNIT_TYPES, type UnitTypeId } from "../data/units.js";
import type { LngLat } from "../map/types.js";
import { advance, createGame } from "./engine.js";
import { arrivalTime } from "./movement.js";
import { applyOrder, type Order } from "./orders.js";
import type { GameState } from "./state.js";
import { cell, testWorld } from "./testMaps.js";

// Marcia forzata: più veloce di `forcedMarchSpeed`, le unità perdono vita all'ora di marcia (mai sotto il minimo),
// si spegne all'arrivo.

const world = testWorld();

function newGame(): GameState {
  return { ...createGame(world.map, { playerNation: "AAA", realNowMs: 0, seed: 0 }), armies: {} };
}

function order(state: GameState, o: Order): GameState {
  const r = applyOrder(state, world, "AAA", o);
  if (!r.ok) throw new Error(r.error);
  return r.state;
}

function place(state: GameState, at: LngLat, types: UnitTypeId[]): GameState {
  const units = types.map((type, i) => ({ id: `au${i}`, type, hp: UNIT_TYPES[type].hp }));
  return {
    ...state,
    armies: { a: { id: "a", owner: "AAA", position: at, move: null, attacking: false, halted: null, assault: false, useRail: false, departure: null, task: null, units } },
  };
}

describe("marcia forzata", () => {
  it("si ordina solo in marcia", () => {
    const game = place(newGame(), cell(1, 2), ["infantry"]);
    expect(applyOrder(game, world, "AAA", { type: "forcedMarch", army: "a", on: true }).ok).toBe(false);
  });

  it("arriva prima, perde vita marciando e si spegne all'arrivo", () => {
    let game = place(newGame(), cell(1, 2), ["infantry"]);
    game = order(game, { type: "move", army: "a", target: cell(14, 2) });
    const normal = arrivalTime(game.armies.a!)!;
    game = order(game, { type: "forcedMarch", army: "a", on: true });
    const forced = arrivalTime(game.armies.a!)!;
    expect(forced).toBeLessThan(normal);
    // Il tratto a piedi va `forcedMarchSpeed` volte più veloce (alla partenza: tutto il percorso).
    expect(forced).toBeCloseTo(normal / MOVEMENT.forcedMarchSpeed, 0);
    game = advance(game, world, forced + 10);
    const a = game.armies.a!;
    expect(a.move).toBeNull();
    expect(a.forced).toBe(false);
    const max = UNIT_TYPES.infantry.hp;
    expect(a.units[0]!.hp).toBeLessThan(max);
    expect(a.units[0]!.hp).toBeGreaterThanOrEqual(max * MOVEMENT.forcedMarchMinHealth);
  });

  it("la fatica non scende sotto il minimo", () => {
    let game = place(newGame(), cell(1, 2), ["infantry"]);
    game = { ...game, armies: { a: { ...game.armies.a!, units: [{ id: "au0", type: "infantry", hp: UNIT_TYPES.infantry.hp * MOVEMENT.forcedMarchMinHealth + 0.01 }] } } };
    game = order(game, { type: "move", army: "a", target: cell(14, 2) });
    game = order(game, { type: "forcedMarch", army: "a", on: true });
    game = advance(game, world, arrivalTime(game.armies.a!)! + 10);
    expect(game.armies.a!.units[0]!.hp).toBeCloseTo(UNIT_TYPES.infantry.hp * MOVEMENT.forcedMarchMinHealth, 5);
  });
});
