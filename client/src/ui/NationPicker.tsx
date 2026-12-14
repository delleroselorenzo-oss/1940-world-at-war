import { useMemo, useState } from "react";
import {
  calendarDate,
  createGame,
  defaultPlayable,
  FICTION,
  isCity,
  leaderAt,
  nationProductionPerDay,
  provinceResource,
  RESOURCE_IDS,
  RESOURCE_NAMES,
  totalVictoryPoints,
  VICTORY,
  vocationOf,
  type GameState,
  type Nation,
  type NationId,
  type ResourceAmounts,
} from "@waw/shared";
import type { SavedGame } from "../game/storage.js";
import { lastServer, normalizeServerUrl, switchServer } from "../game/useServerGame.js";
import type { LoadedMap } from "../map/loadMap.js";
import europePicture from "../assets/modes/europe.jpg";
import worldPicture from "../assets/modes/world.jpg";
import { Flag, FlagDate } from "./Flag.js";
import { formatAmount } from "./format.js";
import { initials, portraitUrl } from "./leaders.js";
import { ResourceIcon } from "./ResourceIcon.js";

// Nuova partita (rifatta il 12/12/2026): prima il tipo di guerra, che decide anche la mappa (Storica = il mondo del 1° giugno
// 1939, Fiction = l'Europa con le nazioni alla pari), poi la nazione tra quelle giocabili, con le forze e la produzione vere
// con cui partirà. Soglia di vittoria e nazioni giocabili stanno nelle opzioni. Con il server tutto questo passerà alla lobby.

type GameMode = "historic" | "fiction";

const MODES: { mode: GameMode; mapId: string; name: string; subtitle: string; picture: string; points: string[] }[] = [
  {
    mode: "historic",
    mapId: "world-1939",
    name: "Storica",
    subtitle: "Il mondo, 1° giugno 1939",
    picture: worldPicture,
    points: [
      "Tutto il mondo con le colonie: confini, terre occupate e guerre di quel giorno",
      "Eserciti, flotte, aerei e riserve di petrolio come erano davvero: le potenze non sono alla pari",
      "I bot hanno il carattere e le simpatie della loro nazione",
    ],
  },
  {
    mode: "fiction",
    mapId: "europe-1933",
    name: "Fiction",
    subtitle: "L'Europa, tutti alla pari",
    picture: europePicture,
    points: [
      "Puro gioco: stesso esercito, stessa produzione e stesse scorte per ogni nazione giocabile",
      `Ogni nazione ha una vocazione: +${Math.round(FICTION.vocationBonus * 100)}% su una risorsa`,
      "I bot non hanno amici né nemici storici",
    ],
  },
];

interface NationPickerProps {
  map: LoadedMap;
  /** Mappe generate su questo computer. */
  maps: string[];
  /** Partite salvate, per mappa: si possono riprendere. */
  saved: SavedGame[];
  onChangeMap(mapId: string): void;
  onResume(mapId: string): void;
  onPick(nation: NationId, options: { victoryPercent: number; playable: NationId[]; mode: GameMode }): void;
}

