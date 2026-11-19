import { useState } from "react";

// "Dividi": per ogni tipo di unità si sceglie quante staccarne; le unità staccate formano un gruppo nuovo, fermo
// dove si trova adesso. Uguale per armate, flotte e squadriglie.

export interface SplitItem {
  id: string;
  type: string;
  /** Nome del tipo, da mostrare. */
  name: string;
}

interface SplitFormProps {
  items: SplitItem[];
  /** Perché non si può dividere adesso (il pulsante resta, spento, con il motivo). */
  disabledReason?: string | null;
  /** Divide: gli id delle unità da staccare. */
  onSplit(ids: string[]): void;
  /** Già aperto (dentro una finestrella, senza il pulsante "Dividi"). */
  startOpen?: boolean;
  /** Annulla: oltre a chiudere il modulo. */
  onCancel?(): void;
}

export function SplitForm({ items, disabledReason, onSplit, startOpen = false, onCancel }: SplitFormProps) {
  const [open, setOpen] = useState(startOpen);
  const [counts, setCounts] = useState<Record<string, number>>({});
  const types = [...new Set(items.map((i) => i.type))];
  if (items.length < 2) return null;

  const of = (type: string) => items.filter((i) => i.type === type);
  const chosen = types.reduce((n, t) => n + (counts[t] ?? 0), 0);
  const set = (type: string, n: number) => setCounts({ ...counts, [type]: Math.max(0, Math.min(of(type).length, n)) });

  if (startOpen && disabledReason) return <p className="muted small">{disabledReason}</p>;
  if (!open)
    return (
      <button className="button small" disabled={!!disabledReason} title={disabledReason ?? "Stacca alcune unità in un gruppo nuovo"} onClick={() => setOpen(true)}>
        Dividi
      </button>
    );

  return (
    <div className="split-form">
      <p className="muted small">Quante unità staccare? Formano un gruppo nuovo, fermo dove si trova adesso; il resto continua i suoi ordini.</p>
      <ul className="split-rows">
        {types.map((t) => {
          const n = counts[t] ?? 0;
          return (
            <li key={t}>
              <span>{of(t)[0]!.name}</span>
              <span className="stepper">
                <button className="button small" aria-label="Una in meno" disabled={n === 0} onClick={() => set(t, n - 1)}>
                  −
                </button>
                <strong>
                  {n}/{of(t).length}
                </strong>
                <button className="button small" aria-label="Una in più" disabled={n === of(t).length} onClick={() => set(t, n + 1)}>
                  +
                </button>
              </span>
            </li>
          );
        })}
      </ul>
      <div className="action-row">
        <button
          className="button small"
          disabled={chosen === 0 || chosen === items.length}
          title={chosen === items.length ? "Deve restare almeno un'unità" : undefined}
          onClick={() => {
            onSplit(types.flatMap((t) => of(t).slice(0, counts[t] ?? 0).map((i) => i.id)));
            setOpen(false);
            setCounts({});
          }}
        >
          Stacca {chosen > 0 ? chosen : ""}
        </button>
        <button
          className="link-button"
          onClick={() => {
            setOpen(startOpen);
            setCounts({});
            onCancel?.();
          }}
        >
          Annulla
        </button>
      </div>
    </div>
  );
}
