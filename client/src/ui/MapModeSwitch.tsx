import { MAP_MODES, moraleColor, STANDING_COLORS, STANDING_NAMES, type MapMode, type Standing } from "../map/mapModes.js";

// Scelta della modalità della mappa (in alto a sinistra, sotto lo zoom) con la legenda della modalità attiva.

const LEGEND_STANDINGS: Standing[] = ["self", "shared", "truce", "war", "neutral"];

interface MapModeSwitchProps {
  mode: MapMode;
  onChange(mode: MapMode): void;
  /** Rete fissa tra le province (proposta): si accende sopra qualsiasi modalità. */
  showLinks: boolean;
  onShowLinks(show: boolean): void;
}

export function MapModeSwitch({ mode, onChange, showLinks, onShowLinks }: MapModeSwitchProps) {
  return (
    <div className="map-modes">
      <div className="map-mode-row">
        <div className="map-mode-buttons" role="radiogroup" aria-label="Modalità della mappa">
          {MAP_MODES.map((m) => (
            <button key={m.id} role="radio" aria-checked={m.id === mode} className={m.id === mode ? "active" : ""} onClick={() => onChange(m.id)}>
              {m.name}
            </button>
          ))}
        </div>
        <div className="map-mode-buttons">
          <button
            aria-pressed={showLinks}
            className={showLinks ? "active" : ""}
            title="La rete fissa tra le province: le armate passano da una provincia all'altra lungo questi collegamenti"
            onClick={() => onShowLinks(!showLinks)}
          >
            Rete
          </button>
        </div>
      </div>
      {showLinks && (
        <ul className="map-legend">
          <li>
            <span className="link-swatch" style={{ background: "#5a3a1a" }} />
            Strada
          </li>
          <li>
            <span className="link-swatch thin" style={{ background: "#a8875c" }} />
            Per lo più fuori strada
          </li>
          <li>
            <span className="link-swatch" style={{ background: "#e07b1a" }} />
            Passa da altre province
          </li>
          <li>
            <span className="link-swatch" style={{ background: "repeating-linear-gradient(90deg, #1f5f8b 0 5px, transparent 5px 9px)" }} />
            Traghetto
          </li>
        </ul>
      )}
      {mode === "morale" && (
        <div className="map-legend">
          <span className="morale-scale" style={{ background: `linear-gradient(to right, ${moraleColor(0)}, ${moraleColor(50)}, ${moraleColor(100)})` }} />
          <span className="morale-scale-labels">
            <span>0%</span>
            <span>Morale</span>
            <span>100%</span>
          </span>
        </div>
      )}
      {mode === "diplomacy" && (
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
