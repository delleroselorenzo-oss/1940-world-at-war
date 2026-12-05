// Terra sparsa fuori dalle province (5/12/2026): isolette e frange di costa dei confini amministrativi di Natural Earth che
// non stanno dentro nessuna provincia (le province vengono dai confini storici, più semplici). Si vedevano come macchie
// chiare in mare (arcipelaghi di Stoccolma e di Turku) e come un alone lungo le coste. Diventano mare, sia nel disegno
// (build-relief.ts) sia per le navi (lib/sea.ts).
//
// Resta terra fuori gioco un pezzo grande che arriva lontano dalle province (più di `maxKm` e almeno `minKm2`: l'Africa, il
// Medio Oriente, la terra oltre il bordo est della mappa, Cipro) o che non tocca l'acqua (Andorra, buchi tra province).

/** Un pezzo di terra fuori dalle province che non va mai oltre questa distanza da una provincia diventa mare. */
export const STRAY_LAND_KM = 80;
/**
 * Anche un pezzo più piccolo di così diventa mare, dovunque sia (5/12/2026: Fær Øer, Malta, Pantelleria, isolette
 * dell'Egeo non servono al gioco e disturbavano l'occhio). Resta Cipro.
 */
export const STRAY_LAND_MIN_KM2 = 3000;

/** Codici della griglia: 1 = provincia, 2 = terra fuori dalle province, 0 = mare. */
export const PROVINCE = 1;
export const STRAY = 2;

/**
 * Toglie (mette a 0) i pezzi di terra fuori dalle province che stanno tutti entro `maxKm` da una provincia.
 * `codes` è una griglia `width`×`height` in gradi, riga 0 a nord (`north` è la latitudine del bordo nord, `step` il passo).
 * Restituisce quante celle sono diventate mare.
 */
export function dropStrayLand(
  codes: Uint8Array,
  width: number,
  height: number,
  north: number,
  step: number,
  maxKm: number,
  onDrop?: (cells: Int32Array) => void,
  minKm2 = STRAY_LAND_MIN_KM2,
): number {
  const n = width * height;
  const dy = step * 111;
  const dxAt = (row: number) => step * 111 * Math.cos(((north - (row + 0.5) * step) * Math.PI) / 180);

  // Distanza (km) dalla provincia più vicina: trasformata a smusso in due passate (8 vicini).
  const dist = new Float32Array(n).fill(Infinity);
  for (let i = 0; i < n; i++) if (codes[i] === PROVINCE) dist[i] = 0;
  const relax = (i: number, j: number, d: number) => {
    const v = dist[j]! + d;
    if (v < dist[i]!) dist[i] = v;
  };
  for (let r = 0; r < height; r++) {
    const dx = dxAt(r);
    const dd = Math.hypot(dx, dy);
    for (let c = 0; c < width; c++) {
      const i = r * width + c;
      if (c > 0) relax(i, i - 1, dx);
      if (r > 0) {
        relax(i, i - width, dy);
        if (c > 0) relax(i, i - width - 1, dd);
        if (c < width - 1) relax(i, i - width + 1, dd);
      }
    }
  }
  for (let r = height - 1; r >= 0; r--) {
    const dx = dxAt(r);
    const dd = Math.hypot(dx, dy);
    for (let c = width - 1; c >= 0; c--) {
      const i = r * width + c;
      if (c < width - 1) relax(i, i + 1, dx);
      if (r < height - 1) {
        relax(i, i + width, dy);
        if (c < width - 1) relax(i, i + width + 1, dd);
        if (c > 0) relax(i, i + width - 1, dd);
      }
    }
  }

  // Pezzi di terra fuori dalle province (8 vicini): via quelli che non vanno mai oltre `maxKm`.
  const seen = new Uint8Array(n);
  const queue = new Int32Array(n);
  let removed = 0;
  for (let start = 0; start < n; start++) {
    if (codes[start] !== STRAY || seen[start]) continue;
    let head = 0;
    let tail = 0;
    queue[tail++] = start;
    seen[start] = 1;
    let far = 0;
    let km2 = 0;
    // Un pezzo che tocca il bordo della griglia continua fuori: si tiene. Uno che non tocca l'acqua (Andorra, buchi tra
    // province all'interno) anche: è terra, non un'isola né una frangia di costa.
    let edge = false;
    let wet = false;
    while (head < tail) {
      const i = queue[head++]!;
      far = Math.max(far, dist[i]!);
      const r = Math.floor(i / width);
      km2 += dxAt(r) * dy;
      const c = i % width;
      if (r === 0 || c === 0 || r === height - 1 || c === width - 1) edge = true;
      for (let rr = r - 1; rr <= r + 1; rr++)
        for (let cc = c - 1; cc <= c + 1; cc++) {
          if (rr < 0 || cc < 0 || rr >= height || cc >= width) continue;
          const j = rr * width + cc;
          if (codes[j] === 0) wet = true;
          if (seen[j] || codes[j] !== STRAY) continue;
          seen[j] = 1;
          queue[tail++] = j;
        }
    }
    if (edge || !wet || (far > maxKm && km2 >= minKm2)) continue;
    for (let k = 0; k < tail; k++) codes[queue[k]!] = 0;
    onDrop?.(queue.slice(0, tail));
    removed += tail;
  }
  return removed;
}