export function NationPicker({ map, maps, saved, onChangeMap, onResume, onPick }: NationPickerProps) {
  const current = MODES.find((m) => m.mapId === map.data.id) ?? MODES[1]!;
  const { mode } = current;
  const [percent, setPercent] = useState<number>(VICTORY.defaultPercent);
  const [playable, setPlayable] = useState<Set<NationId>>(() => new Set(defaultPlayable(map.data)));
  const playableList = useMemo(() => [...playable], [playable]);
  const [mine, setMine] = useState<NationId | null>(null);

  // La partita come sarebbe adesso: da qui le forze e la produzione di ogni nazione (nella fiction dipendono dalle giocabili).
  const start = useMemo(
    () => createGame(map.data, { playerNation: map.data.nations[0]!.id, realNowMs: 0, seed: 0, nav: map.nav, mode, playable: playableList }),
    [map, mode, playableList],
  );
  const nations = useMemo(() => {
    const cities = new Map<NationId, number>();
    const provinces = new Map<NationId, number>();
    for (const p of map.data.provinces) {
      const owner = start.provinces[p.id]!.owner;
      provinces.set(owner, (provinces.get(owner) ?? 0) + 1);
      if (isCity(p)) cities.set(owner, (cities.get(owner) ?? 0) + 1);
    }
    return map.data.nations
      .map((n) => ({ ...n, cities: cities.get(n.id) ?? 0, provinces: provinces.get(n.id) ?? 0 }))
      .filter((n) => n.cities > 0)
      .sort((a, b) => b.cities - a.cities || b.provinces - a.provinces || a.name.localeCompare(b.name));
  }, [map, start]);
  const choices = nations.filter((n) => playable.has(n.id));
  const chosen = choices.find((n) => n.id === mine) ?? null;
  const total = useMemo(() => totalVictoryPoints(map.data), [map]);
  const target = Math.ceil((total * percent) / 100);
  const date = calendarDate(0, start.startDate);

  const toggle = (id: NationId) => {
    const next = new Set(playable);
    if (!next.delete(id)) next.add(id);
    else if (mine === id) setMine(null);
    setPlayable(next);
  };

  return (
    <FlagDate value={date}>
      <div className="picker-backdrop">
        <section className="picker" aria-labelledby="picker-title">
          <h2 id="picker-title">Nuova partita</h2>
          <div className="picker-body">
            <div className="mode-cards" role="radiogroup" aria-label="Tipo di partita">
              {MODES.map((m) => {
                const ready = maps.includes(m.mapId);
                const active = m === current;
                const game = saved.find((s) => s.mapId === m.mapId);
                return (
                  <div key={m.mode} className={active ? "mode-card active" : "mode-card"}>
                    <button role="radio" aria-checked={active} disabled={!ready} onClick={() => !active && onChangeMap(m.mapId)}>
                      <span className="mode-picture" style={{ backgroundImage: `url(${m.picture})` }}>
                        <strong>{m.name}</strong>
                        <span>{m.subtitle}</span>
                      </span>
                      <ul>
                        {m.points.map((p) => (
                          <li key={p}>{p}</li>
                        ))}
                      </ul>
                      {!ready && <p className="mode-missing">La mappa del mondo non è ancora stata generata su questo computer (npm run build:world -w data).</p>}
                    </button>
                    {game && (
                      <button className="mode-resume" onClick={() => onResume(m.mapId)}>
                        Riprendi la partita in corso: {game.nationName}, giorno {game.day}
                      </button>
                    )}
                  </div>
                );
              })}
            </div>

            <h3>Scegli la tua nazione</h3>
            <ul className="nation-grid">
              {choices.map((n) => {
                const leader = leaderAt(n.id, date);
                return (
                  <li key={n.id}>
                    <button className={mine === n.id ? "nation-card active" : "nation-card"} aria-pressed={mine === n.id} onClick={() => setMine(n.id)}>
                      <Portrait nation={n} date={date} />
                      <span className="nation-text">
                        <strong>
                          <Flag nation={n.id} fallback={n.color} title="" />
                          {n.name}
                        </strong>
                        <span className="muted">{leader?.name ?? ""}</span>
                        <span className="muted">
                          {n.cities} città · {n.provinces} province
                        </span>
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
            {choices.length === 0 && <p className="muted">Nessuna nazione giocabile: spuntane almeno una nelle opzioni.</p>}

            <details className="picker-options">
              <summary>
                Opzioni <span className="muted">· vittoria al {percent}% · {playable.size} nazioni giocabili</span>
              </summary>
              <label htmlFor="victory-percent">
                <strong>Soglia di vittoria: {percent}%</strong>
                <span className="muted">
                  {" "}
                  vince chi arriva a {target} punti su {total} (10 per città), o l'ultima nazione giocabile che ha ancora delle città
                </span>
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
              <strong>Nazioni giocabili</strong>
              <span className="muted"> possono vincere e le possono scegliere i giocatori; le altre le guida sempre il computer</span>
              <div className="playable-list">
                {nations.map((n) => (
                  <label key={n.id}>
                    <input type="checkbox" checked={playable.has(n.id)} onChange={() => toggle(n.id)} />
                    <Flag nation={n.id} fallback={n.color} title="" />
                    {n.name}
                  </label>
                ))}
              </div>
            </details>
            <OnlineGame />
          </div>

          <footer className="picker-footer">
            {chosen ? <StartSummary map={map} state={start} nation={chosen} playable={playableList} /> : <p className="muted">Scegli una nazione per vedere con che cosa parte.</p>}
            <button className="button" disabled={!chosen} onClick={() => chosen && onPick(chosen.id, { victoryPercent: percent, playable: playableList, mode })}>
              {chosen ? `Inizia con ${chosen.name}` : "Inizia"}
            </button>
          </footer>
        </section>
      </div>
    </FlagDate>
  );
}

export function Portrait({ nation, date }: { nation: Nation; date: string }) {
  const leader = leaderAt(nation.id, date);
  const photo = leader && portraitUrl(leader.portrait);
  return photo ? (
    <img className="portrait" src={photo} alt="" style={{ borderColor: nation.color }} />
  ) : (
    <span className="portrait" style={{ background: nation.color, borderColor: nation.color }} aria-hidden>
      {leader ? initials(leader.name) : nation.name[0]}
    </span>
  );
}

/** Con che cosa parte la nazione scelta: forze e produzione al giorno. */
function StartSummary({ map, state, nation, playable }: { map: LoadedMap; state: GameState; nation: Nation; playable: NationId[] }) {
  const { forces, production, vocation } = useMemo(() => {
    const of = <T extends { owner: string }>(all: Record<string, T>) => Object.values(all).filter((x) => x.owner === nation.id);
    const production = nationProductionPerDay(map.data, state, nation.id);
    return {
      forces: {
        units: of(state.armies).reduce((n, a) => n + a.units.length, 0),
        ships: of(state.fleets).reduce((n, f) => n + f.ships.length, 0),
        aircraft: of(state.squadrons).reduce((n, s) => n + s.aircraft.length, 0),
      },
      production,
      vocation: state.mode === "fiction" ? fictionVocation(map, state, playable, nation.id, production) : null,
    };
  }, [map, state, nation, playable]);
  return (
    <div className="start-summary">
      <span>
        <strong>{forces.units}</strong> unità di terra · <strong>{forces.ships}</strong> {forces.ships === 1 ? "nave" : "navi"} · <strong>{forces.aircraft}</strong>{" "}
        {forces.aircraft === 1 ? "aereo" : "aerei"}
      </span>
      <span className="start-resources" aria-label="Produzione al giorno">
        {RESOURCE_IDS.map((r) => (
          <span key={r} className={vocation === r ? "vocation" : undefined} title={`${RESOURCE_NAMES[r]} al giorno${vocation === r ? " (la vocazione della nazione)" : ""}`}>
            <ResourceIcon resource={r} /> {formatAmount(production[r])}
          </span>
        ))}
      </span>
    </div>
  );
}

/** La risorsa in cui la nazione rende di più delle altre giocabili. */
function fictionVocation(map: LoadedMap, state: GameState, playable: NationId[], nation: NationId, own: ResourceAmounts) {
  if (!playable.includes(nation)) return null;
  const all = playable.map((n) => nationProductionPerDay(map.data, state, n));
  const average = Object.fromEntries(RESOURCE_IDS.map((r) => [r, all.reduce((s, a) => s + a[r], 0) / all.length])) as ResourceAmounts;
  // Serve almeno una provincia che la produca (nazioni piccole spuntate a mano).
  const best = vocationOf(own, average);
  return map.data.provinces.some((p) => state.provinces[p.id]!.owner === nation && provinceResource(p, state.provinces[p.id]) === best) ? best : null;
}

/** Partita in rete con gli amici: l'indirizzo del server (quello che dà chi lo ha avviato) e si entra nella sua sala d'attesa. */
function OnlineGame() {
  const [address, setAddress] = useState(lastServer);
  const [invalid, setInvalid] = useState(false);
  const enter = () => {
    try {
      normalizeServerUrl(address);
    } catch {
      setInvalid(true);
      return;
    }
    switchServer(address);
  };
  return (
    <details className="picker-options online-game" open={address !== ""}>
      <summary>
        Partita in rete <span className="muted">· con gli amici, sul server di chi la ospita</span>
      </summary>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          enter();
        }}
      >
        <label htmlFor="server-address">Indirizzo del server</label>
        <input
          id="server-address"
          type="text"
          placeholder="partita.esempio.it"
          value={address}
          onChange={(e) => {
            setAddress(e.target.value);
            setInvalid(false);
          }}
        />
        <button className="button" type="submit" disabled={address.trim() === ""}>
          Entra
        </button>
      </form>
      {invalid && <p className="error-text">Indirizzo non valido.</p>}
    </details>
  );
}
