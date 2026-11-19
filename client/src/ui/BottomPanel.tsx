import { useEffect, type ReactNode, type Ref } from "react";
import { Flag } from "./Flag.js";
import { SplitForm, type SplitItem } from "./SplitForm.js";

// Pannello in basso comune ad armate, squadriglie e flotte (come nel gioco di riferimento): sopra la barra dei comandi,
// poi il banner con bandiera, nome, stato, caselle delle unità e dati; "i" apre una scheda con i dettagli.

interface BottomPanelProps {
  label: string;
  /** Barra dei comandi sopra il banner (solo per le proprie). */
  commands?: ReactNode;
  nation: string;
  nationName: string;
  nationColor: string;
  title: string;
  /** Etichetta accanto al nome della nazione ("la tua armata"). */
  tag?: string | null;
  /** Pulsanti nell'intestazione, prima di "i" e della ×. */
  headerButtons?: ReactNode;
  onInfo?: () => void;
  onClose(): void;
  status: ReactNode;
  children: ReactNode;
  /** Finestre aperte sopra la pagina (scheda dell'unità, info). */
  overlays?: ReactNode;
  ref?: Ref<HTMLElement>;
}

export function BottomPanel(props: BottomPanelProps) {
  const { label, commands, nation, nationName, nationColor, title, tag, headerButtons, onInfo, onClose, status, children, overlays, ref } = props;
  return (
    <div className="army-dock">
      {commands}
      <section className="panel army-banner" aria-label={label} ref={ref}>
        <header className="army-banner-header" style={{ ["--nation" as string]: nationColor }}>
          <Flag nation={nation} />
          <div className="army-banner-title">
            <h2>{title}</h2>
            <p>
              {nationName}
              {tag && <span className="tag">{tag}</span>}
            </p>
          </div>
          {headerButtons}
          {onInfo && (
            <button className="icon-button" onClick={onInfo} aria-label="Info" title="Info: caratteristiche e mantenimento">
              i
            </button>
          )}
          <button className="icon-button" onClick={onClose} aria-label="Chiudi">
            ×
          </button>
        </header>
        <p className="army-banner-status">{status}</p>
        {children}
      </section>
      {overlays}
    </div>
  );
}

/** Caselle delle unità: foto, salute del tipo, nome e numero; toccandone una si apre la sua scheda. */
export function UnitTiles({ groups, onOpen }: { groups: { type: string; name: string; count: number; health: number; image?: string }[]; onOpen(type: string): void }) {
  return (
    <ul className="unit-tiles" aria-label="Composizione">
      {groups.map((g) => (
        <li key={g.type}>
          <button className="unit-tile" onClick={() => onOpen(g.type)} title={`${g.count}× ${g.name} · salute ${Math.round(g.health * 100)}%`}>
            <span className="unit-tile-photo">{g.image ? <img src={g.image} alt="" /> : <span className="muted">{g.name}</span>}</span>
            <span className="progress health mini" aria-hidden>
              <span style={{ width: `${g.health * 100}%` }} />
            </span>
            <span className="unit-tile-foot">
              <span className="unit-tile-name">{g.name}</span>
              <strong>{g.count}</strong>
            </span>
          </button>
        </li>
      ))}
    </ul>
  );
}

/** Barra dei comandi senza fondo, sopra il pannello; `hint` dice cosa toccare sulla mappa. */
export function CommandBar({ hint, label, above, children }: { hint?: string | null; label: string; above?: ReactNode; children: ReactNode }) {
  return (
    <div className="order-bar-wrap">
      {hint && <div className="order-hint">{hint}</div>}
      {above}
      <div className="order-bar" role="group" aria-label={label}>
        {children}
      </div>
    </div>
  );
}

/** Pulsante della barra dei comandi con l'icona e il suggerimento al passaggio. */
export function CommandButton(props: {
  label: string;
  tip?: string;
  tone?: "move" | "attack";
  active?: boolean;
  disabled?: boolean;
  onClick(): void;
  children: ReactNode;
}) {
  const cls = ["order-button", props.tone, props.active ? "active" : ""].filter(Boolean).join(" ");
  return (
    <button className={cls} aria-pressed={props.active} aria-label={props.label} data-tip={props.tip ?? props.label} disabled={props.disabled} onClick={props.onClick}>
      <svg viewBox="0 0 24 24" aria-hidden>
        {props.children}
      </svg>
    </button>
  );
}

/** Scheda dei dettagli (tasto "i"), al centro dello schermo: si chiude con la ×, con Esc o toccando fuori. */
export function InfoSheet({ title, onClose, children }: { title: string; onClose(): void; children: ReactNode }) {
  useEffect(() => {
    // In cattura e senza propagare: Esc chiude solo questa finestra, non il pannello sotto.
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.stopPropagation();
      onClose();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [onClose]);
  return (
    <div className="sheet-backdrop" onClick={onClose}>
      <article className="sheet" role="dialog" aria-modal="true" aria-label={title} onClick={(e) => e.stopPropagation()}>
        <header className="sheet-header">
          <h2>{title}</h2>
          <button className="icon-button" onClick={onClose} aria-label="Chiudi">
            ×
          </button>
        </header>
        <div className="sheet-body">{children}</div>
      </article>
    </div>
  );
}

/** Icone dei comandi comuni. */
export const ICONS = {
  move: (
    <>
      <path d="M4 18c2-7 7-10 14-10" />
      <path d="M14 4l4.5 4L14 12" />
    </>
  ),
  attack: <path d="M13 2L5 13h6l-1 9 8-12h-6l1-8z" />,
  stop: <rect x="6" y="6" width="12" height="12" rx="1.5" />,
  split: (
    <>
      <path d="M12 21v-6c0-4-2.5-7-6.5-9.5M12 15c0-4 2.5-7 6.5-9.5" />
      <path d="M4 10.5L4.6 4.6 10.5 4M20 10.5l-.6-5.9L13.5 4" />
    </>
  ),
  fly: (
    <>
      <path d="M2 16l20-8-6 12-3-5-5 1z" />
    </>
  ),
  sail: (
    <>
      <path d="M12 3v14M12 4l7 11H12" />
      <path d="M3 18h18l-2 3H5z" />
    </>
  ),
  cancel: <path d="M6 6l12 12M18 6L6 18" />,
  patrol: (
    <>
      <circle cx="12" cy="12" r="8" strokeDasharray="3 3" />
      <path d="M12 4l2.5 2.5L12 9" />
    </>
  ),
  repair: <path d="M14.5 5.5a4 4 0 0 0-5 5L4 16l4 4 5.5-5.5a4 4 0 0 0 5-5l-2.5 2.5-2.5-.5-.5-2.5z" />,
};

/** Finestrella "Dividi" sopra la barra dei comandi (come per le armate). */
export function SplitWindow({ items, disabledReason, onSplit, onClose }: { items: SplitItem[]; disabledReason: string | null; onSplit(ids: string[]): void; onClose(): void }) {
  return (
    <div className="order-window" role="dialog" aria-label="Dividi">
      <header>
        <strong>Dividi</strong>
        <button className="icon-button" aria-label="Chiudi" onClick={onClose}>
          ×
        </button>
      </header>
      <SplitForm
        items={items}
        disabledReason={disabledReason}
        startOpen
        onSplit={(ids) => {
          onSplit(ids);
          onClose();
        }}
        onCancel={onClose}
      />
    </div>
  );
}
