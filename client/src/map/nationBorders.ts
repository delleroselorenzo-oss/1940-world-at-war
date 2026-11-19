import type { LngLat } from "@waw/shared";

// Confini tra province e tra stati, dai tratti di confine di `borders.json` (generato da `npm run map:build`): ogni tratto
// separa esattamente due cose ed è lo stesso per le due province che lo condividono, quindi i confini non hanno buchi.
// I confini tra province sono sottili; quelli tra stati spessi, e cambiano a ogni conquista.

/** Tratto di confine come sta in `borders.json`: `b` è "" per il mare e "*" per la terra straniera fuori dal gioco. */
export interface RawBorder {
  a: string;
  b: string;
  points: LngLat[];
}

/** Tratto di confine proiettato: punti piatti [x0, y0, x1, y1, …] in km. */
export interface BorderEdge {
  province: string;
  /** L'altra provincia, oppure null per il mare e la terra straniera. */
  neighbor: string | null;
  /** Confina con terra fuori dal gioco (sempre un confine di stato). */
  foreign: boolean;
  coords: number[];
}

export function projectBorders(raw: readonly RawBorder[], project: (p: LngLat) => [number, number]): BorderEdge[] {
  return raw.map((r) => ({
    province: r.a,
    neighbor: r.b && r.b !== "*" ? r.b : null,
    foreign: r.b === "*",
    coords: r.points.flatMap((p) => project(p)),
  }));
}

/** È un confine di stato con questi proprietari? (Le coste no.) */
export function isNationBorder(e: BorderEdge, ownerOf: (id: string) => string | undefined): boolean {
  if (e.foreign) return true;
  return e.neighbor !== null && ownerOf(e.province) !== ownerOf(e.neighbor);
}
