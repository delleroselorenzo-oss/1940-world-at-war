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
