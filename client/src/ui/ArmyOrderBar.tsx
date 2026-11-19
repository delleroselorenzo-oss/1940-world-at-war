import { useState } from "react";
import { formatGameTime, MOVEMENT, travelKmh } from "@waw/shared";
import type { ArmyMode } from "../ArmyPanel.js";
import { formatDelay } from "./format.js";
import { SplitForm, type SplitItem } from "./SplitForm.js";

// Barra dei comandi dell'armata selezionata, sopra il suo pannello in basso (come nel gioco di riferimento): si sceglie
// l'ordine, poi si tocca la mappa. Nell'ordine: Aggiungi tappa (bandierina col più: la meta toccata si aggiunge in fondo
// alla marcia in corso), Muovi (verde), Attacca (rosso), Treno e "Distruggi i ponti dopo il passaggio" (valgono per il
// prossimo ordine), Dividi e Ritarda (aprono una finestrella sopra la barra), Fermati.

interface ArmyOrderBarProps {
  mode: ArmyMode;
  /** L'armata ha una marcia in corso (o in partenza): si può aggiungere una tappa, ritardare, fermarsi. */
  marching: boolean;
  /** Tappe già in coda: al massimo `maxStops`. */
  stops: number;
  maxStops: number;
  onMode(mode: ArmyMode): void;
  onStop(): void;
  /** "Distruggi i ponti dopo il passaggio" per il prossimo ordine. */
  blow: boolean;
  onBlow(blow: boolean): void;
  /** Treno per il prossimo ordine. */
  rail: boolean;
  onRail(rail: boolean): void;
  /** Dividi: le unità dell'armata, e perché adesso non si può. */
  splitItems: SplitItem[];
  splitDisabled: string | null;
  onSplit(ids: string[]): void;
  /** Ritarda: minuto di gioco adesso, arrivo della marcia in corso (null se ferma), partenza già ritardata (null se no). */
  now: number;
  eta: number | null;
  departureAt: number | null;
  /** Ritardo scelto per il prossimo ordine (armata ferma). */
  delayMinutes: number;
  /** Ferma: il ritardo vale per il prossimo ordine. In marcia: la marcia riparte dal punto di adesso dopo il ritardo. */
  onDelay(minutes: number): void;
}

const HINTS: Record<Exclude<ArmyMode, null>, string> = {
  move: "Tocca la mappa: dove andare",
  attack: "Tocca un'armata nemica o il punto da assaltare",
  append: "Tocca la mappa: la prossima tappa dopo la meta di adesso",
};

/** Ritardo massimo, in minuti di gioco, e passo del cursore. */
const MAX_DELAY = 24 * 60;
const DELAY_STEP = 15;

export function ArmyOrderBar(props: ArmyOrderBarProps) {
  const { mode, marching, stops, maxStops, onMode, onStop, blow, onBlow, rail, onRail } = props;
  const [open, setOpen] = useState<"split" | "delay" | null>(null);
  const toggle = (m: Exclude<ArmyMode, null>) => {
    setOpen(null);
    onMode(mode === m ? null : m);
  };
  const toggleOpen = (w: "split" | "delay") => {
    onMode(null);
    setOpen(open === w ? null : w);
  };
  const appendBlocked = !marching ? "Prima dai un ordine di marcia" : stops >= maxStops ? `Al massimo ${maxStops} tappe` : null;
  const delayed = props.departureAt !== null || props.delayMinutes > 0;
  return (
    <div className="order-bar-wrap">
      {mode && <div className="order-hint">{HINTS[mode]}</div>}
      {open === "split" && (
        <div className="order-window" role="dialog" aria-label="Dividi l'armata">
          <header>
            <strong>Dividi</strong>
            <button className="icon-button" aria-label="Chiudi" onClick={() => setOpen(null)}>
              ×
            </button>
          </header>
          <SplitForm
            items={props.splitItems}
            disabledReason={props.splitDisabled}
            startOpen
            onSplit={(ids) => {
              props.onSplit(ids);
              setOpen(null);
            }}
            onCancel={() => setOpen(null)}
          />
        </div>
      )}
      {open === "delay" && <DelayWindow {...props} onClose={() => setOpen(null)} />}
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
        <button
          className={rail ? "order-button active" : "order-button"}
          aria-pressed={rail}
          data-tip={`Treno per il prossimo ordine: ${rail ? "sì" : "no"} (${travelKmh(MOVEMENT.railHomeSpeedKmh)} km/h in casa con morale almeno ${MOVEMENT.railHomeMinMorale}%, altrimenti ${travelKmh(MOVEMENT.railSpeedKmh)})`}
          aria-label="Treno"
          onClick={() => onRail(!rail)}
        >
          <svg viewBox="0 0 24 24" aria-hidden>
            <rect x="6" y="3" width="12" height="13" rx="3" />
            <path d="M6 10h12M9 20l-2 2M15 20l2 2M9 13h.01M15 13h.01" />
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
        <button
          className={open === "split" ? "order-button active" : "order-button"}
          aria-pressed={open === "split"}
          disabled={props.splitItems.length < 2}
          data-tip={props.splitItems.length < 2 ? "Una sola unità: niente da dividere" : "Dividi"}
          aria-label="Dividi"
          onClick={() => toggleOpen("split")}
        >
          <svg viewBox="0 0 24 24" aria-hidden>
            <path d="M12 21v-7l-6-6M12 14l6-6" />
            <path d="M3 4h5v5M21 4h-5v5" />
          </svg>
        </button>
        <button
          className={open === "delay" || delayed ? "order-button active" : "order-button"}
          aria-pressed={open === "delay"}
          data-tip={delayed ? "Ritarda (ritardo impostato)" : "Ritarda"}
          aria-label="Ritarda"
          onClick={() => toggleOpen("delay")}
        >
          <svg viewBox="0 0 24 24" aria-hidden>
            <path d="M6 3h12M6 21h12" />
            <path d="M7 3c0 5 10 5 10 9s-10 4-10 9M17 3c0 5-10 5-10 9s10 4 10 9" />
          </svg>
        </button>
        <button className="order-button" disabled={!marching} data-tip={marching ? "Fermati qui" : "È già ferma"} aria-label="Fermati qui" onClick={onStop}>
          <svg viewBox="0 0 24 24" aria-hidden>
            <rect x="6" y="6" width="12" height="12" rx="1.5" />
          </svg>
        </button>
      </div>
    </div>
  );
}

