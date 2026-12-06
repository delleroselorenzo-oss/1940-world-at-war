import { useMemo, useState } from "react";
import { defaultPlayable, FICTION, isCity, totalVictoryPoints, VICTORY, type NationId } from "@waw/shared";
import type { LoadedMap } from "../map/loadMap.js";

// Nuova partita: chi la crea sceglie la soglia di vittoria (percentuale dei punti vittoria della mappa, 10 per città) e
// le nazioni giocabili (di partenza quelle con 5 città; le altre ai bot), poi la propria nazione tra le giocabili.
// Con il server queste scelte passeranno alla lobby.

type GameMode = "historic" | "fiction";

interface NationPickerProps {
  map: LoadedMap;
  /** Mappe tra cui scegliere (6/12/2026: Europa 1933 e Mondo 1939); cambiandola si carica l'altra. */
  maps: { id: string; label: string }[];
  onChangeMap(mapId: string): void;
  onPick(nation: NationId, options: { victoryPercent: number; playable: NationId[]; mode: GameMode }): void;
}

export function NationPicker({ map, maps, onChangeMap, onPick }: NationPickerProps) {
  // Le nazioni con più città in alto.
  const nations = useMemo(() => {
    const provinces = map.data.provinces;
    return map.data.nations
      .map((n) => {
        const own = provinces.filter((p) => p.nation === n.id);
        return { ...n, provinces: own.length, cities: own.filter(isCity).length };
      })
      .sort((a, b) => b.cities - a.cities || b.provinces - a.provinces || a.name.localeCompare(b.name));
  }, [map]);
  const total = useMemo(() => totalVictoryPoints(map.data), [map]);
  const [percent, setPercent] = useState<number>(VICTORY.defaultPercent);
  const [playable, setPlayable] = useState<Set<NationId>>(() => new Set(defaultPlayable(map.data)));
  const [mine, setMine] = useState<NationId | null>(null);
  const [mode, setMode] = useState<GameMode>("historic");
  const target = Math.ceil((total * percent) / 100);
  const toggle = (id: NationId) => {
    const next = new Set(playable);
    if (next.has(id)) {
      next.delete(id);
      if (mine === id) setMine(null);
    } else next.add(id);
    setPlayable(next);
  };

  return (
    <div className="picker-backdrop">
      <section className="picker" aria-labelledby="picker-title">
        <h2 id="picker-title">Nuova partita</h2>
        <p className="muted">{map.data.scenario?.name ?? "Europa, giugno 1933"}. Le nazioni non giocabili restano ferme finché non arriveranno i bot.</p>

        {maps.length > 1 && (
          <div className="picker-setting">
            <strong>Mappa</strong>
            <div className="tabs" role="radiogroup" aria-label="Mappa">
              {maps.map((m) => (
                <button
                  key={m.id}
                  role="radio"
                  aria-checked={m.id === map.data.id}
                  className={m.id === map.data.id ? "active" : ""}
                  onClick={() => m.id !== map.data.id && onChangeMap(m.id)}
                >
                  {m.label}
                </button>
              ))}
            </div>
            <p className="muted small">
              {map.data.scenario
                ? "Tutto il mondo con le colonie, dal 1° giugno 1939: confini, terre occupate, eserciti e flotte di quel giorno."
                : "L'Europa del giugno 1933, con le città ritagliate e la rete delle strade vere."}
            </p>
          </div>
        )}

        <div className="picker-setting">
          <strong>Tipo di partita</strong>
          <div className="tabs" role="radiogroup" aria-label="Tipo di partita">
            <button role="radio" aria-checked={mode === "historic"} className={mode === "historic" ? "active" : ""} onClick={() => setMode("historic")}>
              Storica
            </button>
            <button role="radio" aria-checked={mode === "fiction"} className={mode === "fiction" ? "active" : ""} onClick={() => setMode("fiction")}>
              Fiction · tutti alla pari
            </button>
          </div>
          <p className="muted small">
            {mode === "historic"
              ? map.data.scenario
                ? "Le condizioni vere di quel giorno: confini, terre occupate, rapporti e forze; popolazione, sviluppo, risorse e giacimenti veri."
                : "Le nazioni come nel 1933: popolazione, sviluppo, risorse e giacimenti veri."
              : `Puro gioco: le nazioni giocabili hanno in tutto la stessa produzione di ogni risorsa e le stesse scorte. Le 5 città si dividono cibo, beni, metallo e petrolio, più una seconda volta la vocazione della nazione (+${Math.round(FICTION.vocationBonus * 100)}%); le campagne li ricevono a rotazione, alcune senza nessuno. Le altre nazioni restano come nella storia.`}
          </p>
        </div>

        <div className="picker-setting">
          <label htmlFor="victory-percent">
            <strong>Soglia di vittoria</strong> · vince chi arriva al {percent}% dei punti vittoria della mappa ({target} su {total}, 10 per città)
            o resta l'ultima nazione giocabile con delle città
          </label>
          <input
            id="victory-percent"
            type="range"
            min={VICTORY.minPercent}
            max={VICTORY.maxPercent}
            step={5}
            value={percent}
            onChange={(e) => setPercent(Number(e.target.value))}
          />
        </div>

        <p className="small">
          <strong>Nazioni giocabili</strong> ({playable.size}): spunta quelle che possono scegliere i giocatori, poi scegli la tua.
        </p>
        <ul className="picker-list">
          {nations.map((n) => (
            <li key={n.id} className={mine === n.id ? "picked" : undefined}>
              <label className="picker-check" title="Giocabile">
                <input type="checkbox" checked={playable.has(n.id)} onChange={() => toggle(n.id)} />
              </label>
              <button disabled={!playable.has(n.id)} aria-pressed={mine === n.id} onClick={() => setMine(n.id)}>
                <span className="swatch swatch-lg" style={{ background: n.color }} />
                <span className="picker-name">{n.name}</span>
                <span className="muted">
                  {n.cities} città · {n.provinces} {n.provinces === 1 ? "provincia" : "province"}
                </span>
              </button>
            </li>
          ))}
        </ul>
        <div className="action-row">
          <button className="button" disabled={!mine} onClick={() => mine && onPick(mine, { victoryPercent: percent, playable: [...playable], mode })}>
            {mine ? `Inizia con ${nations.find((n) => n.id === mine)?.name}` : "Scegli la tua nazione"}
          </button>
        </div>
      </section>
    </div>
  );
}
