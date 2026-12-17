import { useEffect, useState } from "react";
import {
  doctrineOf,
  maxLevelOf,
  modelName,
  gameDay,
  nextResearch,
  productionType,
  RESEARCH,
  researchCost,
  researchLevel,
  researchMissing,
  researchOf,
  type BuildingId,
  type GameState,
  type Order,
  type ProducibleId,
} from "@waw/shared";
import { CATEGORIES, PRODUCIBLE } from "./ProductionPanel.js";
import { CategoryIcon } from "./ui/CategoryIcon.js";
import { ClockIcon } from "./ui/ClockIcon.js";
import { CostList } from "./ui/CostList.js";
import { formatCountdown, formatDelay } from "./ui/format.js";
import { unitImageUrl } from "./ui/unitImages.js";
import { UnitSheet } from "./UnitSheet.js";

// Ricerca (docs/game-design.md, §6), come una tavola (15/12/2026, richiesta di Lorenzo): per categoria una riga per linea e
// una colonna per giorno di partita, con una casella per livello (foto del modello, stato col pallino: verde fatto, giallo
// si può avviare, blu in corso, rosso non ancora). A destra le ricerche in corso e i dettagli della casella scelta: modello,
// giorno, ricerca richiesta, costo, tempo, Inizia, e la Scheda del livello con quanto guadagna sul precedente, così si
// può decidere cosa potenziare prima.

interface ResearchPanelProps {
  game: GameState;
  now: number;
  order(o: Order): string | null;
  onClose(): void;
}

type CellState = "done" | "running" | "open" | "locked";

const STATE_TEXT: Record<CellState, string> = {
  done: "Ricerca completata",
  running: "In corso",
  open: "La ricerca può essere avviata",
  locked: "Requisiti non soddisfatti",
};

/** Colonne della tavola: il livello 1 è di partenza, poi un giorno di partita per ogni livello che si apre. */
const COLUMNS: { label: string; level: number }[] = [
  { label: "Di partenza", level: 1 },
  ...Object.entries(RESEARCH.availableDay)
    .map(([l, d]) => ({ label: `Giorno ${d}`, level: Number(l) }))
    .sort((a, b) => a.level - b.level),
];

