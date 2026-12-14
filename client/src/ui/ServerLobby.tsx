import { calendarDate, leaderAt } from "@waw/shared";
import { switchServer, type ServerConnection } from "../game/useServerGame.js";
import type { LoadedMap } from "../map/loadMap.js";
import { Flag, FlagDate } from "./Flag.js";
import { Portrait } from "./NationPicker.js";

// Sala d'attesa della partita sul server (milestone 5): le nazioni giocabili, chi è già presa e chi è collegato adesso.
// Tipo di partita, mappa, velocità e nazioni giocabili le ha scelte chi ha avviato il server.

export function ServerLobby({ map, server }: { map: LoadedMap; server: ServerConnection }) {
  const { lobby, status, error } = server;
  const date = calendarDate(((lobby?.day ?? 1) - 1) * 1440, map.data.scenario?.date);
  const free = lobby?.nations.filter((n) => !n.taken).length ?? 0;
  return (
    <FlagDate value={date}>
      <div className="picker-backdrop">
        <section className="picker" aria-labelledby="lobby-title">
          <h2 id="lobby-title">Partita in rete</h2>
          <div className="picker-body">
            {!lobby && <p className="muted">{status === "closed" ? "Server non raggiungibile." : `Collegamento a ${server.url}…`}</p>}
            {lobby && (
              <>
                <p className="muted">
                  {lobby.mode === "fiction" ? "Fiction, l'Europa alla pari" : "Storica"} · giorno {lobby.day} · velocità x{lobby.speed} · {free} nazioni libere.
                  Le nazioni senza giocatore le guida il computer.
                </p>
                <h3>Scegli la tua nazione</h3>
                <ul className="nation-grid">
                  {lobby.nations.map((ln) => {
                    const n = map.nations.get(ln.id);
                    if (!n) return null;
                    return (
                      <li key={ln.id}>
                        <button className="nation-card" disabled={ln.taken || status !== "lobby"} onClick={() => server.join(ln.id)}>
                          <Portrait nation={n} date={date} />
                          <span className="nation-text">
                            <strong>
                              <Flag nation={n.id} fallback={n.color} title="" />
                              {n.name}
                            </strong>
                            <span className="muted">{leaderAt(n.id, date)?.name ?? ""}</span>
                            <span className="muted">{ln.taken ? (ln.online ? "Presa · in gioco adesso" : "Presa") : "Libera"}</span>
                          </span>
                        </button>
                      </li>
                    );
                  })}
                </ul>
              </>
            )}
          </div>
          <footer className="picker-footer">
            {error ? <p className="error-text">{error}</p> : <span />}
            <button className="text-button" onClick={() => switchServer(null)}>
              Torna alla partita sul tuo computer
            </button>
          </footer>
        </section>
      </div>
    </FlagDate>
  );
}
