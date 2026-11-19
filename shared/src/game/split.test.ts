import { describe, expect, it } from "vitest";
import { AIRCRAFT_TYPES } from "../data/air.js";
import { SHIP_TYPES, type ShipTypeId } from "../data/naval.js";
import { UNIT_TYPES, type UnitTypeId } from "../data/units.js";
import type { LngLat } from "../map/types.js";
import { flatKm } from "../nav/grid.js";
import { advance, createGame } from "./engine.js";
import { armyPosition } from "./movement.js";
import { fleetPosition } from "./navy.js";
import { applyOrder, type Order } from "./orders.js";
import type { Army, Fleet, GameState } from "./state.js";
import { cell, testWorld } from "./testMaps.js";

// Dividere armate, flotte e squadriglie: le unità scelte formano un gruppo nuovo, fermo nel punto dove si trovano.

const world = testWorld();

function newGame(): GameState {
  return { ...createGame(world.map, { playerNation: "AAA", realNowMs: 0, seed: 0 }), armies: {} };
}

function order(state: GameState, o: Order, nation = "AAA"): GameState {
  const r = applyOrder(state, world, nation, o);
  if (!r.ok) throw new Error(r.error);
  return r.state;
}

function error(state: GameState, o: Order, nation = "AAA"): string | null {
  const r = applyOrder(state, world, nation, o);
  return r.ok ? null : r.error;
}

function place(state: GameState, id: string, owner: string, at: LngLat, types: UnitTypeId[]): GameState {
  const army: Army = {
    id,
    owner,
    position: at,
    move: null,
    attacking: false,
    halted: null,
    assault: false,
    useRail: false,
    departure: null,
    task: null,
    units: types.map((type, i) => ({ id: `${id}u${i}`, type, hp: UNIT_TYPES[type].hp })),
  };
  return { ...state, armies: { ...state.armies, [id]: army } };
}

function fleet(state: GameState, id: string, owner: string, at: LngLat, types: ShipTypeId[]): GameState {
  const f: Fleet = { id, owner, position: at, voyage: null, port: null, ships: types.map((type, i) => ({ id: `${id}s${i}`, type, hp: SHIP_TYPES[type].hp })) };
  return { ...state, fleets: { ...state.fleets, [id]: f } };
}