export function ResearchPanel({ game, now, order, onClose }: ResearchPanelProps) {
  const me = game.playerNation;
  const doctrine = doctrineOf(me);
  const [category, setCategory] = useState<BuildingId>("barracks");
  const [selected, setSelected] = useState<{ line: ProducibleId; level: number } | null>(null);
  const [sheet, setSheet] = useState<{ line: ProducibleId; level: number } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const stock = game.nations[me]!.stock;
  const research = researchOf(game, me);
  const today = gameDay(now);
  const send = (o: Order) => setError(order(o));
  const countdown = (t: number) => formatCountdown(((t - now) * 60) / game.clock.speed);
  const lines = PRODUCIBLE.filter((t) => productionType(t).building === category);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && !sheet && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose, sheet]);

  const stateOf = (line: ProducibleId, level: number): CellState => {
    if (level <= researchLevel(game, me, line)) return "done";
    if (research.active.some((p) => p.line === line && p.level === level)) return "running";
    const next = nextResearch(game, me, line);
    return next?.level === level && today >= next.availableDay ? "open" : "locked";
  };

  const pick = selected && productionType(selected.line).building === category ? selected : null;

  return (
    <div className="research-backdrop" onClick={onClose}>
      <section className="research-board" role="dialog" aria-modal="true" aria-label="Ricerca" onClick={(e) => e.stopPropagation()}>
        <header className="research-head">
          <h2>Ricerca</h2>
          <div className="research-tabs" role="tablist" aria-label="Categoria">
            {CATEGORIES.map((c) => (
              <button
                key={c.building}
                role="tab"
                aria-selected={c.building === category}
                className={c.building === category ? "research-tab active" : "research-tab"}
                onClick={() => setCategory(c.building)}
              >
                <CategoryIcon icon={c.icon} />
                <span>{c.name}</span>
              </button>
            ))}
          </div>
          <button className="icon-button" onClick={onClose} aria-label="Chiudi">
            ×
          </button>
        </header>

        <div className="research-main">
          <div className="research-grid-wrap">
            <table className="research-grid">
              <thead>
                <tr>
                  <th className="research-corner">
                    Disponibile dal
                    <br />
                    <span className="muted small">oggi: giorno {today}</span>
                  </th>
                  {COLUMNS.map((c) => (
                    <th key={c.level} className={c.level > 1 && today >= (RESEARCH.availableDay[c.level] ?? 1) ? "reached" : undefined}>
                      {c.label}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {lines.map((line) => (
                  <tr key={line}>
                    <th scope="row">{productionType(line).name}</th>
                    {COLUMNS.map(({ level }) => {
                      if (level > maxLevelOf(line)) return <td key={level} />;
                      const state = stateOf(line, level);
                      const active = pick?.line === line && pick.level === level;
                      return (
                        <td key={level} className={`research-link${level > 1 ? "" : " first"}`}>
                          <button
                            className={`research-cell ${state}${active ? " selected" : ""}`}
                            title={`${productionType(line).name} livello ${level}: ${STATE_TEXT[state].toLowerCase()}`}
                            onClick={() => setSelected({ line, level })}
                            onDoubleClick={() => setSheet({ line, level })}
                          >
                            <span className="research-cell-level">Liv. {level}</span>
                            <span className="research-cell-img">
                              {unitImageUrl(doctrine, line, level) && <img src={unitImageUrl(doctrine, line, level)} alt="" />}
                            </span>
                            <span className={`research-dot ${state}`} aria-hidden />
                          </button>
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <aside className="research-side">
            <h3>Ricerca in corso</h3>
            <ul className="research-slots">
              {Array.from({ length: RESEARCH.slots }, (_, i) => {
                const p = research.active[i];
                if (!p) return <li key={i} className="research-slot empty muted">Posto di ricerca libero {i + 1}</li>;
                const share = Math.min(1, Math.max(0, (now - p.startedAt) / (p.finishesAt - p.startedAt)));
                return (
                  <li key={i} className="research-slot">
                    <button className="link-button research-slot-name" onClick={() => setSelected({ line: p.line, level: p.level })}>
                      {modelName(doctrine, p.line, p.level) ?? productionType(p.line).name} · {productionType(p.line).name} liv. {p.level}
                    </button>
                    <div className="progress" aria-label={`${Math.round(share * 100)}%`}>
                      <span style={{ width: `${share * 100}%` }} />
                    </div>
                    <div className="research-slot-head">
                      <span className="muted small">finisce tra {countdown(p.finishesAt)}</span>
                      <button className="link-button small" onClick={() => send({ type: "cancelResearch", line: p.line })}>
                        Annulla
                      </button>
                    </div>
                  </li>
                );
              })}
            </ul>
            {error && (
              <p className="error-text" role="alert">
                {error}
              </p>
            )}

            {pick ? (
              details({
                line: pick.line,
                level: pick.level,
                state: stateOf(pick.line, pick.level),
                today,
                onPick: (level) => setSelected({ line: pick.line, level }),
                onSheet: () => setSheet(pick),
                onStart: () => send({ type: "research", line: pick.line }),
              })
            ) : (
              <p className="muted small research-hint">
                Tocca una casella per vedere il modello, cosa serve e quanto costa; con Scheda vedi cosa guadagna rispetto al livello prima.
              </p>
            )}
          </aside>
        </div>
        <p className="muted small-print research-foot">
          Ogni livello: +{Math.round(RESEARCH.strengthPerLevel * 100)}% di attacco, difesa e vita e +{Math.round(RESEARCH.costPerLevel * 100)}% di costo
          dell'unità; genio e sanità hanno 3 livelli e lavorano e curano il {Math.round(RESEARCH.supportPerLevel * 100)}% più in fretta per livello. Le
          unità nascono al livello raggiunto quando le ordini; quelle già in campo restano al loro. Al massimo {RESEARCH.slots} ricerche insieme;
          annullando si riprende tutto il costo.
        </p>
      </section>
      {sheet && (
        <UnitSheet
          unit={sheet.line}
          level={sheet.level}
          doctrine={doctrine}
          stock={stock}
          compare
          onLevel={(level) => setSheet({ line: sheet.line, level })}
          onClose={() => setSheet(null)}
        />
      )}
    </div>
  );

  /** Colonna dei dettagli della casella scelta. */
  function details(p: {
    line: ProducibleId;
    level: number;
    state: CellState;
    today: number;
    onPick(level: number): void;
    onSheet(): void;
    onStart(): void;
  }) {
    const { line, level, state } = p;
    const day = level > 1 ? RESEARCH.availableDay[level] ?? 1 : 1;
    const current = researchLevel(game, me, line);
    const running = research.active.find((x) => x.line === line && x.level === level);
    const missing = state === "open" ? researchMissing(game, me, line) : null;
    const needs = level > 1 && current < level - 1 ? level - 1 : null;
    const { cost, hours } = level > 1 ? researchCost(line, level) : { cost: {}, hours: 0 };
    const model = modelName(doctrine, line, level);
    const thumb = (l: number) => unitImageUrl(doctrine, line, l);
    return (
      <div className="research-details">
        <h3>Dettagli ricerca</h3>
        <button className="research-detail-card" onClick={p.onSheet} title="Apri la scheda">
          <span className="research-cell-img">{thumb(level) && <img src={thumb(level)} alt="" />}</span>
          <span>
            <strong>{model ?? productionType(line).name}</strong>
            <span className="small">
              {productionType(line).name} liv. {level}
            </span>
            <span className="muted small">{level > 1 ? `Giorno ${day}` : "Di partenza"}</span>
          </span>
        </button>
        {needs && (
          <>
            <h3>Ricerca richiesta</h3>
            <button className="research-detail-card" onClick={() => p.onPick(needs)}>
              <span className="research-cell-img">{thumb(needs) && <img src={thumb(needs)} alt="" />}</span>
              <span>
                <strong>{modelName(doctrine, line, needs) ?? productionType(line).name}</strong>
                <span className="small">
                  {productionType(line).name} liv. {needs}
                </span>
              </span>
            </button>
          </>
        )}
        {level > 1 && state !== "done" && !running && (
          <div className="research-cost">
            <CostList cost={cost} stock={stock} />
            <span className="muted small time">
              <ClockIcon /> {formatDelay(Math.round(hours * 60))}
            </span>
          </div>
        )}
        <div className="research-actions">
          <button className="button secondary small" onClick={p.onSheet}>
            Scheda
          </button>
          {state === "done" && <span className="research-status done">✓ {level > 1 ? "Ricerca completata" : "Disponibile da subito"}</span>}
          {running && <span className="research-status running">In corso · finisce tra {countdown(running.finishesAt)}</span>}
          {state === "open" && (
            <button className="button small" disabled={missing !== null} title={missing ?? undefined} onClick={p.onStart}>
              Inizia
            </button>
          )}
          {state === "locked" && (
            <span className="research-status locked">
              {needs ? `Prima il livello ${needs}` : p.today < day ? `Dal giorno ${day}` : "Requisiti non soddisfatti"}
            </span>
          )}
        </div>
        {missing && <p className="muted small">{missing}</p>}
      </div>
    );
  }
}
