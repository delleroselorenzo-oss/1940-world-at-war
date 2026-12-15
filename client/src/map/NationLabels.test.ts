import { describe, expect, it } from "vitest";
import { fitLabel, nationZones } from "./NationLabels.js";

const prov = (id: string, nation: string, x: number, neighbors: string[], areaKm2 = 100) => ({ id, nation, center: [x, 0] as [number, number], areaKm2, neighbors: neighbors.map((n) => ({ id: n })) });
const flat = (p: [number, number]) => p;

describe("nationZones", () => {
  // Madrepatria A1-A2, colonia A3 staccata (oltre B1), e B1 in mezzo.
  const provinces = [prov("A1", "A", 0, ["A2"]), prov("A2", "A", 10, ["A1", "B1"]), prov("B1", "B", 20, ["A2", "A3"]), prov("A3", "A", 30, ["B1"], 300)];

  it("divide il territorio di una nazione nei pezzi collegati", () => {
    const zones = nationZones(provinces, {}, flat);
    expect(zones.map((z) => [z.owner, z.area])).toEqual([["A", 200], ["B", 100], ["A", 300]]);
    expect(zones[2]!.key).toBe("A|A3");
  });

  it("segue i padroni attuali: una conquista unisce le zone", () => {
    const zones = nationZones(provinces, { B1: "A" }, flat);
    expect(zones).toHaveLength(1);
    expect(zones[0]!.members).toHaveLength(4);
    expect(zones[0]!.center).toEqual([20, 0]);
  });
});

describe("fitLabel", () => {
  // Corpo e lati in km; nome largo 6 volte il corpo, alto 1.
  const corners = (fit: { at: [number, number]; angle: number; sizeKm: number }) => {
    const [ux, uy] = [Math.cos(fit.angle), Math.sin(fit.angle)];
    const [hw, hh] = [3 * fit.sizeKm, fit.sizeKm / 2];
    return [[-hw, -hh], [hw, -hh], [-hw, hh], [hw, hh]].map(([t, v]) => [fit.at[0] + ux * t! - uy * v!, fit.at[1] + uy * t! + ux * v!]);
  };

  it("in una zona larga e bassa il nome resta dritto, dentro i confini", () => {
    const inside = (x: number, y: number) => Math.abs(x) <= 1000 && Math.abs(y) <= 150;
    const fit = fitLabel(inside, { area: 2000 * 300, center: [0, 0] }, 6, 1);
    expect(fit.angle).toBe(0);
    expect(fit.sizeKm).toBeGreaterThan(50);
    for (const [x, y] of corners(fit)) expect(inside(x!, y!)).toBe(true);
  });

  it("in una striscia in diagonale il nome si inclina lungo la striscia, dalla parte giusta", () => {
    // Striscia che scende verso destra (y verso il basso, come sullo schermo): angolo positivo.
    const inside = (x: number, y: number) => Math.abs(x) <= 1500 && Math.abs(y - x * 0.6) <= 120;
    const fit = fitLabel(inside, { area: 3000 * 240, center: [0, 0] }, 6, 1);
    expect(fit.angle).toBeGreaterThan(0.3);
    for (const [x, y] of corners(fit)) expect(inside(x!, y!)).toBe(true);
    const up = fitLabel((x, y) => inside(x, -y), { area: 3000 * 240, center: [0, 0] }, 6, 1);
    expect(up.angle).toBeLessThan(-0.3);
  });
});