describe("dividere i gruppi", () => {
  it("un'armata ferma si divide: le unità scelte formano un'armata nuova nello stesso punto", () => {
    let game = place(newGame(), "a", "AAA", cell(1, 2), ["infantry", "infantry", "artillery"]);
    game = order(game, { type: "splitArmy", army: "a", units: ["au0", "au2"] });
    const created = Object.values(game.armies).find((x) => x.id !== "a")!;
    expect(game.armies.a!.units.map((u) => u.id)).toEqual(["au1"]);
    expect(created.units.map((u) => u.id)).toEqual(["au0", "au2"]);
    expect(created.position).toEqual(cell(1, 2));
    expect(created.move).toBeNull();
    // Restano separate anche col passare del tempo (l'unione avviene solo arrivando dove un'altra armata è ferma).
    game = advance(game, world, 120);
    expect(Object.keys(game.armies)).toHaveLength(2);
  });

  it("un'armata in marcia si divide: il gruppo staccato si ferma lì, il resto prosegue più veloce senza l'unità lenta", () => {
    let game = place(newGame(), "a", "AAA", cell(1, 2), ["infantry", "artillery"]);
    game = order(game, { type: "move", army: "a", target: cell(14, 2) });
    const arrivalBefore = game.armies.a!.move!.times.at(-1)!;
    game = advance(game, world, Math.floor(arrivalBefore / 3));
    const here = armyPosition(game.armies.a!, game.time);
    game = order(game, { type: "splitArmy", army: "a", units: ["au1"] });
    const artillery = Object.values(game.armies).find((x) => x.id !== "a")!;
    expect(artillery.move).toBeNull();
    expect(flatKm(artillery.position, here)).toBeLessThan(0.01);
    expect(game.armies.a!.move).not.toBeNull();
    expect(game.armies.a!.move!.times.at(-1)!).toBeLessThan(arrivalBefore);
    game = advance(game, world, arrivalBefore);
    expect(flatKm(game.armies.a!.position, cell(14, 2))).toBeLessThan(1);
    expect(flatKm(game.armies[artillery.id]!.position, here)).toBeLessThan(0.01);
  });

  it("non si divide in battaglia, né tutta l'armata, né senza scegliere, né con unità non sue", () => {
    let game = place(newGame(), "a", "AAA", cell(14, 2), ["infantry", "infantry"]);
    expect(error(game, { type: "splitArmy", army: "a", units: [] })).toBe("Scegli almeno un'unità da staccare.");
    expect(error(game, { type: "splitArmy", army: "a", units: ["au0", "au1"] })).toBe("Deve restare almeno un'unità nel gruppo di partenza.");
    expect(error(game, { type: "splitArmy", army: "a", units: ["au0", "au0"] })).toBe("Unità non valide.");
    expect(error(game, { type: "splitArmy", army: "a", units: ["zzz"] })).toBe("Unità non valide.");
    expect(error(game, { type: "splitArmy", army: "a", units: ["au0"] }, "BBB")).toBe("Armata non tua.");
    game = place(game, "b", "BBB", [cell(14, 2)[0] + 0.02, cell(14, 2)[1]], ["infantry"]);
    game = { ...game, relations: { "AAA|BBB": { war: true, passage: false, sharedVision: false } } };
    expect(error(game, { type: "splitArmy", army: "a", units: ["au0"] })).toBe("In battaglia non si può dividere l'armata.");
  });

  it("una flotta in navigazione si divide: le navi staccate si fermano, le altre proseguono", () => {
    let game = fleet(newGame(), "f", "AAA", cell(20, 0), ["destroyer", "battleship"]);
    game = order(game, { type: "sail", fleet: "f", target: cell(21, 4) });
    const arrivalBefore = game.fleets.f!.voyage!.times.at(-1)!;
    game = advance(game, world, 10);
    const here = fleetPosition(game.fleets.f!, game.time);
    game = order(game, { type: "splitFleet", fleet: "f", ships: ["fs1"] });
    const battleship = Object.values(game.fleets).find((x) => x.id !== "f")!;
    expect(battleship.voyage).toBeNull();
    expect(flatKm(battleship.position, here)).toBeLessThan(0.01);
    expect(battleship.ships.map((s) => s.type)).toEqual(["battleship"]);
    expect(game.fleets.f!.voyage!.times.at(-1)!).toBeLessThanOrEqual(arrivalBefore);
  });

  it("una squadriglia si divide solo a terra", () => {
    let game = newGame();
    const aircraft = ["fighter", "fighter", "tacticalBomber"] as const;
    game.squadrons.s = {
      id: "s",
      owner: "AAA",
      base: "A1",
      flight: null,
      readyAt: 0,
      mission: null,
      aircraft: aircraft.map((type, i) => ({ id: `ss${i}`, type, hp: AIRCRAFT_TYPES[type].hp })),
    };
    const split = order(game, { type: "splitSquadron", squadron: "s", aircraft: ["ss2"] });
    const created = Object.values(split.squadrons).find((x) => x.id !== "s")!;
    expect(created.base).toBe("A1");
    expect(created.aircraft.map((a) => a.type)).toEqual(["tacticalBomber"]);
    expect(split.squadrons.s!.aircraft).toHaveLength(2);

    game.squadrons.s = { ...game.squadrons.s, flight: { from: cell(1, 2), to: cell(6, 2), departAt: 0, arriveAt: 30, base: "A2", fuelKm: 0 } };
    expect(error(game, { type: "splitSquadron", squadron: "s", aircraft: ["ss2"] })).toBe("La squadriglia si divide solo a terra, nella sua base.");
  });
});
