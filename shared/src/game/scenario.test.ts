import { describe, expect, it } from "vitest";
import { calendarDate } from "../data/leaders.js";
import type { MapData } from "../map/types.js";
import { atWar, relationOf } from "./diplomacy.js";
import { advance, createGame } from "./engine.js";
import type { Scenario } from "./scenario.js";
import { selectProvinces } from "./scenario.js";
import { cell, testWorld } from "./testMaps.js";

// Scenario di partenza della partita storica (6/12/2026): le condizioni vere di una data sopra la mappa.

const scenario: Scenario = {
  name: "Prova",
  date: "1939-06-01",
  // CCC è occupata da BBB, come la Boemia-Moravia dalla Germania.
  occupations: [{ by: "BBB", nations: ["CCC"], morale: 40 }],
  morale: [{ provinces: ["A2"], morale: 55 }],
  relations: [{ a: "AAA", b: "BBB", war: true }],
  buildings: [{ provinces: ["A2"], levels: { fortifications: 3 } }],
  armies: [
    { nation: "AAA", at: "A1", units: { infantry: 3, artillery: 1 } },
    { nation: "AAA", at: "A2", units: { infantry: 2 } },
  ],
  stocks: { AAA: { oil: 1234 } },
};

function world(withScenario = true) {
  const w = testWorld({ neutralBetween: true });
  const map: MapData = withScenario ? { ...w.map, scenario } : w.map;
  return { ...w, map };
}

const options = { playerNation: "AAA", realNowMs: 0, seed: 0 };

describe("scenario di partenza", () => {
  it("le terre occupate le tiene l'occupante, ma restano della nazione d'origine", () => {
    const { map } = world();
    const s = createGame(map, options);
    expect(s.provinces.A3).toEqual({ owner: "BBB", morale: 40 });
    expect(map.provinces.find((p) => p.id === "A3")!.nation).toBe("CCC");
    expect(s.provinces.A2!.morale).toBe(55);
  });

  it("calendario, rapporti, edifici, scorte", () => {
    const s = createGame(world().map, options);
    expect(s.startDate).toBe("1939-06-01");
    expect(calendarDate(1440 * 30, s.startDate)).toBe("1939-07-01");
    expect(atWar(s, "AAA", "BBB")).toBe(true);
    expect(relationOf(s, "AAA", "CCC").war).toBe(false);
    expect(s.buildings.A2?.fortifications).toBe(3);
    expect(s.nations.AAA!.stock.oil).toBe(1234);
  });

  it("le armate dello scenario sostituiscono quelle di regola, solo per le nazioni che ne hanno", () => {
    const plain = createGame(world(false).map, options);
    const s = createGame(world().map, options);
    const of = (st: typeof s, n: string) => Object.values(st.armies).filter((a) => a.owner === n);
    expect(of(s, "AAA").map((a) => a.units.length).sort()).toEqual([2, 4]);
    expect(of(s, "AAA").reduce((n, a) => n + a.units.filter((u) => u.type === "infantry").length, 0)).toBe(5);
    expect(of(s, "BBB").length).toBe(of(plain, "BBB").length);
  });

  it("la partita fiction e le mappe senza scenario non lo usano", () => {
    const fiction = createGame(world().map, { ...options, mode: "fiction" });
    expect(fiction.startDate).toBeUndefined();
    expect(fiction.provinces.A3!.owner).toBe("CCC");
    expect(createGame(world(false).map, options).startDate).toBeUndefined();
  });

  it("si scelgono le province per nome, per nazione o con un'area", () => {
    const { map } = world();
    expect(selectProvinces(map, { provinces: ["B1"] }).map((p) => p.id)).toEqual(["B1"]);
    const [x0, y0] = cell(4, 0);
    const [x1, y1] = cell(13, 4);
    const area: [number, number][] = [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];
    expect(selectProvinces(map, { area }).map((p) => p.id).sort()).toEqual(["A2", "A3"]);
    expect(selectProvinces(map, { area, nations: ["AAA"] }).map((p) => p.id)).toEqual(["A2"]);
    expect(() => selectProvinces(map, { provinces: ["Atlantide"] })).toThrow(/Atlantide/);
  });

  it("la partita va avanti con le terre occupate", () => {
    const w = world();
    const s = advance(createGame(w.map, options), w, 1440 * 2);
    expect(s.provinces.A3!.owner).toBe("BBB");
  });
});
