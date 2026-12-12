import { describe, expect, it } from "vitest";
import { FICTION } from "../data/fiction.js";
import { ECONOMY, RESOURCE_IDS } from "../data/economy.js";
import { rulesOf } from "./botMind.js";
import { opinionOf } from "./diplomacy.js";
import { createGame } from "./engine.js";
import { nationProductionPerDay } from "./economy.js";
import { hasOilWells, provinceResource, vocationOf } from "./fiction.js";
import { testWorld } from "./testMaps.js";

// Partita fiction (5/12/2026): le nazioni giocabili partono alla pari.

const world = testWorld();
const MAIN = ["food", "goods", "metal", "oil"] as const;

function games() {
  const options = { playerNation: "AAA", realNowMs: 0, seed: 0, playable: ["AAA", "BBB"] };
  return { historic: createGame(world.map, options), fiction: createGame(world.map, { ...options, mode: "fiction" }) };
}

describe("partita fiction", () => {
  it("le giocabili hanno la stessa produzione di ogni risorsa, più la vocazione", () => {
    const { historic, fiction } = games();
    expect(fiction.mode).toBe("fiction");
    const real = ["AAA", "BBB"].map((n) => nationProductionPerDay(world.map, historic, n));
    const average = Object.fromEntries(RESOURCE_IDS.map((r) => [r, (real[0]![r] + real[1]![r]) / 2]));
    for (const [i, n] of (["AAA", "BBB"] as const).entries()) {
      const prod = nationProductionPerDay(world.map, fiction, n);
      const vocation = vocationOf(real[i]!, average as never);
      for (const r of ["money", "manpower"] as const) expect(prod[r]).toBeCloseTo(average[r]!, 3);
      for (const r of MAIN) {
        const providers = world.map.provinces.filter((p) => p.nation === n && provinceResource(p, fiction.provinces[p.id]) === r);
        // Una nazione con poche province non ha chi produce ogni risorsa: allora quella risorsa resta a zero.
        if (providers.length === 0) continue;
        expect(prod[r]).toBeCloseTo(average[r]! * (r === vocation ? 1 + FICTION.vocationBonus : 1), 3);
      }
    }
  });

  it("le scorte iniziali sono uguali per tutte le giocabili", () => {
    const { fiction } = games();
    for (const r of RESOURCE_IDS) expect(fiction.nations.AAA!.stock[r]).toBeCloseTo(fiction.nations.BBB!.stock[r], 6);
  });

  it("la storica resta com'era, e i pozzi seguono la risorsa data nella fiction", () => {
    const { historic, fiction } = games();
    expect(historic.mode).toBeUndefined();
    expect(Object.values(historic.provinces).some((ps) => ps.fiction)).toBe(false);
    for (const p of world.map.provinces) {
      const ps = fiction.provinces[p.id]!;
      expect(hasOilWells(p, ps)).toBe(provinceResource(p, ps) === "oil");
    }
  });

  it("la produzione data alla provincia resta quando cambia padrone (e rende meno, come ogni conquista)", () => {
    const { fiction } = games();
    const before = fiction.provinces.A2!.fiction;
    expect(before).toBeDefined();
    const taken = { ...fiction, provinces: { ...fiction.provinces, A2: { ...fiction.provinces.A2!, owner: "BBB" } } };
    const gain = nationProductionPerDay(world.map, taken, "BBB").money - nationProductionPerDay(world.map, fiction, "BBB").money;
    expect(gain).toBeCloseTo((before!.base.money ?? 0) * ECONOMY.nonCoreFactor, 3);
  });

  it("le giocabili partono con lo stesso esercito, anche con un numero diverso di città", () => {
    const { fiction } = games();
    const army = (n: string) =>
      Object.values(fiction.armies)
        .filter((a) => a.owner === n)
        .flatMap((a) => a.units.map((u) => u.type))
        .sort();
    expect(army("AAA")).toEqual(army("BBB"));
    expect(army("AAA")).toHaveLength(12);
  });

  it("i bot della fiction non hanno caratteri né simpatie storiche", () => {
    const { historic, fiction } = games();
    expect(rulesOf(historic, "GER")).not.toEqual(rulesOf(historic, "SWE"));
    expect(rulesOf(fiction, "GER")).toEqual(rulesOf(fiction, "SWE"));
    expect(opinionOf(historic, "GER", "ITA")).toBeGreaterThan(0);
    expect(opinionOf(fiction, "GER", "ITA")).toBe(0);
  });
});
