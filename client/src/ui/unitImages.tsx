import type { DoctrineId } from "@waw/shared";

// Foto delle unità per dottrina (ritagliate 16:9, 640×360). Il nome del file è l'id dell'unità, dell'aereo o della nave;
// in models/ le foto dei modelli storici per livello (`<id>-<livello>.jpg`, `UNIT_MODELS` in shared/src/data/unitModels.ts,
// fonti in models/fonti.md). Senza la foto del modello resta quella generica della dottrina.

const files = import.meta.glob<string>(["../assets/units/*/*.jpg", "../assets/units/*/models/*.jpg"], { eager: true, import: "default" });

const IMAGES: Record<string, string> = Object.fromEntries(
  Object.entries(files).map(([path, url]) => [path.slice("../assets/units/".length, -".jpg".length), url]),
);

export function unitImageUrl(doctrine: DoctrineId, unit: string, level?: number): string | undefined {
  const model = (l: number) => IMAGES[`${doctrine}/models/${unit}-${l}`];
  if (level && model(level)) return model(level);
  if (IMAGES[`${doctrine}/${unit}`]) return IMAGES[`${doctrine}/${unit}`];
  // Manca la foto di quel livello: quella del livello più vicino (prima sotto, poi sopra).
  const from = level ?? 1;
  for (let d = 0; d < 5; d++) {
    const url = model(from - d) ?? model(from + d);
    if (url) return url;
  }
  return undefined;
}

/** Livello più alto tra gli elementi del tipo dato (unità, aerei o navi di una formazione). */
export function topLevel(items: readonly { type: string; level?: number }[], type: string): number {
  return Math.max(1, ...items.filter((x) => x.type === type).map((x) => x.level ?? 1));
}

/** Miniatura quadrata della riga; vuota se manca la foto. */
export function UnitThumb({ src }: { src: string | undefined }) {
  return <span className="unit-thumb" aria-hidden>{src && <img src={src} alt="" />}</span>;
}
