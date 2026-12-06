import { describe, expect, it } from "vitest";
import { lerpLngLat, lngDelta, wrapDeg } from "../geo.js";
import type { LngLat } from "../map/types.js";
import { cellAt, colDelta, flatKm, neighborCell, segmentClear } from "./grid.js";
import { findSeaRoute } from "./sea.js";
import type { NavData } from "./types.js";

// Mappa che si srotola (6/12/2026, docs/mappa-mondo.md): la griglia copre 360° e la colonna 0 confina con l'ultima.
// Mondo di prova a celle di 5°: tutto mare tranne un muro di terra sul meridiano 0 (colonne 36-37), così da -170° a
// 170° si passa solo dal bordo della mappa.
const STEP = 5;
const W = 72;
const H = 8;

function wrapWorld(wrap = true): NavData {
  const province = new Uint16Array(W * H);
  const zone = new Uint8Array(W * H);
  for (let r = 0; r < H; r++)
    for (let c = 0; c < W; c++) {
      const i = r * W + c;
      if (c === 36 || c === 37) province[i] = 1;
      else zone[i] = 1;
    }
  return {
    mapId: "wrap-test",
    provinceIds: ["P1"],
    grid: { bbox: [-180, -20, 180, 20], step: STEP, width: W, height: H, province, blocked: new Uint8Array(W * H), wrap },
    roads: { nodes: new Float64Array(), nodeCell: new Int32Array(), edgeA: new Int32Array(), edgeB: new Int32Array(), edgeKind: new Uint8Array(), edgeBridge: new Int32Array() },
    bridges: [],
    rivers: [],
    sea: { zone, strait: new Uint8Array(W * H), zones: [{ id: "z", name: "Oceano", label: [0, 0] }], straits: [], harbor: new Int32Array(), borders: [] },
  } as NavData;
}

describe("longitudini intorno al mondo", () => {
  it("prende la via più corta e resta in [-180, 180]", () => {
    expect(wrapDeg(190)).toBe(-170);
    expect(wrapDeg(-200)).toBe(160);
    expect(wrapDeg(45)).toBe(45);
    expect(lngDelta([179, 0], [-179, 0])).toBeCloseTo(2);
    expect(lngDelta([-179, 0], [179, 0])).toBeCloseTo(-2);
    const mid = lerpLngLat([179, 10], [-179, 20], 0.75);
    expect(mid[0]).toBeCloseTo(-179.5);
    expect(mid[1]).toBeCloseTo(17.5);
    expect(flatKm([179.5, 0], [-179.5, 0])).toBeCloseTo(111.32, 1);
  });

  it("sulla mappa europea (senza bordo da passare) i conti restano quelli di prima", () => {
    const a: LngLat = [12.3, 45.1];
    const b: LngLat = [14.9, 41.8];
    expect(lerpLngLat(a, b, 0.3)).toEqual([a[0] + (b[0] - a[0]) * 0.3, a[1] + (b[1] - a[1]) * 0.3]);
  });
});

describe("griglia che si srotola", () => {
  it("la colonna 0 confina con l'ultima", () => {
    const nav = wrapWorld();
    expect(cellAt(nav, [-180 + STEP / 2, 0])).toBe(cellAt(nav, [180 + STEP / 2, 0]));
    expect(neighborCell(nav, W - 1, 3, 1, 0)).toBe(3 * W);
    expect(neighborCell(nav, 0, 3, -1, 1)).toBe(4 * W + W - 1);
    expect(colDelta(nav, 3 * W + W - 1, 3 * W)).toBe(1);
    expect(neighborCell(wrapWorld(false), W - 1, 3, 1, 0)).toBe(-1);
  });

  it("una linea dritta passa il bordo", () => {
    const nav = wrapWorld();
    const sea = (cell: number) => nav.sea!.zone[cell] === 1;
    expect(segmentClear(nav, [172, 2], [-172, -2], sea)).toBe(true);
    expect(segmentClear(nav, [-10, 2], [10, 2], sea)).toBe(false);
  });

  it("le navi passano dal bordo della mappa, non dall'altra parte del mondo", () => {
    const nav = wrapWorld();
    const route = findSeaRoute(nav, [170, 2], [-170, 2])!;
    expect(route).not.toBeNull();
    expect(route.km).toBeLessThan(25 * 111);
    expect(route.points.every((p) => Math.abs(p[0]) >= 165)).toBe(true);
    // Senza bordo da passare il muro chiude la strada.
    expect(findSeaRoute(wrapWorld(false), [170, 2], [-170, 2])).toBeNull();
  });
});
