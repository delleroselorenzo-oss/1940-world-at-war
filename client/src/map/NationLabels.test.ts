import { describe, expect, it } from "vitest";
import { nationZones } from "./NationLabels.js";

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
    expect(zones[0]!.area).toBe(600);
    expect(zones[0]!.at).toEqual([20, 0]);
  });
});

describe("inclinazione dei nomi", () => {
  const chain = (dx: number, dy: number) =>
    Array.from({ length: 5 }, (_, i) => ({ id: `P${i}`, nation: "A", center: [i * dx, i * dy] as [number, number], areaKm2: 100, neighbors: [i - 1, i + 1].filter((k) => k >= 0 && k < 5).map((k) => ({ id: `P${k}` })) }));
  const flat = (p: [number, number]) => p;

  it("segue l'asse lungo della zona, fino a 35°", () => {
    expect(nationZones(chain(10, 3), {}, flat)[0]!.angle).toBeCloseTo(Math.atan2(3, 10));
    expect(nationZones(chain(10, -3), {}, flat)[0]!.angle).toBeCloseTo(-Math.atan2(3, 10));
    // Una zona in piedi (Cile): inclinata al massimo, non verticale.
    expect(nationZones(chain(1, 20), {}, flat)[0]!.angle).toBeCloseTo((35 * Math.PI) / 180);
  });

  it("lascia dritte le zone tonde", () => {
    const square = ["0,0", "10,0", "0,10", "10,10"].map((c, i, all) => ({ id: c, nation: "A", center: c.split(",").map(Number) as [number, number], areaKm2: 100, neighbors: all.filter((_, k) => k !== i).map((id) => ({ id })) }));
    expect(nationZones(square, {}, flat)[0]!.angle).toBe(0);
  });
});
