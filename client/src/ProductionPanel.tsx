import { useEffect, useMemo, useState } from "react";
import {
  AIRCRAFT_TYPE_IDS,
  AIRCRAFT_TYPES,
  doctrineOf,
  modelName,
  isAircraftType,
  isShipType,
  BUILDING_TYPES,
  canAfford,
  productionLine,
  buildingLevel,
  productionType,
  recruitMinutes,
  recruitMissing,
  researchLevel,
  productionHoursAt,
  unitCostAt,
  SHIP_TYPE_IDS,
  UNIT_TYPE_IDS,
  type BuildingId,
  type GameState,
  type Order,
  type ProducibleId,
} from "@waw/shared";
import type { LoadedMap } from "./map/loadMap.js";
import { CategoryIcon, type CategoryIconId } from "./ui/CategoryIcon.js";
import { ClockIcon } from "./ui/ClockIcon.js";
import { CostList } from "./ui/CostList.js";
import { formatCountdown, formatDelay } from "./ui/format.js";
import { UnitSheet } from "./UnitSheet.js";
import { UnitThumb, unitImageUrl } from "./ui/unitImages.js";

// Produzione: una striscia con le categorie, poi una riga per unità (immagine, costi, tempo, Arruola).
// Toccando la riga si apre la scheda con tutte le caratteristiche; Arruola elenca le città dove si può
// (evidenziate anche sulla mappa).

/** Categorie di unità: una per edificio che le produce. */
export const CATEGORIES: { building: BuildingId; name: string; icon: CategoryIconId }[] = [
  { building: "barracks", name: "Fanteria", icon: "infantry" },
  { building: "tankFactory", name: "Corazzati", icon: "armor" },
  { building: "artilleryFactory", name: "Artiglieria", icon: "artillery" },
  { building: "aircraftFactory", name: "Aeronautica", icon: "air" },
  { building: "shipyard", name: "Marina", icon: "navy" },
];

export const PRODUCIBLE: ProducibleId[] = [...UNIT_TYPE_IDS, ...AIRCRAFT_TYPE_IDS, ...SHIP_TYPE_IDS];

/** Aerei e navi si costruiscono, le unità di terra si arruolano. */
const actionName = (t: ProducibleId) => (isAircraftType(t) || isShipType(t) ? "Costruisci" : "Arruola");

interface ProductionPanelProps {
  map: LoadedMap;
  game: GameState;
  now: number;
  /** Solo questa città (aperto dal pannello della provincia). */
  only?: string;
  order(o: Order): string | null;
  onFocusProvince(id: string): void;
  onHighlight(ids: ReadonlySet<string>): void;
  /** Apre gli edifici sull'edificio che manca. */
  onBuild(building: BuildingId): void;
  onClearOnly(): void;
  onClose(): void;
}

