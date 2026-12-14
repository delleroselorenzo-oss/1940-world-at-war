import { useState } from "react";
import {
  doctrineOf,
  maxLevelOf,
  modelName,
  gameDay,
  nextResearch,
  productionType,
  RESEARCH,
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
import { UnitThumb, unitImageUrl } from "./ui/unitImages.js";
import { UnitSheet } from "./UnitSheet.js";

// Ricerca (docs/game-design.md, §6): in alto le ricerche in corso (al massimo due), poi le categorie come nella Produzione
// e una riga per unità con i quattro livelli da ricercare (fatto, in corso, disponibile, dal giorno X) e il tasto Ricerca.
// Toccando la riga si apre la scheda dell'unità al livello raggiunto.


interface ResearchPanelProps {
  game: GameState;
  now: number;
  order(o: Order): string | null;
  onClose(): void;
}

export function ResearchPanel({ game, now, order, onClose }: ResearchPanelProps) {
  const me = game.playerNation;
  const doctrine = doctrineOf(me);
  const [category, setCategory] = useState<BuildingId>("barracks");
  const [info, setInfo] = useState<ProducibleId | null>(null);
  const [error, setError] = useState<string | null>(null);
  const stock = game.nations[me]!.stock;
  const research = researchOf(game, me);
  const today = gameDay(now);
  const send = (o: Order) => setError(order(o));
  const countdown = (t: number) => formatCountdown(((t - now) * 60) / game.clock.speed);
  const lines = PRODUCIBLE.filter((t) => productionType(t).building === category);
  const strength = Math.round(RESEARCH.strengthPerLevel * 100);
  const cost = Math.round(RESEARCH.costPerLevel * 100);

  return (
    <aside className="panel" aria-label="Ricerca">
      <header className="panel-header">
        <div>
          <p className="panel-kicker">Nazione · giorno {today}</p>
          <h2>Ricerca</h2>
        </div>
        <button className="icon-button" onClick={onClose} aria-label="Chiudi">
          ×
        </button>
      </header>
      <div className="panel-body">
        <h3>In corso</h3>
        <ul className="research-slots">
          {Array.from({ length: RESEARCH.slots }, (_, i) => {
            const p = research.active[i];
            if (!p) return <li key={i} className="research-slot empty muted small">Posto libero: scegli una ricerca qui sotto.</li>;
            const share = Math.min(1, Math.max(0, (now - p.startedAt) / (p.finishesAt - p.startedAt)));
            return (
              <li key={i} className="research-slot">
                <div className="research-slot-head">
                  <strong>
                    {productionType(p.line).name} · {modelName(doctrine, p.line, p.level) ?? ""} livello {p.level}
                  </strong>
                  <button className="link-button small" onClick={() => send({ type: "cancelResearch", line: p.line })}>
                    Annulla
                  </button>
                </div>
                <div className="progress" aria-label={`${Math.round(share * 100)}%`}>
                  <span style={{ width: `${share * 100}%` }} />
                </div>
                <span className="muted small">
                  {Math.round(share * 100)}% · finisce tra {countdown(p.finishesAt)}
                </span>
              </li>
            );
          })}
        </ul>
        {error && (
          <p className="error-text" role="alert">
            {error}
          </p>
        )}

        <div className="category-strip" role="tablist" aria-label="Categoria">
          {CATEGORIES.map((c) => (
            <button
              key={c.building}
              role="tab"
              aria-selected={c.building === category}
              className={c.building === category ? "category-tile active" : "category-tile"}
              onClick={() => setCategory(c.building)}
            >
              <CategoryIcon icon={c.icon} />
              <span>{c.name}</span>
            </button>
          ))}
        </div>

        <ul className="unit-rows">
          {lines.map((t) => {
            const level = researchLevel(game, me, t);
            const next = nextResearch(game, me, t);
            const running = research.active.find((p) => p.line === t);
            const missing = researchMissing(game, me, t);
            return (
              <li key={t} className="unit-row research-row">
                <button className="unit-row-info" onClick={() => setInfo(t)} aria-label={`Caratteristiche: ${productionType(t).name}`}>
                  <UnitThumb src={unitImageUrl(doctrine, t, level)} />
                  <span className="unit-row-text">
                    <strong>
                      {productionType(t).name}{" "}
                      <span className="muted small">
                        · {modelName(doctrine, t, level) ?? ""} liv. {level}
                      </span>
                    </strong>
                    <span className="research-track" aria-label="Livelli">
                      {Array.from({ length: maxLevelOf(t) - 1 }, (_, i) => i + 2).map((l) => {
                        const day = RESEARCH.availableDay[l] ?? 1;
                        const state = l <= level ? "done" : running?.level === l ? "running" : today >= day ? "open" : "locked";
                        const title =
                          state === "done" ? "ricercato" : state === "running" ? "in corso" : state === "open" ? "disponibile" : `dal giorno ${day}`;
                        const model = modelName(doctrine, t, l);
                        return (
                          <span key={l} className={`research-step ${state}`} title={`Livello ${l}${model ? ` · ${model}` : ""}: ${title}`}>
                            {state === "done" ? "✓" : state === "locked" ? `g${day}` : l}
                          </span>
                        );
                      })}
                    </span>
                    {next && !running && (
                      <>
                        {modelName(doctrine, t, next.level) && <span className="small">Prossimo: {modelName(doctrine, t, next.level)}</span>}
                        <CostList cost={next.cost} stock={stock} />
                        <span className="muted small time">
                          <ClockIcon /> {formatDelay(next.minutes)}
                        </span>
                      </>
                    )}
                    {running && (
                      <span className="muted small">
                        {modelName(doctrine, t, running.level) ?? `livello ${running.level}`} tra {countdown(running.finishesAt)}
                      </span>
                    )}
                  </span>
                </button>
                {next && !running && (
                  <button
                    className="button small"
                    disabled={missing !== null}
                    title={missing ?? undefined}
                    onClick={() => send({ type: "research", line: t })}
                  >
                    {today < next.availableDay ? `Giorno ${next.availableDay}` : "Ricerca"}
                  </button>
                )}
              </li>
            );
          })}
        </ul>
        <p className="muted small-print">
          Ogni livello: +{strength}% di attacco, difesa e vita, +{cost}% di costo e un tempo di produzione più lungo; genio e
          sanità hanno 3 livelli e invece lavorano e curano il {Math.round(RESEARCH.supportPerLevel * 100)}% più in fretta per livello. Le unità nascono al
          livello raggiunto quando le ordini; quelle già in campo restano al loro. I livelli si aprono per giorno di partita, uguali per
          tutti; al massimo {RESEARCH.slots} ricerche insieme. Annullando si riprende tutto il costo.
        </p>
      </div>
      {info && <UnitSheet unit={info} level={researchLevel(game, me, info)} doctrine={doctrine} stock={stock} onClose={() => setInfo(null)} />}
    </aside>
  );
}
