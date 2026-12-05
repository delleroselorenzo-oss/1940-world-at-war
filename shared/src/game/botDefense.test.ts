import { describe, expect, it } from "vitest";
import { BOT_DEFENSE } from "../data/bots.js";
import { UNIT_TYPES, type UnitTypeId } from "../data/units.js";
import type { LngLat } from "../map/types.js";
import { dangerOf, defenseOrders } from "./botDefense.js";
import { opinionKey, pairKey } from "./diplomacy.js";
import { createGame } from "./engine.js";
import type { Army, GameState } from "./state.js";
import { cell, testWorld } from "./testMaps.js";

// Bot, strato 2: difesa (5/12/2026). BBB è il bot (prudente), con la città B1 (caserma).

const world = { ...testWorld(), nav: testWorld().nav! };
const B1: LngLat = world.map.provinces.find((p) => p.id === "B1")!.center;

function game(rich = true): GameState {
  const g = { ...createGame(world.map, { playerNation: "AAA", realNowMs: 0, seed: 0 }), armies: {} };
  const stock = g.nations.BBB!.stock;
  if (rich) for (const r of Object.keys(stock)) stock[r as keyof typeof stock] = 100_000;
  return g;
}

function army(g: GameState, id: string, owner: string, at: LngLat, n: number, type: UnitTypeId = "infantry"): void {
  const a: Army = { id, owner, position: at, move: null, attacking: false, halted: null, assault: false, useRail: false, departure: null, task: null, units: Array.from({ length: n }, (_, i) => ({ id: `${id}u${i}`, type, hp: UNIT_TYPES[type].hp })) };
  g.armies[id] = a;
}

const war = (g: GameState) => (g.relations[pairKey("AAA", "BBB")] = { war: true, warSince: 0, passage: false, sharedVision: false });

describe("difesa dei bot", () => {
  it("pericolo: pace, tensione con un vicino più forte e ostile, guerra", () => {
    const g = game();
    expect(dangerOf(g, world.map, "BBB")).toBe("peace");
    const w = { ...world, map: { ...world.map, provinces: world.map.provinces.map((p) => (p.id === "B1" ? { ...p, neighbors: [{ id: "A3", distanceKm: 55 }] } : p)) } };
    g.opinions = { [opinionKey("BBB", "AAA")]: -60 };
    army(g, "a", "AAA", cell(2, 2), 10);
    expect(dangerOf(g, w.map, "BBB")).toBe("tension");
    war(g);
    expect(dangerOf(g, w.map, "BBB")).toBe("war");
  });

  it("una città senza guarnigione arruola fanteria, ma solo se le resta la riserva", () => {
    expect(defenseOrders(game(), world, "BBB", 0)).toContainEqual({ type: "recruit", province: "B1", unitType: "infantry" });
    const poor = game(false);
    const stock = poor.nations.BBB!.stock;
    for (const r of Object.keys(stock)) stock[r as keyof typeof stock] = 500;
    expect(defenseOrders(poor, world, "BBB", 0).some((o) => o.type === "recruit")).toBe(false);
    // Con la guarnigione già al suo posto, niente.
    const ok = game();
    army(ok, "g", "BBB", B1, Math.ceil(BOT_DEFENSE.garrisonPeace / UNIT_TYPES.infantry.defense.soft) + 2);
    expect(defenseOrders(ok, world, "BBB", 0).some((o) => o.type === "recruit")).toBe(false);
  });

  it("un invasore più debole si contrattacca; uno più forte no (si rinforza la città)", () => {
    const g = game();
    war(g);
    army(g, "g", "BBB", B1, 12); // guarnigione abbondante in B1
    army(g, "f", "BBB", cell(18, 3), 4); // armata libera
    army(g, "x", "AAA", cell(16, 1), 1); // invasore piccolo dentro B1
    const orders = defenseOrders(g, world, "BBB", 0);
    expect(orders.find((o) => o.type === "move")).toMatchObject({ type: "move", attack: true });

    const h = game();
    war(h);
    army(h, "f", "BBB", cell(18, 3), 1);
    army(h, "x", "AAA", cell(16, 1), 12); // invasore forte
    const moves = defenseOrders(h, world, "BBB", 0).filter((o) => o.type === "move");
    expect(moves.every((o) => o.type === "move" && !o.attack)).toBe(true);
  });
});
