import { describe, expect, it } from "vitest";
import { UNIT_TYPES, type UnitTypeId } from "../data/units.js";
import type { LngLat } from "../map/types.js";
import { flatKm } from "../nav/grid.js";
import { advance, createGame } from "./engine.js";
import { arrivalTime } from "./movement.js";
import { applyOrder, type Order } from "./orders.js";
import type { Army, GameState } from "./state.js";
import { cell, testWorld } from "./testMaps.js";
import { MAX_WAYPOINTS, remainingVia } from "./waypoints.js";

// "Aggiungi tappa": la marcia passa per i punti scelti dal giocatore, in ordine, anche se non è la strada più rapida.

const world = testWorld();

function newGame(): GameState {
  return { ...createGame(world.map, { playerNation: "AAA", realNowMs: 0, seed: 0 }), armies: {} };
}

function order(state: GameState, o: Order): GameState {
  const r = applyOrder(state, world, "AAA", o);
  if (!r.ok) throw new Error(r.error);
  return r.state;
}

function error(state: GameState, o: Order): string | null {
  const r = applyOrder(state, world, "AAA", o);
  return r.ok ? null : r.error;
}

function place(state: GameState, at: LngLat, types: UnitTypeId[]): GameState {
  const army: Army = {
    id: "a",
    owner: "AAA",
    position: at,
    move: null,
    attacking: false,
    halted: null,
    assault: false,
    useRail: false,
    departure: null,
    task: null,
    units: types.map((type, i) => ({ id: `u${i}`, type, hp: UNIT_TYPES[type].hp })),
  };
  return { ...state, armies: { a: army } };
}

/** L'armata passa entro mezzo km da `p`? */
const passes = (points: LngLat[], p: LngLat) => points.some((q) => flatKm(q, p) < 0.5);

// Da ovest a est lungo la strada della riga 2; la tappa è fuori strada, due righe più a nord.
const FROM = cell(1, 2);
const TARGET = cell(8, 2);
const STOP = cell(4, 0);

describe("tappe della marcia", () => {
  it("la marcia passa per la tappa: più lunga della strada più rapida, ma da dove ha scelto il giocatore", () => {
    const direct = order(place(newGame(), FROM, ["infantry"]), { type: "move", army: "a", target: TARGET });
    expect(passes(direct.armies.a!.move!.points, STOP)).toBe(false);

    const game = order(place(newGame(), FROM, ["infantry"]), { type: "move", army: "a", target: TARGET, via: [STOP] });
    const move = game.armies.a!.move!;
    expect(passes(move.points, STOP)).toBe(true);
    expect(flatKm(move.points.at(-1)!, TARGET)).toBeLessThan(0.5);
    expect(arrivalTime(game.armies.a!)!).toBeGreaterThan(arrivalTime(direct.armies.a!)!);
    expect(game.armies.a!.via).toEqual([STOP]);
  });

  it("più tappe si toccano nell'ordine dato", () => {
    const second = cell(6, 4);
    const game = order(place(newGame(), FROM, ["infantry"]), { type: "move", army: "a", target: TARGET, via: [STOP, second] });
    const points = game.armies.a!.move!.points;
    const first = points.findIndex((q) => flatKm(q, STOP) < 0.5);
    const then = points.findIndex((q) => flatKm(q, second) < 0.5);
    expect(first).toBeGreaterThan(0);
    expect(then).toBeGreaterThan(first);
  });

  it("le tappe già passate non contano più: si sa sempre quali restano", () => {
    let game = order(place(newGame(), FROM, ["infantry"]), { type: "move", army: "a", target: TARGET, via: [STOP] });
    expect(remainingVia(game.armies.a!, game.time)).toEqual([STOP]);
    const move = game.armies.a!.move!;
    const reached = move.times[move.points.findIndex((q) => flatKm(q, STOP) < 0.5)]!;
    game = advance(game, world, reached + 1);
    expect(remainingVia(game.armies.a!, game.time)).toEqual([]);
  });

  it("dividendo l'armata in marcia, il resto passa ancora per la tappa", () => {
    let game = order(place(newGame(), FROM, ["infantry", "artillery"]), { type: "move", army: "a", target: TARGET, via: [STOP] });
    game = advance(game, world, 5);
    game = order(game, { type: "splitArmy", army: "a", units: ["u1"] });
    expect(passes(game.armies.a!.move!.points, STOP)).toBe(true);
  });

  it("con la partenza ritardata le tappe restano e si usano alla partenza", () => {
    let game = order(place(newGame(), FROM, ["infantry"]), { type: "move", army: "a", target: TARGET, via: [STOP], delayMinutes: 30 });
    expect(game.armies.a!.move).toBeNull();
    expect(remainingVia(game.armies.a!, game.time)).toEqual([STOP]);
    game = advance(game, world, 30);
    expect(passes(game.armies.a!.move!.points, STOP)).toBe(true);
  });

  it("una tappa che non si raggiunge via terra, o troppe tappe, rifiutano l'ordine", () => {
    const game = place(newGame(), FROM, ["infantry"]);
    expect(error(game, { type: "move", army: "a", target: TARGET, via: [cell(22, 2)] })).toBe("La tappa 1 non si raggiunge via terra.");
    const many = Array.from({ length: MAX_WAYPOINTS + 1 }, (_, i) => cell(1 + (i % 5), 1));
    expect(error(game, { type: "move", army: "a", target: TARGET, via: many })).toBe(`Tappe non valide (al massimo ${MAX_WAYPOINTS}).`);
  });

  it("fermarsi cancella le tappe", () => {
    let game = order(place(newGame(), FROM, ["infantry"]), { type: "move", army: "a", target: TARGET, via: [STOP] });
    game = order(game, { type: "stop", army: "a" });
    expect(game.armies.a!.via ?? null).toBeNull();
  });
});
