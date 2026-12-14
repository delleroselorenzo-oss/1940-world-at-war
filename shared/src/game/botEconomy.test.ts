import { describe, expect, it } from "vitest";
import { BOT_ECONOMY } from "../data/bots.js";
import { dailyBalance, economyOrders, paysBack } from "./botEconomy.js";
import { createGame } from "./engine.js";
import type { GameState } from "./state.js";
import { testWorld } from "./testMaps.js";

// Bot, strato 3: economia (5/12/2026). BBB è il bot.

const world = { ...testWorld(), nav: testWorld().nav! };

function game(amount = 100_000): GameState {
  const g = { ...createGame(world.map, { playerNation: "AAA", realNowMs: 0, seed: 0 }), armies: {} };
  const stock = g.nations.BBB!.stock;
  for (const r of Object.keys(stock)) stock[r as keyof typeof stock] = amount;
  return g;
}

describe("economia dei bot", () => {
  it("con le risorse oltre la riserva costruisce industria; senza, niente", () => {
    expect(economyOrders(game(), world, "BBB", 0).find((o) => o.type === "build")).toMatchObject({ type: "build", building: "industry" });
    expect(economyOrders(game(50), world, "BBB", 0).some((o) => o.type === "build")).toBe(false);
  });

  it("industria: un livello alla volta per nazione, e solo dove ripaga il costo", () => {
    // AAA come bot: quattro province.
    const g = { ...createGame(world.map, { playerNation: "BBB", realNowMs: 0, seed: 0 }), armies: {} };
    const stock = g.nations.AAA!.stock;
    for (const r of Object.keys(stock)) stock[r as keyof typeof stock] = 100_000;
    const build = () => economyOrders(g, world, "AAA", 0).find((o) => o.type === "build");
    expect(build()).toMatchObject({ building: "industry" });
    g.construction.A2 = { building: "industry", level: 1, startedAt: 0, finishesAt: 1080, cost: {} };
    expect(build()).toBeUndefined();
    // Una provincia che produce poco non ripaga un livello in `industryPaybackDays`.
    const a1 = world.map.provinces.find((p) => p.id === "A1")!;
    expect(paysBack(g, { ...a1, population: a1.population * 1000 })).toBe(true);
    expect(paysBack(g, { ...a1, population: 1, resource: null })).toBe(false);
    expect(BOT_ECONOMY.industryPaybackDays).toBeGreaterThan(0);
  });

  it("dove il morale è basso, prima la propaganda", () => {
    const g = game();
    g.provinces.B1 = { ...g.provinces.B1!, morale: BOT_ECONOMY.propagandaBelow - 20 };
    expect(economyOrders(g, world, "BBB", 0).find((o) => o.type === "build")).toEqual({ type: "build", province: "B1", building: "propaganda" });
  });

  it("una risorsa in rosso: contratto col mercato estero se c'è capacità, altrimenti la compra in borsa", () => {
    const g = game();
    // Tante armate da mantenere: il cibo va in rosso.
    g.armies.x = { id: "x", owner: "BBB", position: [1.75, 0.25], move: null, attacking: false, halted: null, assault: false, useRail: false, departure: null, task: null, units: Array.from({ length: 60 }, (_, i) => ({ id: `xu${i}`, type: "infantry" as const, hp: 15 })) };
    expect(dailyBalance(world.map, g, "BBB").food).toBeLessThan(0);
    // Senza porti né vicini in pace non si importa: si compra in borsa.
    expect(economyOrders(g, world, "BBB", 0).find((o) => o.type === "placeMarketOrder" && o.side === "buy" && o.resource === "food")).toBeDefined();
    // Con un porto, il contratto.
    g.buildings = { ...g.buildings, B1: { ...g.buildings.B1, port: 2 } };
    expect(economyOrders(g, world, "BBB", 0).find((o) => o.type === "setImport" && o.resource === "food")).toBeDefined();
  });

  it("vende in borsa una parte di quello che avanza molto", () => {
    const g = game(500_000);
    const sell = economyOrders(g, world, "BBB", 0).filter((o) => o.type === "placeMarketOrder" && o.side === "sell");
    expect(sell.length).toBeGreaterThan(0);
  });
});
