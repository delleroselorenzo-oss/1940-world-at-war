import type { ArmyMode } from "../ArmyPanel.js";

// Barra degli ordini dell'armata selezionata, sulla mappa sopra la barra in basso: si sceglie l'ordine, poi si tocca la
// mappa. Aggiungi tappa (bandierina col più): la meta toccata si aggiunge in fondo alla marcia in corso, che prima
// arriva dove stava andando e poi prosegue. Muovi (verde), Attacca (rosso), Fermati; "Distruggi i ponti dopo il
// passaggio" vale per il prossimo ordine: i ponti (e i ponti di barche) passati saltano subito dopo.

interface ArmyOrderBarProps {
  mode: ArmyMode;
  /** L'armata ha una marcia in corso (o in partenza): si può aggiungere una tappa. */
  marching: boolean;
  /** Tappe già in coda: al massimo `maxStops`. */
  stops: number;
  maxStops: number;
  onMode(mode: ArmyMode): void;
  onStop(): void;
  /** "Distruggi i ponti dopo il passaggio" per il prossimo ordine. */
  blow: boolean;
  onBlow(blow: boolean): void;
}

const HINTS: Record<Exclude<ArmyMode, null>, string> = {
  move: "Tocca la mappa: dove andare",
  attack: "Tocca un'armata nemica o il punto da assaltare",
  append: "Tocca la mappa: la prossima tappa dopo la meta di adesso",
};

export function ArmyOrderBar({ mode, marching, stops, maxStops, onMode, onStop, blow, onBlow }: ArmyOrderBarProps) {
  const toggle = (m: Exclude<ArmyMode, null>) => onMode(mode === m ? null : m);
  const appendBlocked = !marching ? "Prima dai un ordine di marcia" : stops >= maxStops ? `Al massimo ${maxStops} tappe` : null;
  return (
    <div className="order-bar-wrap">
      {mode && <div className="order-hint">{HINTS[mode]}</div>}
      <div className="order-bar" role="group" aria-label="Ordini dell'armata">
        <button
          className={mode === "append" ? "order-button active" : "order-button"}
          aria-pressed={mode === "append"}
          disabled={appendBlocked !== null}
          data-tip={appendBlocked ?? "Aggiungi tappa"}
          aria-label="Aggiungi tappa"
          onClick={() => toggle("append")}
        >
          <svg viewBox="0 0 24 24" aria-hidden>
            <path d="M6 21V4" />
            <path d="M6 4h10l-2.5 3.5L16 11H6" />
            <path d="M18 15v6M15 18h6" />
          </svg>
        </button>
        <button
          className={mode === "move" ? "order-button move active" : "order-button move"}
          aria-pressed={mode === "move"}
          data-tip="Muovi"
          aria-label="Muovi"
          onClick={() => toggle("move")}
        >
          <svg viewBox="0 0 24 24" aria-hidden>
            <path d="M4 18c2-7 7-10 14-10" />
            <path d="M14 4l4.5 4L14 12" />
          </svg>
        </button>
        <button
          className={mode === "attack" ? "order-button attack active" : "order-button attack"}
          aria-pressed={mode === "attack"}
          data-tip="Attacca"
          aria-label="Attacca"
          onClick={() => toggle("attack")}
        >
          <svg viewBox="0 0 24 24" aria-hidden>
            <path d="M13 2L5 13h6l-1 9 8-12h-6l1-8z" />
          </svg>
        </button>
        <button className="order-button" disabled={!marching} data-tip={marching ? "Fermati qui" : "È già ferma"} aria-label="Fermati qui" onClick={onStop}>
          <svg viewBox="0 0 24 24" aria-hidden>
            <rect x="6" y="6" width="12" height="12" rx="1.5" />
          </svg>
        </button>
        <button
          className={blow ? "order-button blow active" : "order-button blow"}
          aria-pressed={blow}
          data-tip={blow ? "Distruggi i ponti dopo il passaggio: sì" : "Distruggi i ponti dopo il passaggio: no"}
          aria-label="Distruggi i ponti dopo il passaggio"
          onClick={() => onBlow(!blow)}
        >
          <svg viewBox="0 0 24 24" aria-hidden>
            <path d="M2 15h20" />
            <path d="M4 15c2-4 5-6 8-6s6 2 8 6" />
            <path d="M7 15v4M17 15v4" />
            <path d="M12 2v3M8.5 3.5l1.5 2M15.5 3.5l-1.5 2" />
          </svg>
        </button>
      </div>
    </div>
  );
}
