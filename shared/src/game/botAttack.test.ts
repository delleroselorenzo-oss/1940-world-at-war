import { describe, expect, it } from "vitest";
import { BOT_ATTACK } from "../data/bots.js";
import { UNIT_TYPES, type UnitTypeId } from "../data/units.js";
import type { LngLat } from "../map/types.js";
import { provinceCentres } from "./bombard.js";
import { attackOrders } from "./botAttack.js";
import { pairKey } from "./diplomacy.js";
import { createGame } from "./engine.js";
import type { Army, GameState } from "./state.js";
import { cell, testWorld } from "./testMaps.js";

// Bot, strato 4: attacco (5/12/2026). BBB è il bot, in guerra con AAA; la città di AAA più vicina è A1... o quella che
// costa meno raggiungere e prendere.

const world = { ...testWorld(), nav: testWorld().nav! };
const B1: LngLat = world.map.provinces.find((p) => p.id === "B1")!.center;

function game(): GameState {
  const g = { ...createGame(world.map, { playerNation: "AAA", realNowMs: 0, seed: 0 }), armies: {} };
  const stock = g.nations.BBB!.stock;
  for (const r of Object.keys(stock)) stock[r as keyof typeof stock] = 100_000;
  g.relations[pairKey("AAA", "BBB")] = { war: true, warSince: 0, passage: false, sharedVision: false };
  return g;
}

function army(g: GameState, id: string, owner: string, at: LngLat, n: number, type: UnitTypeId = "infantry"): void {
  const a: Army = { id, owner, position: at, move: null, attacking: false, halted: null, assault: false, useRail: false, departure: null, task: null, units: Array.from({ length: n }, (_, i) => ({ id: `${id}u${i}`, type, hp: UNIT_TYPES[type].hp })) };
  g.armies[id] = a;
}

describe("attacco dei bot", () => {
  it("con un gruppo abbastanza forte attacca la città nemica più conveniente", () => {
    const g = game();
    army(g, "g", "BBB", B1, 12); // guarnigione di B1, che resta
    army(g, "f", "BBB", cell(15, 3), 6); // armata libera
    const orders = attackOrders(g, world, "BBB", 0);
    const move = orders.find((o) => o.type === "move");
    expect(move).toMatchObject({ type: "move", army: "f", attack: true });
    expect(orders.some((o) => o.type === "move" && o.army === "g")).toBe(false);
  });

  it("se il gruppo non basta contro la difesa (vista o stimata), arruola per l'attacco", () => {
    const g = game();
    army(g, "g", "BBB", B1, 12);
    army(g, "f", "BBB", cell(15, 3), 1); // 5 di forza: meno di 10 × 1,5
    expect(BOT_ATTACK.unknownCityDefense * BOT_ATTACK.superiority).toBeGreaterThan(5);
    // Le campagne di AAA sono già del bot: resta solo la città A1.
    for (const id of ["A2", "A3", "A9"]) g.provinces[id] = { ...g.provinces[id]!, owner: "BBB" };
    const orders = attackOrders(g, world, "BBB", 0);
    expect(orders.some((o) => o.type === "move")).toBe(false);
    // In B1 ci sono già tante fanterie: si arruola artiglieria.
    expect(orders).toContainEqual({ type: "recruit", province: "B1", unitType: "artillery" });
  });

  it("punta anche le campagne: con le città troppo difese prende la campagna nemica vicina", () => {
    const g = game();
    army(g, "g", "BBB", B1, 12);
    army(g, "f", "BBB", cell(15, 3), 1); // basta per una campagna (difesa stimata 3), non per una città
    expect(BOT_ATTACK.unknownRuralDefense * BOT_ATTACK.superiority).toBeLessThanOrEqual(5);
    const A3 = provinceCentres(world).get("A3")!;
    expect(attackOrders(g, world, "BBB", 0)).toContainEqual({ type: "move", army: "f", target: A3, attack: true });
  });

  it("in pace non attacca", () => {
    const g = game();
    g.relations = {};
    army(g, "f", "BBB", cell(15, 3), 20);
    expect(attackOrders(g, world, "BBB", 0)).toEqual([]);
  });
});
