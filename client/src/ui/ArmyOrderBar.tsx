import { useState } from "react";
import { formatGameTime, type FireMode } from "@waw/shared";
import type { ArmyMode } from "../ArmyPanel.js";
import { formatDelay } from "./format.js";
import { SplitForm, type SplitItem } from "./SplitForm.js";

// Barra dei comandi dell'armata selezionata, sopra il suo pannello in basso (come nel gioco di riferimento): si sceglie
// l'ordine, poi si tocca la mappa. Nell'ordine: Aggiungi tappa (bandierina col più: la meta toccata si aggiunge in fondo
// alla marcia in corso), Muovi (verde), Attacca (rosso), Marcia forzata, "Distruggi i ponti dopo il passaggio" (vale per
// il prossimo ordine; il treno si prende da solo dove conviene), Dividi e Ritarda (aprono una finestrella sopra la barra),
// Fermati. Aggiungi tappa, Marcia forzata, Ritarda e Fermati compaiono solo con l'armata in marcia; Controllo del fuoco
// solo con l'artiglieria.

interface ArmyOrderBarProps {
  mode: ArmyMode;
  /** L'armata ha una marcia in corso (o in partenza): si può aggiungere una tappa, ritardare, fermarsi. */
  marching: boolean;
  /** Tappe già in coda: al massimo `maxStops`. */
  stops: number;
  maxStops: number;
  onMode(mode: ArmyMode): void;
  onStop(): void;
  /** Controllo del fuoco: solo per armate con unità che sparano da lontano (`guns`). */
  guns: boolean;
  fire: FireMode;
  onFire(mode: FireMode): void;
  /** Marcia forzata accesa (solo in marcia: `moving`). */
  forced: boolean;
  /** In marcia adesso (non in partenza ritardata): si può forzare la marcia. */
  moving: boolean;
  onForced(on: boolean): void;
  /** "Distruggi i ponti dopo il passaggio" per il prossimo ordine. */
  blow: boolean;
  onBlow(blow: boolean): void;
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

/** Modalità del controllo del fuoco, come nel gioco di riferimento (senza quella che spara anche ai neutrali). */
const FIRE_MODES: { id: FireMode; name: string; text: string }[] = [
  { id: "hold", name: "Non sparare", text: "Non bombarda da lontano." },
  { id: "return", name: "Rispondi al fuoco", text: "Bombarda solo se è stata colpita nell'ultima ora." },
  { id: "free", name: "Fuoco a volontà", text: "Da ferma, bombarda il nemico più vicino a portata. È la scelta di partenza." },
  { id: "offensive", name: "Offensiva", text: "Bombarda i nemici a portata anche fermando la marcia, che riprende quando non ce ne sono più." },
];

/** Ritardo massimo, in minuti di gioco, e passo del cursore. */
const MAX_DELAY = 24 * 60;
const DELAY_STEP = 15;

export function ArmyOrderBar(props: ArmyOrderBarProps) {
  const { mode, marching, stops, maxStops, onMode, onStop, blow, onBlow, forced, moving, onForced } = props;
  const [open, setOpen] = useState<"split" | "delay" | "fire" | null>(null);
  const toggle = (m: Exclude<ArmyMode, null>) => {
    setOpen(null);
    onMode(mode === m ? null : m);
  };
  const toggleOpen = (w: "split" | "delay" | "fire") => {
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
      {open === "fire" && (
        <div className="order-window" role="dialog" aria-label="Controllo del fuoco">
          <header>
            <strong>Controllo del fuoco</strong>
            <button className="icon-button" aria-label="Chiudi" onClick={() => setOpen(null)}>
              ×
            </button>
          </header>
          <ul className="fire-modes">
            {FIRE_MODES.map((m) => (
              <li key={m.id}>
                <button
                  className={props.fire === m.id ? "fire-mode active" : "fire-mode"}
                  aria-pressed={props.fire === m.id}
                  onClick={() => {
                    props.onFire(m.id);
                    setOpen(null);
                  }}
                >
                  <strong>{m.name}</strong>
                  <span className="muted small">{m.text}</span>
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
      <div className="order-bar" role="group" aria-label="Ordini dell'armata">
        {/* I comandi della marcia (tappa, marcia forzata, ritardo, fermata) compaiono solo con l'armata in marcia. */}
        {marching && (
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
        )}
        {props.guns && (
          <button
            className={open === "fire" ? "order-button active" : "order-button"}
            aria-pressed={open === "fire"}
            data-tip={`Controllo del fuoco: ${FIRE_MODES.find((m) => m.id === props.fire)!.name.toLowerCase()}`}
            aria-label="Controllo del fuoco"
            onClick={() => toggleOpen("fire")}
          >
            <svg viewBox="0 0 24 24" aria-hidden>
              <circle cx="12" cy="12" r="7" />
              <path d="M12 2v5M12 17v5M2 12h5M17 12h5" />
            </svg>
          </button>
        )}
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
        {moving && (
          <button
            className={forced ? "order-button active" : "order-button"}
            aria-pressed={forced}
            data-tip={forced ? "Marcia forzata: sì (+50% di velocità, −5% di vita all'ora)" : "Marcia forzata: +50% di velocità, −5% di vita all'ora"}
            aria-label="Marcia forzata"
            onClick={() => onForced(!forced)}
          >
            <svg viewBox="0 0 24 24" aria-hidden>
              <path d="M4 6l6 6-6 6M12 6l6 6-6 6" />
            </svg>
          </button>
        )}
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
            <path d="M12 21v-6c0-4-2.5-7-6.5-9.5M12 15c0-4 2.5-7 6.5-9.5" />
            <path d="M4 10.5L4.6 4.6 10.5 4M20 10.5l-.6-5.9L13.5 4" />
          </svg>
        </button>
        {marching && (
          <>
            <button
              className={open === "delay" || delayed ? "order-button active" : "order-button"}
              aria-pressed={open === "delay"}
              data-tip={delayed ? "Ritarda (ritardo impostato)" : "Ritarda"}
              aria-label="Ritarda"
              onClick={() => toggleOpen("delay")}
            >
              <svg viewBox="0 0 24 24" aria-hidden>
                <path d="M6 3h12M6 21h12" />
                <path d="M7.5 3v1.5c0 3 4.5 5 4.5 7.5s-4.5 4.5-4.5 7.5V21M16.5 3v1.5c0 3-4.5 5-4.5 7.5s4.5 4.5 4.5 7.5V21" />
              </svg>
            </button>
            <button className="order-button" disabled={!marching} data-tip={marching ? "Fermati qui" : "È già ferma"} aria-label="Fermati qui" onClick={onStop}>
              <svg viewBox="0 0 24 24" aria-hidden>
                <rect x="6" y="6" width="12" height="12" rx="1.5" />
              </svg>
            </button>
          </>
        )}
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
          <input type="number" min={0} max={24} value={hours} aria-label="Ore" onChange={(e) => setMinutes(clamp(Number(e.target.value) * 60 + mins))} />h
        </label>
        <label>
          <input
            type="number"
            min={0}
            max={59}
            step={DELAY_STEP}
            value={mins}
            aria-label="Minuti"
            onChange={(e) => setMinutes(clamp(hours * 60 + Number(e.target.value)))}
          />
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
