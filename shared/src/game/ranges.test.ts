import { describe, expect, it } from "vitest";
import { UNIT_TYPES, type UnitTypeId } from "../data/units.js";
import type { LngLat } from "../map/types.js";
import { flatKm } from "../nav/grid.js";
import { pairKey } from "./diplomacy.js";
import { createGame } from "./engine.js";
import { newFleet, newShip } from "./navy.js";
import { armyFireReach, fleetFireReach, reachKm, shootersOf, targetsInReach } from "./ranges.js";
import type { Army, GameState } from "./state.js";
import { cell, testWorld } from "./testMaps.js";

// Gittate leggibili (5/12/2026): chi è a tiro di chi, con le regole del combattimento.

const world = testWorld();

function game(war = true): GameState {
  const g = { ...createGame(world.map, { playerNation: "AAA", realNowMs: 0, seed: 0 }), armies: {} };
  if (war) g.relations[pairKey("AAA", "BBB")] = { war: true, warSince: 0, passage: false, sharedVision: false };
  return g;
}

function army(g: GameState, id: string, owner: string, at: LngLat, types: UnitTypeId[]): Army {
  const a: Army = { id, owner, position: at, move: null, attacking: false, halted: null, assault: false, useRail: false, departure: null, task: null, units: types.map((type, i) => ({ id: `${id}u${i}`, type, hp: UNIT_TYPES[type].hp })) };
  g.armies[id] = a;
  return a;
}

describe("gittate", () => {
  it("l'artiglieria ha la sua gittata, la fanteria nessuna", () => {
    const g = game();
    expect(reachKm(armyFireReach(army(g, "a", "AAA", cell(12, 2), ["infantry", "artillery"])))).toBe(UNIT_TYPES.artillery.rangeKm);
    expect(reachKm(armyFireReach(army(g, "b", "AAA", cell(12, 2), ["infantry"])))).toBe(0);
  });

  it("bersagli a tiro: armate nemiche entro la gittata, province nemiche con edifici; niente senza guerra", () => {
    const g = game();
    const gun = army(g, "a", "AAA", cell(14, 2), ["artillery"]);
    const near = army(g, "n", "BBB", cell(15, 2), ["infantry"]);
    const far = army(g, "f", "BBB", cell(19, 2), ["infantry"]);
    expect(flatKm(cell(14, 2), cell(15, 2))).toBeLessThan(UNIT_TYPES.artillery.rangeKm!);
    const tg = targetsInReach(g, world, "AAA", gun.position, armyFireReach(gun), 0);
    expect(tg.armies).toEqual([near.id]);
    expect(tg.armies).not.toContain(far.id);
    expect(targetsInReach(game(false), world, "AAA", gun.position, armyFireReach(gun), 0).armies).toEqual([]);
  });

  it("una flotta con cannoni da costa colpisce le armate sulla riva; chi può colpire un nemico", () => {
    const g = game();
    const f = newFleet(g, "AAA", cell(20, 2), null);
    f.ships.push(newShip(g, "battleship"));
    const reach = fleetFireReach(f);
    expect(reach.armies).toBeGreaterThan(0);
    const shore = army(g, "s", "BBB", cell(19, 2), ["infantry"]);
    expect(targetsInReach(g, world, "AAA", f.position, reach, 0).armies).toContain(shore.id);
    expect(shootersOf(g, "AAA", shore.position, "army", 0).fleets.map((x) => x.id)).toEqual([f.id]);
    expect(shootersOf(g, "AAA", cell(5, 2), "army", 0).fleets).toEqual([]);
  });
});
