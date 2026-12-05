import { describe, expect, it } from "vitest";
import type { LngLat } from "../map/types.js";
import { cellAt, flatKm } from "./grid.js";
import { findSeaRoute } from "./sea.js";
import { buildSeaNetwork, findSeaNetworkRoute } from "./seaNetwork.js";
import type { NavData } from "./types.js";

// Mare di prova (celle da 0,1°): costa P1 a ovest (colonne 0-1), costa P2 a est (colonne 38-39), un'isola senza provincia
// in mezzo (colonne 18-21, righe 6-13) e un muro di terra sulla colonna 30 con un varco (righe 9-10) che è lo stretto "s".
const W = 40;
const H = 20;
const STEP = 0.1;
const at = (col: number, row: number): LngLat => [(col + 0.5) * STEP, (H - row - 0.5) * STEP];

function seaWorld(): NavData {
  const province = new Uint16Array(W * H);
  const zone = new Uint8Array(W * H);
  const strait = new Uint8Array(W * H);
  for (let r = 0; r < H; r++)
    for (let c = 0; c < W; c++) {
      const i = r * W + c;
      if (c <= 1) province[i] = 1;
      else if (c >= 38) province[i] = 2;
      else if (c >= 18 && c <= 21 && r >= 6 && r <= 13) continue; // isola
      else if (c === 30 && (r < 9 || r > 10)) continue; // muro
      else {
        zone[i] = 1;
        if (c === 30) strait[i] = 1;
      }
    }
  return {
    mapId: "sea-test",
    provinceIds: ["P1", "P2"],
    grid: { bbox: [0, 0, W * STEP, H * STEP], step: STEP, width: W, height: H, province, blocked: new Uint8Array(W * H) },
    roads: { nodes: new Float64Array(), nodeCell: new Int32Array(), edgeA: new Int32Array(), edgeB: new Int32Array(), edgeKind: new Uint8Array(), edgeBridge: new Int32Array() },
    bridges: [],
    rivers: [],
    sea: {
      zone,
      strait,
      zones: [{ id: "z", name: "Mare", label: at(10, 3) }],
      straits: [{ id: "s", name: "Stretto", at: at(30, 9), provinces: ["P2"] }],
      harbor: Int32Array.from([10 * W + 2, 10 * W + 37]),
      borders: [],
    },
  } as NavData;
}

/** Ogni tratto della rotta resta in mare (si controllano punti fitti; gli estremi possono stare in porto). */
function staysAtSea(nav: NavData, points: LngLat[]): boolean {
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1]!;
    const b = points[i]!;
    const n = Math.ceil(flatKm(a, b) / 1);
    for (let k = 1; k < n; k++) {
      const cell = cellAt(nav, [a[0] + ((b[0] - a[0]) * k) / n, a[1] + ((b[1] - a[1]) * k) / n]);
      if (!nav.sea!.zone[cell]) return false;
    }
  }
  return true;
}

function withNetwork(): NavData {
  const nav = seaWorld();
  nav.sea!.network = buildSeaNetwork(nav, { spacingKm: 30, coastKm: 5, maxEdgeKm: 200 }).network;
  return nav;
}

describe("rete del mare", () => {
  it("ha i punti degli approdi, dello stretto e al largo, ed è tutta collegata", () => {
    const { network, log } = buildSeaNetwork(seaWorld(), { spacingKm: 30, coastKm: 5, maxEdgeKm: 200 });
    const kinds = new Set(network.nodes.map((n) => n.kind));
    expect([...kinds].sort()).toEqual(["harbor", "open", "strait"]);
    expect(network.nodes.filter((n) => n.kind === "harbor").map((n) => n.refs)).toEqual([["P1"], ["P2"]]);
    expect(log.some((l) => l.includes("non collegabili"))).toBe(false);
  });

  it("le rotte restano in mare e chi attraversa lo stretto ha un estremo nello stretto", () => {
    const nav = withNetwork();
    const net = nav.sea!.network!;
    for (const e of net.edges) {
      expect(staysAtSea(nav, e.points)).toBe(true);
      if (e.strait !== undefined) expect([net.nodes[e.a]!.kind, net.nodes[e.b]!.kind]).toContain("strait");
    }
  });

  it("da un approdo all'altro gira intorno all'isola e passa dallo stretto; chiuso lo stretto non si passa", () => {
    const nav = withNetwork();
    const route = findSeaRoute(nav, at(2, 10), at(37, 10))!;
    expect(route).not.toBeNull();
    expect(staysAtSea(nav, route.points)).toBe(true);
    expect(route.points.some((p) => flatKm(p, at(30, 9)) < 15)).toBe(true);
    expect(route.km).toBeGreaterThan(flatKm(at(2, 10), at(37, 10)));
    expect(route.km).toBeLessThan(flatKm(at(2, 10), at(37, 10)) * 1.4);
    expect(findSeaRoute(nav, at(2, 10), at(37, 10), { closedStraits: new Set([0]) })).toBeNull();
  });

  it("si parte da metà di una rotta e si arriva nel punto della rete più vicino alla meta", () => {
    const nav = withNetwork();
    const net = nav.sea!.network!;
    const e = net.edges.find((x) => flatKm(net.nodes[x.a]!.at, net.nodes[x.b]!.at) > 20)!;
    const mid: LngLat = [(e.points[0]![0] + e.points[1]![0]) / 2, (e.points[0]![1] + e.points[1]![1]) / 2];
    const route = findSeaNetworkRoute(net, mid, at(37, 10))!;
    expect(flatKm(route.points[0]!, mid)).toBeLessThan(0.01);
    // Una meta toccata in mare aperto lontano dalle rotte: si arriva sulla rete, non fuori.
    const far = findSeaNetworkRoute(net, at(2, 10), at(25, 2))!;
    const last = far.points[far.points.length - 1]!;
    expect(net.edges.some((x) => x.points.some((p, i) => i > 0 && distToSegment(last, x.points[i - 1]!, p) < 0.01))).toBe(true);
  });
});

function distToSegment(p: LngLat, a: LngLat, b: LngLat): number {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const len2 = dx * dx + dy * dy;
  const u = len2 > 0 ? Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / len2)) : 0;
  return flatKm(p, [a[0] + dx * u, a[1] + dy * u]);
}
