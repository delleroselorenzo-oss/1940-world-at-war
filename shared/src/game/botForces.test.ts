import { describe, expect, it } from "vitest";
import { BOT_FORCES } from "../data/bots.js";
import { UNIT_TYPES, type UnitTypeId } from "../data/units.js";
import { branchOf, forcesOrders, forcesShare, forcesUpkeep } from "./botForces.js";
import { pairKey } from "./diplomacy.js";
import { nationProductionPerDay } from "./economy.js";
import { createGame } from "./engine.js";
import type { GameState } from "./state.js";
import { testWorld } from "./testMaps.js";

// Bot, strato 5: forze armate (14/12/2026). BBB è il bot; B1, la sua capitale, ha caserma e fabbriche di artiglieria e
// corazzati. In `rich` B1 ha 50 volte gli abitanti: incassa abbastanza da volere anche gli aerei.

const base = testWorld();
const world = { ...base, nav: base.nav! };
const rich = {
  ...world,
  map: { ...world.map, provinces: world.map.provinces.map((p) => (p.id === "B1" ? { ...p, population: p.population * 50 } : p)) },
};

function game(w = world, war = false): GameState {
  const g = { ...createGame(w.map, { playerNation: "AAA", realNowMs: 0, seed: 0 }), armies: {} };
  const stock = g.nations.BBB!.stock;
  for (const r of Object.keys(stock)) stock[r as keyof typeof stock] = 1_000_000;
  if (war) g.relations[pairKey("AAA", "BBB")] = { war: true, warSince: 0, passage: false, sharedVision: false };
  return g;
}

function army(g: GameState, owner: string, n: number, type: UnitTypeId = "infantry"): void {
  const id = `a${Object.keys(g.armies).length}`;
  const at = world.map.provinces.find((p) => p.id === "B1")!.center;
  g.armies[id] = { id, owner, position: at, move: null, attacking: false, halted: null, assault: false, useRail: false, departure: null, task: null, units: Array.from({ length: n }, (_, i) => ({ id: `${id}u${i}`, type, hp: UNIT_TYPES[type].hp })) };
}

const recruits = (g: GameState, w = world) => forcesOrders(g, w, "BBB").flatMap((o) => (o.type === "recruit" ? [o.unitType] : []));

describe("forze armate dei bot", () => {
  it("la quota da spendere cresce con il pericolo", () => {
    expect(forcesShare(game(), world.map, "BBB")).toBeCloseTo(BOT_FORCES.share.peace * BOT_FORCES.personality.cautious);
    expect(forcesShare(game(world, true), world.map, "BBB")).toBeCloseTo(BOT_FORCES.share.war * BOT_FORCES.personality.cautious);
  });

  it("sotto la quota produce un esercito misto, una unità per linea libera", () => {
    const orders = recruits(game(world, true));
    expect(orders.length).toBeGreaterThan(1);
    // Caserma, fabbrica di artiglieria e di corazzati: al massimo un'unità ciascuna.
    expect(new Set(orders).size).toBe(orders.length);
    expect(orders.some((t) => t === "artillery" || t === "antiTank" || t === "antiAircraft")).toBe(true);
  });

  it("con tanta fanteria non ne aggiunge altra: aspetta gli altri tipi", () => {
    const g = game(world, true);
    army(g, "BBB", 2);
    const orders = recruits(g);
    expect(orders).not.toContain("infantry");
    expect(orders.length).toBeGreaterThan(0);
  });

  it("oltre la quota non produce niente", () => {
    const g = game(world, true);
    const want = nationProductionPerDay(world.map, g, "BBB").money * forcesShare(g, world.map, "BBB");
    army(g, "BBB", Math.ceil(want / UNIT_TYPES.infantry.upkeepPerDay.money!) + 1);
    expect(recruits(g)).toEqual([]);
  });

  it("conta anche quello che è in produzione", () => {
    const g = game(world, true);
    g.production.B1 = [{ unitType: "infantry", durationMinutes: 120, finishesAt: 120 }];
    expect(forcesUpkeep(g, "BBB").get("infantry")).toBe(UNIT_TYPES.infantry.upkeepPerDay.money);
  });

  it("se incassa abbastanza costruisce la fabbrica aeronautica, poi gli aerei", () => {
    const g = game(rich, true);
    expect(forcesOrders(g, rich, "BBB")).toContainEqual({ type: "build", province: "B1", building: "aircraftFactory" });
    g.buildings.B1 = { ...g.buildings.B1, aircraftFactory: 1 };
    expect(recruits(g, rich).some((t) => branchOf(t) === "air")).toBe(true);
    // Un paese povero non la costruisce: non potrebbe mantenere nemmeno un caccia.
    expect(forcesOrders(game(world), world, "BBB").some((o) => o.type === "build")).toBe(false);
  });
});