export function ProductionPanel({ map, game, now, only, order, onFocusProvince, onHighlight, onBuild, onClearOnly, onClose }: ProductionPanelProps) {
  const me = game.playerNation;
  const doctrine = doctrineOf(me);
  const [category, setCategory] = useState<BuildingId>("barracks");
  const [unit, setUnit] = useState<ProducibleId | null>(null);
  const [info, setInfo] = useState<ProducibleId | null>(null);
  const [error, setError] = useState<string | null>(null);
  const cities = useMemo(
    () => map.data.provinces.filter((p) => p.type === "urban" && game.provinces[p.id]?.owner === me && (!only || p.id === only)),
    [map, game.provinces, me, only],
  );
  // Città con l'edificio giusto (anche se la sua linea è occupata) e, tra queste, quelle libere adesso.
  const equipped = unit ? cities.filter((c) => buildingLevel(game, c.id, productionType(unit).building) > 0) : [];
  const able = unit ? equipped.filter((c) => recruitMissing(game, c.id, unit) === null) : [];
  const ableKey = able.map((c) => c.id).join(",");

  useEffect(() => {
    onHighlight(new Set(ableKey ? ableKey.split(",") : []));
  }, [ableKey, onHighlight]);
  useEffect(() => () => onHighlight(new Set()), [onHighlight]);

  const stock = game.nations[me]!.stock;
  const send = (o: Order) => setError(order(o));
  const countdown = (t: number) => formatCountdown(((t - now) * 60) / game.clock.speed);
  const queues = Object.entries(game.production).filter(([id, q]) => game.provinces[id]?.owner === me && q.length > 0);
  const onlyName = only ? map.provinces.get(only)?.name : null;
  const type = unit ? productionType(unit) : null;
  const aircraft = unit && isAircraftType(unit) ? AIRCRAFT_TYPES[unit] : null;
  const producible = PRODUCIBLE.filter((t) => productionType(t).building === category);
  // Le unità nascono al livello ricercato (con il suo costo e il suo tempo).
  const levelOf = (t: ProducibleId) => researchLevel(game, me, t);
  const level = unit ? levelOf(unit) : 1;
  const unitCost = unit ? unitCostAt(unit, level) : {};

  return (
    <aside className="panel" aria-label="Produzione">
      <header className="panel-header">
        <div>
          <p className="panel-kicker">
            {unit ? (
              <button className="link-button" onClick={() => setUnit(null)}>
                ‹ Tutte le unità
              </button>
            ) : (
              "Nazione"
            )}
          </p>
          <h2>
            {type ? type.name : "Produzione"}
            {type && level > 1 && <span className="muted"> · livello {level}</span>}
          </h2>
        </div>
        <button className="icon-button" onClick={onClose} aria-label="Chiudi">
          ×
        </button>
      </header>
      <div className="panel-body">
        {onlyName && (
          <p className="filter">
            Solo: <strong>{onlyName}</strong>
            <button className="link-button" onClick={onClearOnly}>
              tutte le città
            </button>
          </p>
        )}

        {!unit || !type ? (
          <>
            {queues.length > 0 && (
              <>
                <h3>In produzione</h3>
                <ul className="plain-list">
                  {queues.map(([id, q]) => {
                    // Una unità in lavorazione per edificio (le partite vecchie possono avere ancora unità in attesa).
                    const running = q.filter((item) => item.finishesAt !== null);
                    const waiting = q.length - running.length;
                    return (
                      <li key={id}>
                        <button className="link-button" onClick={() => onFocusProvince(id)}>
                          {map.provinces.get(id)?.name}
                        </button>
                        :{" "}
                        {running.map((item, i) => (
                          <span key={i}>
                            {i > 0 && ", "}
                            {productionType(item.unitType).name}
                            <span className="muted small"> (pronta tra {countdown(item.finishesAt!)})</span>
                          </span>
                        ))}
                        {waiting > 0 && <span className="muted small"> · altre {waiting} in coda</span>}
                      </li>
                    );
                  })}
                </ul>
              </>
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
              {producible.map((t) => {
                const u = productionType(t);
                const lv = levelOf(t);
                return (
                  <li key={t} className="unit-row">
                    <button className="unit-row-info" onClick={() => setInfo(t)} aria-label={`Caratteristiche: ${u.name}`}>
                      <UnitThumb src={unitImageUrl(doctrine, t, lv)} />
                      <span className="unit-row-text">
                        <strong>
                          {u.name}
                          <span className="muted small">
                            {" "}
                            · {modelName(doctrine, t, lv) ?? ""} liv. {lv}
                          </span>
                        </strong>
                        <CostList cost={unitCostAt(t, lv)} stock={stock} />
                        <span className="muted small time">
                          <ClockIcon /> {formatDelay(productionHoursAt(u.productionHours, lv) * 60)}
                        </span>
                      </span>
                    </button>
                    <button className="button small" onClick={() => setUnit(t)}>
                      {actionName(t)}
                    </button>
                  </li>
                );
              })}
            </ul>
          </>
        ) : (
          <>
            {aircraft && <p className="muted small">Esce in una squadriglia a terra nella città, che fa da base grazie alla fabbrica aeronautica.</p>}
            {isShipType(unit) && <p className="muted small">Esce in una flotta ormeggiata nel porto della città.</p>}
            <p className="small">
              Costo per unità: <CostList cost={unitCost} stock={stock} />
            </p>
            <p className="small">
              <button className="link-button" onClick={() => setInfo(unit)}>
                Vedi le caratteristiche
              </button>
            </p>
            {equipped.length === 0 ? (
              <p className="muted">Nessuna città con {BUILDING_TYPES[type.building].name.toLowerCase()}.</p>
            ) : (
              <ul className="place-list">
                {equipped.map((c) => {
                  // Niente code: ogni edificio produce un'unità alla volta (gli altri edifici della città lavorano per conto loro).
                  const busy = (game.production[c.id] ?? []).find((item) => productionLine(item) === type.building);
                  return (
                    <li key={c.id}>
                      <div className="recruit-head">
                        <button className="link-button" onClick={() => onFocusProvince(c.id)}>
                          {c.name}
                        </button>
                        <span className="muted small" title={busy ? `In produzione: ${productionType(busy.unitType).name}` : undefined}>
                          {busy ? `occupata${busy.finishesAt !== null ? ` · libera tra ${countdown(busy.finishesAt)}` : ""}` : formatDelay(recruitMinutes(game, c.id, unit, level))}
                        </span>
                        <button
                          className="button small"
                          disabled={!!busy || !canAfford(stock, unitCost)}
                          title={busy ? `${BUILDING_TYPES[type.building].name}: un'unità alla volta` : undefined}
                          onClick={() => send({ type: "recruit", province: c.id, unitType: unit })}
                        >
                          {actionName(unit)}
                        </button>
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
            {cities.length > equipped.length && (
              <p className="muted small">
                {cities.length - equipped.length} {cities.length - equipped.length === 1 ? "città non ha" : "città non hanno"}{" "}
                {BUILDING_TYPES[type.building].name.toLowerCase()}.{" "}
                <button className="link-button" onClick={() => onBuild(type.building)}>
                  Costruisci
                </button>
              </p>
            )}
            {error && (
              <p className="error-text" role="alert">
                {error}
              </p>
            )}
          </>
        )}
      </div>
      {info && (
        <UnitSheet
          unit={info}
          level={levelOf(info)}
          doctrine={doctrine}
          stock={stock}
          onRecruit={() => {
            setUnit(info);
            setInfo(null);
          }}
          onClose={() => setInfo(null)}
        />
      )}
    </aside>
  );
}
