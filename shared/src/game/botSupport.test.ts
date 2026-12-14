import { describe, expect, it } from "vitest";
import { AIRCRAFT_TYPES, type AircraftTypeId } from "../data/air.js";
import { SHIP_TYPES, type ShipTypeId } from "../data/naval.js";
import { UNIT_TYPES } from "../data/units.js";
import type { LngLat } from "../map/types.js";
import { airOrders } from "./botAir.js";
import { navyOrders } from "./botNavy.js";
import { pairKey } from "./diplomacy.js";
import { createGame } from "./engine.js";
import { harborPoint, newFleet, newShip } from "./navy.js";
import type { Fleet, GameState } from "./state.js";
import { cell, testWorld } from "./testMaps.js";

// Bot, strato 6: marina e aviazione (14/12/2026). AAA è il bot (il giocatore è BBB). Il mare sono le colonne 20-21 con gli
// approdi di B1 (colonna 20) e dell'isola A9 (colonna 21): A9 ha un porto, B1 anche (così sono porti da difendere e da
// bloccare). A1 ha la fabbrica aeronautica.

const base = testWorld();
const world = { ...base, nav: base.nav! };
const A9 = harborPoint(world.map, world.nav, "A9");
const B1 = harborPoint(world.map, world.nav, "B1");
const center = (id: string) => world.map.provinces.find((p) => p.id === id)!.center;

function game(war = true): GameState {
  const g = { ...createGame(world.map, { playerNation: "BBB", realNowMs: 0, seed: 0 }), armies: {} };
  g.buildings.A9 = { ...g.buildings.A9, port: 1 };
  g.buildings.B1 = { ...g.buildings.B1, port: 1 };
  g.buildings.A1 = { ...g.buildings.A1, aircraftFactory: 1 };
  const stock = g.nations.AAA!.stock;
  for (const r of Object.keys(stock)) stock[r as keyof typeof stock] = 1_000_000;
  if (war) g.relations[pairKey("AAA", "BBB")] = { war: true, warSince: 0, passage: false, sharedVision: false };
  return g;
}

function fleet(g: GameState, owner: string, at: LngLat, types: ShipTypeId[], port: string | null = null): Fleet {
  const f = newFleet(g, owner, at, port);
  f.ships.push(...types.map((t) => newShip(g, t)));
  return f;
}

function squadron(g: GameState, types: AircraftTypeId[], id = "s") {
  g.squadrons[id] = { id, owner: "AAA", base: "A1", flight: null, readyAt: 0, mission: null, aircraft: types.map((t, i) => ({ id: `${id}${i}`, type: t, hp: AIRCRAFT_TYPES[t].hp })) };
}

function enemyArmy(g: GameState, at: LngLat) {
  g.armies.e = { id: "e", owner: "BBB", position: at, move: null, attacking: false, halted: null, assault: false, useRail: false, departure: null, task: null, units: [{ id: "eu", type: "infantry", hp: UNIT_TYPES.infantry.hp }] };
}

describe("marina dei bot", () => {
  it("in pace la flotta in mare rientra in porto", () => {
    const g = game(false);
    const f = fleet(g, "AAA", cell(20, 0), ["destroyer", "destroyer"]);
    expect(navyOrders(g, world, "AAA", 0)).toEqual([{ type: "sail", fleet: f.id, target: A9 }]);
  });

  it("in guerra blocca il porto nemico più vicino", () => {
    const g = game();
    const f = fleet(g, "AAA", A9, ["destroyer", "destroyer"], "A9");
    expect(navyOrders(g, world, "AAA", 0)).toEqual([{ type: "sail", fleet: f.id, target: B1 }]);
  });

  it("una nave di superficie da sola non basta per il blocco: aspetta in porto", () => {
    const g = game();
    fleet(g, "AAA", A9, ["destroyer"], "A9");
    expect(navyOrders(g, world, "AAA", 0)).toEqual([]);
  });

  it("caccia una flotta nemica vista più debole", () => {
    const g = game();
    const f = fleet(g, "AAA", cell(21, 1), ["cruiser", "cruiser"]);
    const prey = fleet(g, "BBB", cell(21, 3), ["destroyer"]);
    expect(navyOrders(g, world, "AAA", 0)).toEqual([{ type: "sail", fleet: f.id, target: prey.position }]);
  });

  it("danneggiata torna in porto a ripararsi", () => {
    const g = game();
    const f = fleet(g, "AAA", cell(20, 0), ["cruiser", "cruiser"]);
    for (const s of f.ships) s.hp = SHIP_TYPES.cruiser.hp * 0.3;
    expect(navyOrders(g, world, "AAA", 0)).toEqual([{ type: "sail", fleet: f.id, target: A9 }]);
  });
});

describe("aviazione dei bot", () => {
  it("i bombardieri attaccano l'armata nemica vista nel proprio territorio", () => {
    const g = game();
    squadron(g, ["tacticalBomber", "tacticalBomber"]);
    enemyArmy(g, center("A2"));
    expect(airOrders(g, world, "AAA", 0)).toEqual([{ type: "airStrike", squadron: "s", target: "e" }]);
  });

  it("senza nemici visti a tiro bombardano la città nemica più vicina", () => {
    const g = game();
    squadron(g, ["tacticalBomber"]);
    expect(airOrders(g, world, "AAA", 0)).toEqual([{ type: "airStrike", squadron: "s", target: "B1" }]);
  });

  it("i caccia pattugliano sulla città minacciata", () => {
    const g = game();
    squadron(g, ["fighter", "fighter"]);
    enemyArmy(g, center("A2"));
    expect(airOrders(g, world, "AAA", 0)).toEqual([{ type: "patrol", squadron: "s", at: center("A1") }]);
  });

  it("una squadriglia danneggiata si ripara, anche in pace; in pace per il resto resta a terra", () => {
    const g = game(false);
    squadron(g, ["tacticalBomber"], "s");
    squadron(g, ["fighter"], "t");
    g.squadrons.s!.aircraft[0]!.hp = 1;
    expect(airOrders(g, world, "AAA", 0)).toEqual([{ type: "repairSquadron", squadron: "s" }]);
  });
});
