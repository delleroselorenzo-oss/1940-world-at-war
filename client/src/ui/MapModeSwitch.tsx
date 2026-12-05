import { useEffect, useRef, useState } from "react";
import { MAP_MODES, moraleColor, STANDING_COLORS, STANDING_NAMES, type MapMode, type Standing } from "../map/mapModes.js";

// Controlli della mappa (5/12/2026): in alto a sinistra un solo pulsante con una mappa del tesoro stilizzata; toccandolo si
// apre un riquadro con le quattro modalità della mappa e sotto lo zoom (avvicina, allontana, vista d'insieme); sotto ancora la
// legenda della modalità attiva (morale, diplomazia), che si chiude insieme al riquadro. Si chiude toccando fuori o con Esc.

const LEGEND_STANDINGS: Standing[] = ["self", "shared", "truce", "war", "neutral"];

interface MapModeSwitchProps {
  mode: MapMode;
  onChange(mode: MapMode): void;
  onZoomIn(): void;
  onZoomOut(): void;
  onFit(): void;
}

export function MapModeSwitch({ mode, onChange, onZoomIn, onZoomOut, onFit }: MapModeSwitchProps) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const outside = (e: PointerEvent) => {
      if (box.current && !box.current.contains(e.target as Node)) setOpen(false);
    };
    const esc = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("pointerdown", outside);
    document.addEventListener("keydown", esc);
    return () => {
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("keydown", esc);
    };
  }, [open]);
  const current = MAP_MODES.find((m) => m.id === mode)?.name ?? "";

  return (
    <div className="map-modes" ref={box}>
      <button
        className={`map-toggle${open ? " open" : ""}`}
        aria-expanded={open}
        aria-label={`Controlli della mappa (modalità: ${current})`}
        title="Mappa: zoom e modalità"
        onClick={() => setOpen(!open)}
      >
        <TreasureMapIcon />
      </button>
      {open && (
        <div className="map-controls-box">
          <div className="map-mode-buttons" role="radiogroup" aria-label="Modalità della mappa">
            {MAP_MODES.map((m) => (
              <button key={m.id} role="radio" aria-checked={m.id === mode} className={m.id === mode ? "active" : ""} onClick={() => onChange(m.id)}>
                {m.name}
              </button>
            ))}
          </div>
          <div className="map-zoom-row" role="group" aria-label="Zoom">
            <button onClick={onZoomIn} aria-label="Avvicina" title="Avvicina">
              +
            </button>
            <button onClick={onZoomOut} aria-label="Allontana" title="Allontana">
              −
            </button>
            <button onClick={onFit} aria-label="Vista d'insieme" title="Vista d'insieme">
              ⤢
            </button>
          </div>
        </div>
      )}
      {open && mode === "morale" && (
        <div className="map-legend">
          <span className="morale-scale" style={{ background: `linear-gradient(to right, ${moraleColor(0)}, ${moraleColor(50)}, ${moraleColor(100)})` }} />
          <span className="morale-scale-labels">
            <span>0%</span>
            <span>Morale</span>
            <span>100%</span>
          </span>
        </div>
      )}
      {open && mode === "diplomacy" && (
        <ul className="map-legend">
          {LEGEND_STANDINGS.map((s) => (
            <li key={s}>
              <span className="swatch" style={{ background: STANDING_COLORS[s] }} />
              {STANDING_NAMES[s]}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** Mappa del tesoro stilizzata: un foglio piegato in tre, un sentiero tratteggiato e la X. */
function TreasureMapIcon() {
  return (
    <svg viewBox="0 0 32 32" width="26" height="26" aria-hidden="true">
      <path d="M4 7 L11 4.5 L21 7 L28 4.5 L28 25 L21 27.5 L11 25 L4 27.5 Z" fill="#e9d9a8" stroke="#6b5326" strokeWidth="1.5" strokeLinejoin="round" />
      <path d="M11 4.5 V25 M21 7 V27.5" stroke="#6b5326" strokeWidth="1" opacity="0.55" />
      <path d="M7.5 22 C 10 17, 14 19, 15.5 15 S 19 10, 22 11.5" fill="none" stroke="#8a2f1e" strokeWidth="1.6" strokeDasharray="2.2 2" strokeLinecap="round" />
      <path d="M21 9.5 L25 13.5 M25 9.5 L21 13.5" stroke="#8a2f1e" strokeWidth="2" strokeLinecap="round" />
    </svg>
  );
}
