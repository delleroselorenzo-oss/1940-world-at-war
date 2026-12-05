import { describe, expect, it } from "vitest";
import { BUILDINGS } from "../data/buildings.js";
import { UNIT_TYPES } from "../data/units.js";
import { advance, createGame } from "./engine.js";
import { conditionOf, damageBuildings, effectiveBuildings, repairOption } from "./buildings.js";
import { provinceProductionPerDay } from "./economy.js";
import { applyOrder, type Order } from "./orders.js";
import type { Army, GameState } from "./state.js";
import { testWorld } from "./testMaps.js";

// Danni agli edifici (19/11/2026): prima le fortificazioni, poi gli altri in parti uguali; a zero si perde un livello;
// un edificio danneggiato rende in proporzione; si ripara solo col tasto Ripara.

const world = testWorld();
const center = (id: string) => world.map.provinces.find((p) => p.id === id)!.center;
const HP = BUILDINGS.hpPerLevel;

function newGame(): GameState {
  const game = createGame(world.map, { playerNation: "AAA", realNowMs: 0 });
  for (const n of Object.values(game.nations)) for (const r of Object.keys(n.stock)) n.stock[r as keyof typeof n.stock] = 100_000;
  return { ...game, armies: {} };
}

function order(state: GameState, o: Order, nation = "AAA"): GameState {
  const r = applyOrder(state, world, nation, o);
  if (!r.ok) throw new Error(r.error);
  return r.state;
}

describe("danni agli edifici", () => {
  it("prima le fortificazioni, poi gli altri in parti uguali; a zero si perde un livello", () => {
    const s = newGame();
    s.buildings.B1 = { fortifications: 1, industry: 2, barracks: 1 };
    damageBuildings(s, "B1", HP / 2);
    expect(conditionOf(s, "B1", "fortifications")).toBeCloseTo(0.5);
    expect(conditionOf(s, "B1", "industry")).toBe(1);
    // Le fortificazioni cadono (perdono l'unico livello), il resto del danno va diviso tra gli altri due.
    damageBuildings(s, "B1", HP / 2 + HP);
    expect(s.buildings.B1!.fortifications).toBeUndefined();
    expect(conditionOf(s, "B1", "industry")).toBeCloseTo(1 - HP / 2 / (2 * HP));
    expect(conditionOf(s, "B1", "barracks")).toBeCloseTo(0.5);
    // La caserma a zero scende di livello (qui sparisce).
    damageBuildings(s, "B1", 2 * (HP / 2));
    expect(s.buildings.B1!.barracks).toBeUndefined();
  });

  it("un edificio danneggiato rende in proporzione alla sua condizione", () => {
    const s = newGame();
    const province = world.map.provinces.find((p) => p.id === "A1")!;
    s.buildings.A1 = { industry: 2 };
    const full = provinceProductionPerDay(province, s.provinces.A1!, effectiveBuildings(s, "A1"));
    damageBuildings(s, "A1", HP); // metà della vita di due livelli
    const half = provinceProductionPerDay(province, s.provinces.A1!, effectiveBuildings(s, "A1"));
    const none = provinceProductionPerDay(province, s.provinces.A1!, {});
    expect(half.money!).toBeCloseTo((full.money! + none.money!) / 2);
  });

  it("l'artiglieria bombarda gli edifici di una provincia nemica vuota a portata", () => {
    let s = newGame();
    s.relations = { "AAA|BBB": { war: true, passage: false, sharedVision: false } };
    s.buildings.B1 = { fortifications: 1 };
    const km = 1 / 111.32;
    const guns: Army = {
      id: "g",
      owner: "AAA",
      // In A3, con il centro di B1 a tiro (gittata di gioco 42 km) e l'armata nemica qui sotto fuori tiro.
      position: [center("B1")[0] - 30 * km, center("B1")[1]],
      move: null,
      attacking: false,
      halted: null,
      assault: false,
      useRail: false,
      departure: null,
      task: null,
      units: [{ id: "g0", type: "artillery", hp: UNIT_TYPES.artillery.hp }],
    };
    // Un'armata nemica lontana dentro B1 (fuori dalla gittata) la tiene: sulle mappe di prova senza rete una provincia
    // vuota si conquisterebbe stando dentro.
    const keeper: Army = { ...guns, id: "k", owner: "BBB", position: [center("B1")[0] + 0.24, center("B1")[1]], units: [{ id: "k0", type: "infantry", hp: 15 }] };
    s = { ...s, armies: { g: guns, k: keeper } };
    s = advance(s, world, 60);
    expect(conditionOf(s, "B1", "fortifications")).toBeLessThan(1);
    // Con "non sparare" no.
    let quiet = newGame();
    quiet.relations = s.relations;
    quiet.buildings.B1 = { fortifications: 1 };
    quiet = advance({ ...quiet, armies: { g: { ...guns, fire: "hold" }, k: keeper } }, world, 60);
    expect(conditionOf(quiet, "B1", "fortifications")).toBe(1);
  });

  it("si ripara solo col tasto Ripara, pagando, e torna intatto a fine lavori", () => {
    let s = newGame();
    s.buildings.A1 = { industry: 1 };
    damageBuildings(s, "A1", HP / 2);
    s = advance(s, world, 600);
    expect(conditionOf(s, "A1", "industry")).toBeCloseTo(0.5);
    const option = repairOption(s, "A1", "industry")!;
    const money = s.nations.AAA!.stock.money;
    s = order(s, { type: "repairBuilding", province: "A1", building: "industry" });
    expect(s.nations.AAA!.stock.money).toBe(money - (option.cost.money ?? 0));
    s = advance(s, world, s.time + option.minutes + 5);
    expect(conditionOf(s, "A1", "industry")).toBe(1);
    expect(s.buildings.A1!.industry).toBe(1);
  });
});
