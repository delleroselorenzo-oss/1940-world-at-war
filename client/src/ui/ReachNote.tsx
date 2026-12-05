import { atWar, shootersOf, squadronPosition, squadronRangeKm, flatKm, type GameState, type LngLat, type NationId } from "@waw/shared";
import type { LoadedMap } from "../map/loadMap.js";

// Gittate leggibili (5/12/2026): nel pannello di un'armata o di una flotta nemica, chi dei tuoi la può colpire adesso
// (artiglieria, navi) o, se è fuori tiro, quante tue squadriglie la raggiungono col loro raggio d'azione.

const plural = (n: number, one: string, many: string) => (n === 1 ? `1 ${one}` : `${n} ${many}`);

export function ReachNote({ map, game, owner, at, target, now }: { map: LoadedMap; game: GameState; owner: NationId; at: LngLat; target: "army" | "fleet"; now: number }) {
  const me = game.playerNation;
  if (owner === me || !atWar(game, me, owner)) return null;
  const { armies, fleets } = shootersOf(game, me, at, target, now);
  const planes = Object.values(game.squadrons).filter(
    (sq) => sq.owner === me && sq.aircraft.length > 0 && flatKm(squadronPosition(game, sq, map.data, now), at) <= squadronRangeKm(sq) / 2,
  ).length;
  const air = planes > 0 ? `la raggiungono ${plural(planes, "tua squadriglia", "tue squadriglie")}` : "nessuna tua squadriglia la raggiunge";
  if (armies.length === 0 && fleets.length === 0)
    return <p className="reach-note out">Fuori tiro della tua artiglieria e delle tue navi · {air}</p>;
  const who = [
    ...(armies.length ? [plural(armies.length, "tua armata con artiglieria", "tue armate con artiglieria")] : []),
    ...(fleets.length ? [plural(fleets.length, "tua flotta", "tue flotte")] : []),
  ];
  return <p className="reach-note in">A tiro di {who.join(" e ")}{planes > 0 ? ` · ${air}` : ""}</p>;
}
