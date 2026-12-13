import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { calendarDate } from "../data/leaders.js";
import type { MapData } from "../map/types.js";
import { SHIP_TYPES } from "../data/naval.js";
import { activeNations, atWar, relationOf } from "./diplomacy.js";
import { fleetIdle, nationUpkeepPerDay } from "./economy.js";
import { advance, createGame } from "./engine.js";
import type { Scenario } from "./scenario.js";
import { oilPerMtStock, scaledCount, selectProvinces } from "./scenario.js";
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

describe("nazioni che partecipano", () => {
  const read = (path: string) => JSON.parse(readFileSync(new URL(`../../../data/maps/${path}`, import.meta.url), "utf8"));
  const absent = (map: MapData, mode: "historic" | "fiction") => {
    const active = activeNations(createGame(map, { ...options, playerNation: "ITA", mode }));
    return map.nations.map((n) => n.id).filter((id) => !active.has(id)).sort();
  };

  it("chi non ha più territorio né forze non partecipa, e torna se riprende una provincia", () => {
    const s = createGame(world().map, options);
    expect(activeNations(s).has("CCC")).toBe(false);
    s.provinces.A3 = { ...s.provinces.A3!, owner: "CCC" };
    expect(activeNations(s).has("CCC")).toBe(true);
  });

  it("chi ha perso le province ma ha ancora un'armata partecipa", () => {
    const s = createGame(world().map, options);
    const army = Object.values(s.armies)[0]!;
    s.armies.x = { ...army, id: "x", owner: "CCC" };
    expect(activeNations(s).has("CCC")).toBe(true);
  });

  it("Europa 1933: partecipano tutte le nazioni della mappa", () => {
    expect(absent(read("europe-1933/map.json"), "fiction")).toEqual([]);
  });

  // La mappa del mondo si genera sul computer (fuori da git).
  it.skipIf(!existsSync(new URL("../../../data/maps/world-1939/map.json", import.meta.url)))(
    "Mondo 1939: mancano solo gli stati già occupati il 1° giugno",
    () => {
      const map = { ...read("world-1939/map.json"), scenario: read("world-1939/scenario.json") };
      expect(absent(map, "historic")).toEqual(["ALB", "CZE", "ETH"]);
    },
  );
});

describe("scenario di partenza", () => {
  it("le terre occupate le tiene l'occupante, ma restano della nazione d'origine", () => {
    const { map } = world();
    const s = createGame(map, options);
    expect(s.provinces.A3).toEqual({ owner: "BBB", morale: 40 });
    expect(map.provinces.find((p) => p.id === "A3")!.nation).toBe("CCC");
    expect(s.provinces.A2!.morale).toBe(55);
    // CCC non tiene più niente: niente armate.
    expect(Object.values(s.armies).some((a) => a.owner === "CCC")).toBe(false);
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

  it("flotte e squadriglie con i mezzi veri, ridotti dalla scala", () => {
    const w = world();
    const map: MapData = {
      ...w.map,
      scenario: {
        ...scenario,
        scale: { ships: { destroyer: 4 }, aircraft: 40 },
        fleets: [{ nation: "AAA", at: "A1", ships: { battleship: 2, destroyer: 9 } }],
        squadrons: [{ nation: "AAA", at: "A2", aircraft: { fighter: 120, recon: 10 } }],
      },
    };
    const s = createGame(map, { ...options, nav: w.nav });
    const fleets = Object.values(s.fleets).filter((f) => f.owner === "AAA");
    expect(fleets).toHaveLength(1);
    expect(fleets[0]!.port).toBe("A1");
    expect(fleets[0]!.ships.map((x) => x.type).sort()).toEqual(["battleship", "battleship", "destroyer", "destroyer"]);
    const sq = Object.values(s.squadrons).filter((q) => q.owner === "AAA");
    expect(sq[0]!.base).toBe("A2");
    expect(sq[0]!.aircraft.map((a) => a.type).sort()).toEqual(["fighter", "fighter", "fighter", "recon"]);
    // La base riceve l'aeroporto.
    expect(s.buildings.A2?.airfield).toBe(1);
    expect(scaledCount(0, 4)).toBe(0);
    expect(scaledCount(1, 4)).toBe(1);
    expect(scaledCount(10, 4)).toBe(3);
  });

  it("niente truppe in casa d'altri senza un accordo", () => {
    const w = world();
    const bad: MapData = { ...w.map, scenario: { ...scenario, armies: [{ nation: "AAA", at: "B1", units: { infantry: 1 } }] } };
    expect(() => createGame(bad, options)).toThrow(/senza alleanza/);
    const ok: MapData = { ...w.map, scenario: { ...scenario, relations: [{ a: "AAA", b: "BBB", alliance: true }], armies: [{ nation: "AAA", at: "B1", units: { infantry: 1 } }] } };
    expect(Object.values(createGame(ok, options).armies).some((a) => a.owner === "AAA")).toBe(true);
  });

  it("le nazioni senza armate nello scenario hanno un presidio che possono pagare", () => {
    const w = world();
    const map: MapData = { ...w.map, scenario: { ...scenario, garrisons: { moneyShare: 0.3, max: 6 } } };
    const s = createGame(map, options);
    const bbb = Object.values(s.armies).filter((a) => a.owner === "BBB");
    expect(bbb).toHaveLength(1);
    expect(bbb[0]!.position).toEqual(w.map.provinces.find((p) => p.id === "B1")!.center);
    expect(bbb[0]!.units.length).toBeGreaterThanOrEqual(1);
    expect(bbb[0]!.units.length).toBeLessThanOrEqual(6);
  });

  it("divisioni più piccole e riserve di petrolio in milioni di tonnellate", () => {
    const w = world();
    const map: MapData = { ...w.map, scenario: { ...scenario, armyScale: { AAA: 0.5 }, oilReserveMt: { BBB: 2 } } };
    const s = createGame(map, options);
    const inf = Object.values(s.armies).filter((a) => a.owner === "AAA").flatMap((a) => a.units).filter((u) => u.type === "infantry").length;
    expect(inf).toBe(3); // 3 → 2 e 2 → 1
    expect(s.nations.BBB!.stock.oil).toBe(2 * oilPerMtStock());
  });

  it("le navi in porto costano metà denaro e un quarto del petrolio, in mare tutto", () => {
    const w = world();
    const map: MapData = { ...w.map, scenario: { ...scenario, fleets: [{ nation: "AAA", at: "A1", ships: { battleship: 1 } }] } };
    const s = createGame(map, { ...options, nav: w.nav });
    const fleet = Object.values(s.fleets).find((f) => f.owner === "AAA")!;
    const full = SHIP_TYPES.battleship.upkeepPerDay;
    expect(fleetIdle(fleet)).toBe(true);
    const docked = nationUpkeepPerDay(s, "AAA");
    fleet.voyage = { points: [fleet.position, fleet.position], times: [0, 60] };
    fleet.port = null;
    const atSea = nationUpkeepPerDay(s, "AAA");
    expect(atSea.oil - docked.oil).toBeCloseTo(full.oil! * 0.75);
    expect(atSea.money - docked.money).toBeCloseTo(full.money! * 0.5);
    expect(atSea.metal - docked.metal).toBeCloseTo(0);
  });
});