/**
 * Finestrella "Ritarda": ore e minuti (o il cursore) e il nuovo orario. In marcia il ritardo ferma l'armata dove si
 * trova e la fa ripartire dopo, quindi arriva tanto più tardi; ferma vale per il prossimo ordine.
 */
function DelayWindow(props: ArmyOrderBarProps & { onClose(): void }) {
  const { now, eta, departureAt, delayMinutes, marching, onDelay, onClose } = props;
  const current = departureAt !== null ? Math.max(0, Math.round((departureAt - now) / DELAY_STEP) * DELAY_STEP) : delayMinutes;
  const [minutes, setMinutes] = useState(current);
  const clamp = (n: number) => Math.max(0, Math.min(MAX_DELAY, Math.round(n)));
  const hours = Math.floor(minutes / 60);
  const mins = minutes % 60;
  const arrival = eta !== null ? eta + minutes : null;
  return (
    <div className="order-window delay-window" role="dialog" aria-label="Ritarda la marcia">
      <header>
        <strong>Ritarda la marcia</strong>
        <button className="icon-button" aria-label="Chiudi" onClick={onClose}>
          ×
        </button>
      </header>
      <p className="muted small">
        {marching
          ? "L'armata si ferma dove si trova e riparte dopo il ritardo, verso la stessa meta: serve a far arrivare più armate insieme."
          : "Vale per il prossimo ordine di marcia: l'armata parte dopo il ritardo."}
      </p>
      <div className="delay-inputs">
        <label>
          <input type="number" min={0} max={24} value={hours} aria-label="Ore" onChange={(e) => setMinutes(clamp(Number(e.target.value) * 60 + mins))} />
          h
        </label>
        <label>
          <input type="number" min={0} max={59} step={DELAY_STEP} value={mins} aria-label="Minuti" onChange={(e) => setMinutes(clamp(hours * 60 + Number(e.target.value)))} />
          min
        </label>
      </div>
      <input type="range" min={0} max={MAX_DELAY} step={DELAY_STEP} value={minutes} aria-label="Ritardo" onChange={(e) => setMinutes(Number(e.target.value))} />
      <p className="small">
        {minutes === 0 ? "Nessun ritardo" : `Ritardo: ${formatDelay(minutes)}`}
        {arrival !== null ? ` · nuovo arrivo: ${formatGameTime(arrival)}` : minutes > 0 ? ` · parte: ${formatGameTime(now + minutes)}` : ""}
      </p>
      <div className="action-row">
        <button
          className="button small"
          onClick={() => {
            onDelay(minutes);
            onClose();
          }}
        >
          Imposta ritardo
        </button>
        <button
          className="link-button"
          disabled={current === 0 && departureAt === null}
          onClick={() => {
            onDelay(0);
            onClose();
          }}
        >
          Annulla ritardo
        </button>
      </div>
    </div>
  );
}
